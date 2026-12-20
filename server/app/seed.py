"""Made-up patients for showing the dashboard: python -m app.seed --patients 24

Every patient made here is marked demo, and the dashboard labels them "Demo". They are not real people or real
measurements: they are drawn at random around typical values, so the screens have something to show.
"""
import argparse
import os
import random
import secrets
from datetime import date, timedelta

from sqlalchemy import select

from . import db, risk, security
from .db import Alert, CareLink, Doctor, Note, Patient, Report

NAMES = ['Aarav', 'Diya', 'Kabir', 'Ananya', 'Vihaan', 'Ishita', 'Reyansh', 'Meera', 'Arjun', 'Saanvi', 'Advait', 'Kiara',
         'Rohan', 'Tara', 'Dhruv', 'Nisha', 'Aditya', 'Pooja', 'Kunal', 'Riya', 'Siddharth', 'Avni', 'Yash', 'Zoya']
AGES = ['13-17', '13-17', '18-24', '18-24', '18-24', '25-34', '25-34', '35-44']


def week(rng, kind, w, trend):
    """One week's numbers for a player type, drifting by trend (-1 better .. +1 worse) over the weeks."""
    k = 1 + trend * w * 0.08
    base = rng.uniform(13, 18)
    hours = {'heavy': rng.uniform(4.5, 7.5), 'moderate': rng.uniform(2, 4), 'light': rng.uniform(0.7, 2)}[kind] * k
    blink = base * (rng.uniform(0.35, 0.6) if kind == 'heavy' else rng.uniform(0.55, 0.85)) / k
    neck = (rng.uniform(30, 48) if kind == 'heavy' else rng.uniform(15, 32)) * min(1.3, k)
    summary = {
        'days': 7, 'watchedMinPerDay': round(hours * 60), 'blinkRate': round(blink, 1), 'blinkBase': round(base, 1),
        'fullBlinkPct': round(rng.uniform(45, 85) / k), 'nearPct': round(min(95, rng.uniform(10, 55) * k)),
        'distanceCm': round(rng.uniform(24, 36) / k, 1), 'neckDeg': round(min(80, neck), 1),
        'neckPeakDeg': round(min(85, neck + rng.uniform(10, 22)), 1), 'breaksPerHour': round(rng.uniform(0.1, 1.5) / k, 2),
        'lateNightMinPerDay': round(max(0, rng.gauss(35 if kind == 'heavy' else 10, 15) * k)),
        'strainEye': round(min(100, rng.uniform(30, 70) * k)), 'strainNeck': round(min(100, rng.uniform(25, 65) * k)),
        'strainFatigue': round(min(100, rng.uniform(20, 70) * k)),
    }
    sym = [s for s, p in (('dry_eyes', .45), ('headache', .3), ('eye_fatigue', .5), ('blurred_vision', .15),
                          ('neck_stiffness', .4), ('shoulder_pain', .2), ('poor_sleep', .25)) if rng.random() < p * k * (1.3 if kind == 'heavy' else .6)]
    self_report = {'eyeStrain': round(min(10, rng.uniform(1, 6) * k * (1.3 if kind == 'heavy' else .8))),
                   'neckPain': round(min(10, rng.uniform(0, 5) * k)), 'symptoms': sym}
    return summary, self_report


def seed(n, email, password, seed_value=7):
    rng = random.Random(seed_value)
    db.init()
    with db.Session() as s:
        d = s.scalar(select(Doctor).where(Doctor.email == email))
        if d and password:
            d.password_hash = security.hash_password(password)  # run again with a password to reset it
        if not d:
            d = Doctor(email=email, password_hash=security.hash_password(password), name='Dr Demo',
                       clinic='Cooldown Demo Clinic', specialty='Optometry')
            s.add(d)
            s.flush()
        today = date.today()
        for i in range(n):
            kind = rng.choices(['heavy', 'moderate', 'light'], [0.4, 0.4, 0.2])[0]
            trend = rng.choice([-1, 0, 0, 1])
            p = Patient(token_hash=security.token_hash(security.new_patient_token()), share_code=security.new_share_code(),
                        nickname=NAMES[i % len(NAMES)], age_band=rng.choice(AGES), sex=rng.choice(['female', 'male']),
                        consent_version='demo', demo=True)
            s.add(p)
            s.flush()
            prev = None
            weeks = rng.randint(3, 8)
            for w in range(weeks):
                end = today - timedelta(days=7 * (weeks - 1 - w))
                summary, sr = week(rng, kind, w, trend)
                days = [{'date': (end - timedelta(days=6 - j)).isoformat(),
                         'watchedMin': round(summary['watchedMinPerDay'] * rng.uniform(0.6, 1.4)),
                         'blinkRate': round(summary['blinkRate'] * rng.uniform(0.85, 1.15), 1),
                         'neckDeg': round(summary['neckDeg'] * rng.uniform(0.85, 1.15), 1)} for j in range(7)]
                metrics = {'summary': summary, 'days': days}
                rk, fs, als, model = risk.screen(metrics, sr, prev)
                r = Report(patient_id=p.id, period_start=end - timedelta(days=6), period_end=end, kind='weekly',
                           app_version='1.4.0', device='Demo phone', metrics=metrics, self_report=sr, risk=rk, findings=fs,
                           model=model)
                r.created_at = db.now() - timedelta(days=7 * (weeks - 1 - w))
                s.add(r)
                s.flush()
                for a in als:
                    al = Alert(patient_id=p.id, report_id=r.id, **a)
                    al.created_at = r.created_at
                    if w < weeks - 1:  # older alerts were seen already
                        al.acknowledged_at, al.acknowledged_by = r.created_at + timedelta(days=1), d.id
                    s.add(al)
                prev = rk
            p.last_report_at = db.now() - timedelta(days=rng.randint(0, 2))
            status = rng.choices(['new', 'reviewing', 'follow_up', 'stable', 'closed'], [3, 3, 3, 2, 1])[0]
            l = CareLink(doctor_id=d.id, patient_id=p.id, status=status,
                         priority='high' if prev['eye']['level'] == 'high' or prev['neck']['level'] == 'high' else rng.choice(['normal', 'low']),
                         tags=rng.sample(['gamer', 'student', 'dry eye?', 'posture', 'myopia watch', 'night owl'], rng.randint(0, 2)),
                         next_follow_up=today + timedelta(days=rng.randint(-3, 14)) if status == 'follow_up' else None)
            s.add(l)
            if status in ('reviewing', 'follow_up', 'stable') and rng.random() < 0.7:
                s.add(Note(patient_id=p.id, doctor_id=d.id, kind=rng.choice(['advice', 'call', 'note']),
                           body=rng.choice(['Advised 20-20-20 breaks and Blink Coach twice a day.',
                                            'Called: dryness mostly in the evening. Review in two weeks.',
                                            'Posture advice given: phone at eye level, elbows supported.',
                                            'Suggested a comprehensive eye exam if dryness persists.'])))
        s.commit()
    return n


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--patients', type=int, default=24, help='0 to only make (or reset the password of) the demo doctor')
    ap.add_argument('--doctor-email', default='demo@cooldown.care')
    ap.add_argument('--doctor-password', default=None, help='default: DEMO_DOCTOR_PASSWORD, or a random one, printed')
    a = ap.parse_args()
    a.doctor_password = a.doctor_password or os.environ.get('DEMO_DOCTOR_PASSWORD')
    pw = a.doctor_password or secrets.token_urlsafe(12)
    seed(a.patients, a.doctor_email, pw)
    if a.patients == 0:
        print(f'Demo doctor {a.doctor_email} ready' + ('' if a.doctor_password else f' (password: {pw})'))
        raise SystemExit
    print(f'Made {a.patients} demo patients for {a.doctor_email}' + ('' if a.doctor_password else f' (password: {pw})'))
