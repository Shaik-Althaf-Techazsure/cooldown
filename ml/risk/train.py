"""Train and test the survey models for the health check-up, and write risk_v1.json (used by the server), js/risk-model.js
(the same model for the phone) and results.json (every number quoted in MODEL_CARD.md).

    python ml/risk/train.py ~/cooldown-work/datasets/mendeley

Data (CC BY 4.0, not stored in this repository):
  eyes  10.17632/bxjdby69yj.1  "prevalence study data set.xlsx" (100 students) and "Dataset of study.xlsx" (370)
  neck  10.17632/py736nnsb3.1  "TNS PR.xlsx" (400 students). It contains names: that column is never used.

Design
  * Outcomes are the questionnaires' published cut-offs: CVS-Q >= 6 (computer vision syndrome) and NDI >= 15 of 50
    (moderate neck disability or worse).
  * The 370-person file only kept people who already had CVS-Q >= 6, so it cannot teach who gets symptoms. The eye
    model is fitted on the 100 unselected people. The 370 (minus people who are in both files) are only used to check
    that more hours also go with more severe symptoms.
  * A model is used in the app only if its cross-validated AUC is at least 0.70. Otherwise the published-research
    rules stay.
"""
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from lib import auc, bootstrap_auc, cross_val, fit_logistic, read_xlsx  # noqa: E402

VERSION = 'survey-eye-v1'
MIN_AUC = 0.70


def num(v):
    """Numbers, plus the few answers typed as '>2' or '<2' (taken as half an hour above or below)."""
    if isinstance(v, (int, float)):
        return float(v)
    t = str(v).strip()
    return float(t.lstrip('<>')) + (0.5 if t[0] == '>' else -0.5 if t[0] == '<' else 0)


def table(path, cols):
    rows = read_xlsx(path)
    return np.array([[num(r[c]) for c in cols] for r in rows[1:] if r and r[0] not in (None, '')])


def r3(x):
    return [r3(v) for v in x] if isinstance(x, (list, tuple)) else round(float(x), 3)


def oof_probs(X, y, k=5, repeats=20, seed=7):
    """Mean out-of-fold probability for each person, for calibration and Brier score."""
    from lib import predict, stratified_folds
    rng = np.random.default_rng(seed)
    total = np.zeros(len(y))
    for _ in range(repeats):
        for test in stratified_folds(y, k, rng):
            train = np.setdiff1d(np.arange(len(y)), test)
            total[test] += predict(fit_logistic(X[train], y[train]), X[test])
    return total / repeats


def diff_ci(y, a, b, n=2000, seed=7):
    """95% bootstrap interval for AUC(a) - AUC(b) on the same people."""
    rng = np.random.default_rng(seed)
    out = []
    while len(out) < n:
        i = rng.integers(0, len(y), len(y))
        if 0 < y[i].sum() < len(y):
            out.append(auc(y[i], a[i]) - auc(y[i], b[i]))
    return r3([np.percentile(out, 2.5), np.percentile(out, 97.5)])


def eyes(folder):
    cols = [1, 2, 3, 4, 5, 6, 7]  # age, gender, height, weight, bmi, screen hours, CVS-Q
    prev = table(os.path.join(folder, 'prevalence study data set.xlsx'), cols)
    study = table(os.path.join(folder, 'Dataset of study.xlsx'), cols)
    hours, y = prev[:, 5], (prev[:, 6] >= 6).astype(int)
    X = hours[:, None]
    cv, folds, _ = cross_val(X, y)
    p = oof_probs(X, y)
    rule = np.clip((hours - 2) / 4, 0, 1)  # the rule this model replaces
    b0, b, mu, sd = fit_logistic(X, y)
    model = {'intercept': float(b0), 'coef': {'screen_hours': float(b[0])},
             'scale': {'screen_hours': [float(mu[0]), float(sd[0])]},
             'range': [float(hours.min()), float(hours.max())]}

    # People who may be in both files: at least 5 of the 7 answers equal. Deliberately broad, so it also drops some
    # different people who happen to look alike.
    same = np.array([(np.abs(prev - row) < 1e-9).sum(axis=1).max() >= 5 for row in study])
    new = study[~same]
    severe = (new[:, 6] >= 12).astype(int)
    order = np.argsort(p)
    result = {
        'outcome': 'CVS-Q >= 6', 'feature': 'screen hours a day', 'n': len(y), 'positives': int(y.sum()),
        'hoursRange': r3([hours.min(), hours.max()]),
        # One rising feature ranks people exactly as the hours themselves do, so the interval is taken on the hours.
        # Averaged held-out predictions would split people with equal hours in the wrong order.
        'cvAuc': r3(cv), 'auc': r3(auc(y, hours)), 'auc95': r3(bootstrap_auc(y, hours)),
        'cvAucRange': r3([min(folds), max(folds)]),
        'ruleAuc': r3(auc(y, rule)), 'modelMinusRule95': diff_ci(y, hours, rule),
        'brier': r3(np.mean((p - y) ** 2)), 'brierBaseRate': r3(np.mean((y.mean() - y) ** 2)),
        'calibration': [{'n': len(g), 'predicted': r3(p[g].mean()), 'observed': r3(y[g].mean())}
                        for g in np.array_split(order, 4)],
        'severityCheck': {'outcome': 'CVS-Q >= 12 among other people who all had CVS-Q >= 5', 'n': len(new),
                          'excludedAsPossiblySamePeople': int(same.sum()), 'positives': int(severe.sum()),
                          'auc': r3(auc(severe, new[:, 5])), 'auc95': r3(bootstrap_auc(severe, new[:, 5]))},
    }
    return model, result


def neck(folder):
    # age, gender, bmi, hours, nomophobia score, craniovertebral angle, sagittal head angle, NDI
    d = table(os.path.join(folder, 'TNS PR.xlsx'), [3, 4, 8, 9, 20, 22, 24, 17])
    y = (d[:, 7] >= 15).astype(int)
    sets = {'hours of use': [3], 'measured neck angles': [5, 6],
            'hours, angles, age, gender, BMI': [0, 1, 2, 3, 5, 6],
            'all, with phone-dependence score': [0, 1, 2, 3, 4, 5, 6]}
    out = {}
    for name, c in sets.items():
        cv, _, _ = cross_val(d[:, c], y)
        out[name] = {'cvAuc': r3(cv), 'auc95': r3(bootstrap_auc(y, oof_probs(d[:, c], y)))}
    return {'outcome': 'NDI >= 15 of 50', 'n': len(y), 'positives': int(y.sum()), 'models': out}


def main(folder):
    model, e = eyes(folder)
    n = neck(folder)
    e['used'] = bool(e['cvAuc'] >= MIN_AUC)
    n['used'] = bool(max(m['cvAuc'] for m in n['models'].values()) >= MIN_AUC)
    if n['used']:
        raise SystemExit('A neck model passed the bar: add it to the output and to risk.py and screening.js.')
    results = {'version': VERSION, 'minAuc': MIN_AUC, 'eye': e, 'neck': n}
    with open(os.path.join(HERE, 'results.json'), 'w') as fh:
        json.dump(results, fh, indent=1)
    path = os.path.join(HERE, 'risk_v1.json')
    js = os.path.join(HERE, '..', '..', 'js', 'risk-model.js')
    if not e['used']:
        if os.path.exists(path):
            os.remove(path)
        with open(js, 'w') as fh:
            fh.write('// Made by ml/risk/train.py: no survey model passed, so the rules are used.\nexport default null;\n')
        print('Eye model did not pass the bar: rules stay.')
    else:
        out = {'version': VERSION, 'eye': model,
               'metrics': {'predicts': 'CVS-Q score of 6 or more', 'crossValidatedAuc': e['cvAuc'],
                           'auc95PercentRange': e['auc95'], 'aucOfTheRuleItReplaces': e['ruleAuc'],
                           'comparison': 'About level with the rule: not proven better'},
               'data': {'survey': 'Screen time and eye symptoms in college students', 'people': e['n'],
                        'doi': '10.17632/bxjdby69yj.1', 'licence': 'CC BY 4.0'}}
        with open(path, 'w') as fh:
            json.dump(out, fh, indent=1)
        with open(js, 'w') as fh:  # the same model for the phone, which scores check-ups offline
            fh.write('// Made by ml/risk/train.py from the survey data. Do not edit: run the script again.\n'
                     f'export default {json.dumps(out, indent=2)};\n')
        z = lambda h: 1 / (1 + math.exp(-(model['intercept'] + model['coef']['screen_hours'] *
                                         (h - model['scale']['screen_hours'][0]) / model['scale']['screen_hours'][1])))
        print('P(symptoms) by hours:', {h: round(z(h), 2) for h in (4, 5, 6, 8, 10, 12, 18)})
    print(json.dumps(results, indent=1))


if __name__ == '__main__':
    main(os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else '~/cooldown-work/datasets/mendeley'))
