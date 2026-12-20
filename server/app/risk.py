"""The screening engine: turns a report's numbers into risk scores, findings and alerts for a doctor to review.

These are screening flags, not diagnoses. Each finding says what was measured, the threshold it crossed, the published
source of that threshold, and a suggested next step. The thresholds are rules from the literature ("rules-v1"); where a
model trained on real survey data is installed (ml/risk/risk_v1.json, made by ml/risk/train.py), its probability of
symptoms replaces the screen-time rule, and the report records which model scored it.
"""
import json
import math
import os

RULES = 'rules-v1'
_MODEL = None
_MODEL_PATH = os.environ.get('RISK_MODEL', os.path.join(os.path.dirname(__file__), '..', '..', 'ml', 'risk', 'risk_v1.json'))

SYMPTOMS = {
    'dry_eyes': 'dry or gritty eyes', 'burning': 'burning or itching eyes', 'watering': 'watering eyes',
    'blurred_vision': 'blurred vision', 'headache': 'headache', 'eye_fatigue': 'tired eyes',
    'light_sensitivity': 'sensitivity to light', 'neck_stiffness': 'neck stiffness', 'neck_pain': 'neck pain',
    'shoulder_pain': 'shoulder or upper back pain', 'tingling': 'tingling in arms or hands', 'poor_sleep': 'poor sleep',
    'double_vision': 'double vision', 'vision_loss': 'sudden loss of vision', 'eye_pain_red': 'painful red eye',
}
EYE_SYMPTOMS = {'dry_eyes', 'burning', 'watering', 'blurred_vision', 'headache', 'eye_fatigue', 'light_sensitivity'}
NECK_SYMPTOMS = {'neck_stiffness', 'neck_pain', 'shoulder_pain', 'tingling'}
RED_FLAGS = {'double_vision': 'Double vision', 'vision_loss': 'Sudden loss of vision', 'eye_pain_red': 'A painful red eye'}

SOURCES = {
    'aao': 'American Academy of Ophthalmology: computer use and eye strain; 20-20-20 rule.',
    'blink': 'Talens-Estarelles et al., Contact Lens & Anterior Eye, 2023 (blink reminders reduce symptoms).',
    'portello': 'Portello et al., Optometry and Vision Science, 2013 (incomplete blinks and symptoms).',
    'kim': 'Kim et al., Contact Lens & Anterior Eye, 2021 (blink exercises).',
    'bababekova': 'Bababekova et al., Optometry and Vision Science, 2011 (smartphone viewing distance 32-36 cm).',
    'hansraj': 'Hansraj, Surgical Technology International, 2014 (neck load by head flexion).',
    'chang': 'Chang et al., PNAS, 2015 (evening screen light delays sleep).',
    'cvs': 'Screen time over 4 hours a day is a common risk factor for digital eye strain in student surveys '
           '(e.g. Uwimana et al., 2022; Altalhi et al., 2020).',
}


def neck_load_kg(deg):
    """Load on the neck by forward head bend, interpolated from Hansraj (2014)."""
    pts = [(0, 5.4), (15, 12.2), (30, 18.1), (45, 22.2), (60, 27.2)]
    d = max(0.0, min(60.0, deg))
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if d <= x1:
            return y0 + (d - x0) / (x1 - x0) * (y1 - y0)
    return 27.2


def _model():
    global _MODEL
    if _MODEL is None:
        try:
            with open(_MODEL_PATH, encoding='utf-8') as fh:
                _MODEL = json.load(fh)
        except (OSError, ValueError):
            _MODEL = {}
    return _MODEL


def _logistic(m, feats):
    z = m['intercept']
    for name, w in m['coef'].items():
        x = feats.get(name)
        if x is None:
            return None
        mu, sd = m['scale'][name]
        z += w * (x - mu) / (sd or 1)
    return 1 / (1 + math.exp(-z))


def _screen_time_share(m, hours):
    """The model's probability of eye symptoms for these hours. The survey only had people at 4 to 18 hours a day, so
    outside that range it is not asked to guess: below, it fades to 0 at 2 hours like the rule; above, it stays put."""
    if not m:
        return None
    lo, hi = m['range']
    p = _logistic(m, {'screen_hours': min(max(hours, lo), hi)})
    if p is None:
        return None
    return p * clip((hours - 2) / (lo - 2)) if hours < lo else p


def _num(d, k):
    v = d.get(k)
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def clip(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def level(score):
    return 'high' if score >= 60 else 'moderate' if score >= 35 else 'low'


def screen(metrics: dict, self_report: dict, previous_risk: dict | None = None):
    """Returns (risk, findings, alerts, model). risk: {eye, neck, sleep: {score, level, parts}};
    findings: [{code, title, severity, evidence, suggestion, source}]; alerts: [{severity, code, message}]."""
    s = metrics.get('summary') or {}
    sr = self_report or {}
    symptoms = {x for x in (sr.get('symptoms') or []) if x in SYMPTOMS}
    eye_feel, neck_feel = _num(sr, 'eyeStrain'), _num(sr, 'neckPain')
    findings, alerts = [], []
    model_used = RULES

    def find(code, title, severity, evidence, suggestion, source):
        findings.append({'code': code, 'title': title, 'severity': severity, 'evidence': evidence,
                         'suggestion': suggestion, 'source': SOURCES.get(source, source)})

    hours = (_num(s, 'watchedMinPerDay') or 0) / 60
    blink, base = _num(s, 'blinkRate'), _num(s, 'blinkBase') or 15.0
    full, near = _num(s, 'fullBlinkPct'), _num(s, 'nearPct')
    dist = _num(s, 'distanceCm')
    neck, neck_peak = _num(s, 'neckDeg'), _num(s, 'neckPeakDeg')
    breaks = _num(s, 'breaksPerHour')
    late = _num(s, 'lateNightMinPerDay') or 0
    fatigue = _num(s, 'strainFatigue')

    # ---- eyes ----
    parts = {}
    p_model = _screen_time_share(_model().get('eye'), hours)
    if p_model is not None:
        parts['screenTime'] = round(30 * p_model, 1)
        model_used = f"{RULES} + {_model().get('version', 'survey')}"
    else:
        parts['screenTime'] = round(30 * clip((hours - 2) / 4), 1)
    if hours >= 4:
        find('long_screen_time', 'Long daily screen sessions', 'warn' if hours < 7 else 'high',
             f'{hours:.1f} hours a day in the watched apps.',
             'Plan breaks between sessions; set a daily limit in the Guard.', 'cvs')
    if blink is not None:
        ratio = blink / base
        parts['blinkRate'] = round(25 * clip((0.9 - ratio) / 0.5), 1)
        if ratio < 0.6 or blink < 8:
            find('low_blink_rate', 'Blinking much less than at rest', 'high' if blink < 6 else 'warn',
                 f'{blink:.1f} blinks a minute while playing, against {base:.0f} at rest ({100 * ratio:.0f}%).',
                 'Every 20 minutes, look 6 m away for 20 seconds. If eyes feel dry or gritty, consider an eye exam '
                 'for dry eye.', 'aao')
    if full is not None:
        parts['incompleteBlinks'] = round(15 * clip((80 - full) / 40), 1)
        if full < 60:
            find('incomplete_blinks', 'Many incomplete blinks', 'warn',
                 f'Only {full:.0f}% of blinks close fully.', 'Blink exercises: ten slow full blinks every 20 minutes '
                 '(Blink Coach in the app).', 'portello')
    if near is not None:
        parts['nearScreen'] = round(15 * clip((near - 20) / 50), 1)
        if near > 30:
            find('near_screen', 'Screen held too close', 'warn' if near < 60 else 'high',
                 f'Closer than 30 cm for {near:.0f}% of the time' + (f' (median {dist:.0f} cm).' if dist else '.'),
                 'Hold the phone at least 30-35 cm away or enlarge text. For children and teens, near work is a '
                 'concern for myopia: consider a vision check.', 'bababekova')
    if breaks is not None and hours >= 1:
        parts['fewBreaks'] = round(10 * clip((1 - breaks) / 1), 1)
    feel = (eye_feel or 0) / 10
    parts['symptoms'] = round(15 * feel + min(10, 3 * len(symptoms & EYE_SYMPTOMS)), 1)
    eye = round(min(100, sum(parts.values())))
    risk = {'eye': {'score': eye, 'level': level(eye), 'parts': parts}}
    if eye >= 60 and (eye_feel and eye_feel >= 5 or symptoms & EYE_SYMPTOMS):
        find('possible_digital_eye_strain', 'Screening suggests digital eye strain', 'high',
             f'Eye score {eye} with symptoms reported' + (f' (eye discomfort {eye_feel:.0f}/10).' if eye_feel else '.'),
             'Consider a comprehensive eye exam, including refraction and a dry-eye assessment.', 'aao')

    # ---- neck ----
    parts = {}
    if neck is not None:
        parts['flexion'] = round(45 * clip((neck - 10) / 40), 1)
        parts['duration'] = round(20 * clip((hours - 1) / 4), 1) if neck > 20 else 0.0
        if neck > 25:
            kg = neck_load_kg(neck)
            find('neck_flexion', 'Sustained forward head bend', 'warn' if neck < 40 else 'high',
                 f'Head bent about {neck:.0f}° on average while playing: roughly {kg:.0f} kg on the neck instead of 5.',
                 'Raise the phone to eye level and rest the elbows. If pain persists, consider a physiotherapy '
                 'assessment.', 'hansraj')
    if neck_peak is not None:
        parts['peaks'] = round(10 * clip((neck_peak - 40) / 20), 1)
    parts['symptoms'] = round(2 * (neck_feel or 0) + min(10, 5 * len(symptoms & NECK_SYMPTOMS)), 1)
    nk = round(min(100, sum(parts.values())))
    risk['neck'] = {'score': nk, 'level': level(nk), 'parts': parts}
    if nk >= 60 and (neck_feel and neck_feel >= 5 or symptoms & NECK_SYMPTOMS):
        find('possible_text_neck', 'Screening suggests text-neck strain', 'high',
             f'Neck score {nk} with neck symptoms reported.',
             'Consider a musculoskeletal assessment (posture, range of motion); ergonomic advice.', 'hansraj')

    # ---- sleep ----
    parts = {'lateNight': round(50 * clip((late - 10) / 60), 1)}
    if fatigue is not None:
        parts['fatigue'] = round(30 * clip(fatigue / 100), 1)
    parts['symptoms'] = 20.0 if 'poor_sleep' in symptoms else 0.0
    sl = round(min(100, sum(parts.values())))
    risk['sleep'] = {'score': sl, 'level': level(sl), 'parts': parts}
    if late > 20:
        find('late_night', 'Screen use late at night', 'warn' if late < 60 else 'high',
             f'About {late:.0f} minutes a night after 11 pm.', 'Stop screens 30-60 minutes before sleep; the warm '
             'filter helps less than stopping.', 'chang')

    # ---- alerts ----
    for code, name in RED_FLAGS.items():
        if code in symptoms:
            alerts.append({'severity': 'urgent', 'code': 'red_flag_' + code,
                           'message': f'{name} reported. This is not explained by screen use: advise prompt eye care.'})
    if (eye_feel or 0) >= 7 or (neck_feel or 0) >= 7:
        alerts.append({'severity': 'high', 'code': 'severe_symptoms',
                       'message': f'Severe symptoms reported: eyes {eye_feel or 0:.0f}/10, neck {neck_feel or 0:.0f}/10.'})
    for f in findings:
        if f['severity'] == 'high':
            alerts.append({'severity': 'high', 'code': f['code'], 'message': f"{f['title']}. {f['evidence']}"})
    for k, name in (('eye', 'Eye'), ('neck', 'Neck'), ('sleep', 'Sleep')):
        prev = ((previous_risk or {}).get(k) or {}).get('score')
        if prev is not None and risk[k]['score'] - prev >= 15:
            alerts.append({'severity': 'warn', 'code': f'{k}_worse',
                           'message': f'{name} score rose from {prev} to {risk[k]["score"]} since the last report.'})
    return risk, findings, alerts, model_used


def model_info():
    m = _model()
    return {'rules': RULES, 'model': m.get('version'), 'metrics': m.get('metrics'), 'data': m.get('data')}
