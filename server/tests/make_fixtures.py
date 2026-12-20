"""Writes tests/fixtures/screening.json: cases scored by the server's engine, which the app's engine must match.
Run from the repo root after changing either: python server/tests/make_fixtures.py"""
import json
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from app import risk  # noqa: E402

rng = random.Random(3)
cases = [
    ({'summary': {}}, {}, None),
    ({'summary': {'watchedMinPerDay': 330, 'blinkRate': 6.5, 'blinkBase': 16, 'fullBlinkPct': 52, 'nearPct': 44, 'distanceCm': 27,
                  'neckDeg': 38, 'neckPeakDeg': 55, 'breaksPerHour': 0.3, 'lateNightMinPerDay': 45, 'strainFatigue': 60}},
     {'eyeStrain': 7, 'neckPain': 5, 'symptoms': ['dry_eyes', 'headache', 'neck_stiffness']}, None),
    ({'summary': {'watchedMinPerDay': 60, 'blinkRate': 15, 'neckDeg': 10}}, {}, {'eye': {'score': 10}}),
    ({'summary': {'watchedMinPerDay': 500, 'neckDeg': 52, 'nearPct': 75}}, {'symptoms': ['double_vision', 'poor_sleep']},
     {'eye': {'score': 5}, 'neck': {'score': 20}, 'sleep': {'score': 0}}),
]
for _ in range(40):
    s = {k: round(rng.uniform(lo, hi), rng.choice([0, 1])) for k, lo, hi in (
        ('watchedMinPerDay', 0, 600), ('blinkRate', 2, 25), ('blinkBase', 10, 22), ('fullBlinkPct', 20, 100), ('nearPct', 0, 100),
        ('distanceCm', 15, 45), ('neckDeg', 0, 70), ('neckPeakDeg', 10, 85), ('breaksPerHour', 0, 3),
        ('lateNightMinPerDay', 0, 120), ('strainFatigue', 0, 100)) if rng.random() < 0.85}
    sr = {'eyeStrain': rng.randint(0, 10), 'neckPain': rng.randint(0, 10),
          'symptoms': rng.sample(sorted(risk.SYMPTOMS), rng.randint(0, 4))} if rng.random() < 0.8 else {}
    prev = {k: {'score': rng.randint(0, 80)} for k in ('eye', 'neck', 'sleep')} if rng.random() < 0.5 else None
    cases.append(({'summary': s}, sr, prev))
out = []
with open(os.path.join(os.path.dirname(__file__), '..', '..', 'ml', 'risk', 'risk_v1.json'), encoding='utf-8') as fh:
    survey = json.load(fh)
hours = [({'summary': {'watchedMinPerDay': h * 30}}, {}, None) for h in range(0, 49)]  # every half hour to 24 h
for with_model, (m, sr, prev) in [(False, c) for c in cases] + [(True, c) for c in cases + hours]:
    risk._MODEL = survey if with_model else {}  # each case is scored by the rules alone and with the survey model
    rk, fs, al, model = risk.screen(m, sr, prev)
    out.append({'metrics': m, 'selfReport': sr, 'previous': prev, 'surveyModel': with_model, 'expected': {'risk': rk, 'findings': fs, 'alerts': al, 'model': model}})
path = os.path.join(os.path.dirname(__file__), '..', '..', 'tests', 'fixtures', 'screening.json')
with open(path, 'w') as fh:
    json.dump(out, fh, indent=1)
print(f'{len(out)} cases written to {os.path.normpath(path)}')
