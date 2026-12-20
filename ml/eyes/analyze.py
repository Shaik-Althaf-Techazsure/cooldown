"""Checks the app's eyes-closed rule against the labelled photos scored by validate.py, and tries a small calibrated
model. Writes ml/eyes/results.json and, if the model earns its place, ml/eyes/eye_state_v1.json.

    python -I ml/eyes/analyze.py

Real (CEW) and AI-generated (hf) photos are always reported apart, never pooled. Needs only numpy.
"""
import csv
import json
import os
import re

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
APP_FULL, APP_PART = 0.35, 0.22  # the app's default full-blink and part-way-blink thresholds (SignalEngine)
BOOT, SEED = 2000, 7
FEATURES = ['blink_mean', 'blink_diff', 'squint_mean', 'ear_mean']


def load(name):
    path = os.path.join(HERE, f'scores_{name}.csv')
    if not os.path.exists(path):
        return None
    rows = list(csv.DictReader(open(path)))
    d = {'n': len(rows), 'face': np.array([int(r['face']) for r in rows]),
         'y_all': np.array([int(r['closed']) for r in rows]), 'id_all': [r['image_id'] for r in rows]}
    rows = [r for r in rows if r['face'] == '1']
    f = lambda k: np.array([float(r[k]) for r in rows])
    d['y'] = np.array([int(r['closed']) for r in rows])
    d['id'] = [r['image_id'] for r in rows]
    d['blink'] = (f('blink_l') + f('blink_r')) / 2  # the app's score
    d['X'] = np.column_stack([d['blink'], abs(f('blink_l') - f('blink_r')),
                              (f('squint_l') + f('squint_r')) / 2, (f('ear_l') + f('ear_r')) / 2])
    return d


def auc(y, s):
    """Chance that a random closed-eye photo scores higher than a random open-eye one (ties count half)."""
    pos, neg = s[y == 1], s[y == 0]
    if len(pos) == 0 or len(neg) == 0:
        return None
    _, where, counts = np.unique(np.concatenate([pos, neg]), return_inverse=True, return_counts=True)
    ranks = (np.cumsum(counts) - (counts - 1) / 2)[where]  # rank 1 = lowest; tied scores share their average rank
    return float((ranks[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


def rates(y, pred):
    tp, tn = int(((pred == 1) & (y == 1)).sum()), int(((pred == 0) & (y == 0)).sum())
    fp, fn = int(((pred == 1) & (y == 0)).sum()), int(((pred == 0) & (y == 1)).sum())
    sens = tp / (tp + fn) if tp + fn else None
    spec = tn / (tn + fp) if tn + fp else None
    bal = (sens + spec) / 2 if sens is not None and spec is not None else None
    return {'accuracy': (tp + tn) / len(y), 'sensitivity': sens, 'specificity': spec, 'balanced_accuracy': bal,
            'tp': tp, 'tn': tn, 'fp': fp, 'fn': fn}


def best_threshold(y, s):
    """The cut-off on s that gives the highest balanced accuracy (midpoints between neighbouring scores)."""
    v = np.unique(s)
    cuts = (v[1:] + v[:-1]) / 2
    pos, neg = s[y == 1], s[y == 0]
    sens = np.array([(pos >= c).mean() for c in cuts])
    spec = np.array([(neg < c).mean() for c in cuts])
    i = int(np.argmax(sens + spec))
    return float(cuts[i])


def boot_ci(y, preds, scores, seed=SEED):
    """95% bootstrap intervals (2,000 resamples of the photos) for accuracy and AUC."""
    rng = np.random.default_rng(seed)
    accs, aucs = [], []
    for _ in range(BOOT):
        i = rng.integers(0, len(y), len(y))
        accs.append([(p[i] == y[i]).mean() for p in preds])
        if scores is not None:
            aucs.append(auc(y[i], scores[i]))
    out = {'accuracy_ci': [np.percentile(np.array(accs)[:, k], [2.5, 97.5]).round(4).tolist() for k in range(len(preds))]}
    if scores is not None and None not in aucs:
        out['auc_ci'] = np.percentile(aucs, [2.5, 97.5]).round(4).tolist()
    return out


def describe(name, d):
    """Every metric for one dataset, all photos, using the app's still-image rule."""
    y, s = d['y'], d['blink']
    r = {'photos': d['n'], 'closed_photos': int(d['y_all'].sum()), 'open_photos': int((1 - d['y_all']).sum()),
         'faces_found': int(d['face'].sum()), 'face_rate': float(d['face'].mean()),
         'face_rate_closed': float(d['face'][d['y_all'] == 1].mean()) if d['y_all'].any() else None,
         'face_rate_open': float(d['face'][d['y_all'] == 0].mean()) if (1 - d['y_all']).any() else None}
    for t in (APP_FULL, APP_PART):
        r[f'at_{t}'] = rates(y, (s >= t).astype(int))
    r['auc_blink'] = auc(y, s)
    r['auc_ear'] = auc(y, -d['X'][:, 3])  # lower EAR means more closed
    ci = boot_ci(y, [(s >= APP_FULL).astype(int), (s >= APP_PART).astype(int)], s if r['auc_blink'] else None)
    r[f'at_{APP_FULL}']['accuracy_ci'], r[f'at_{APP_PART}']['accuracy_ci'] = ci['accuracy_ci']
    r['auc_blink_ci'] = ci.get('auc_ci')
    if r['auc_blink'] is not None:
        t = best_threshold(y, s)
        r['best_threshold_in_sample'] = {'threshold': round(t, 4), **rates(y, (s >= t).astype(int)),
                                         'note': 'chosen and scored on the same photos, so optimistic'}
    return r


def fit_logistic(X, y, l2=1e-3, iters=50):
    """Plain logistic regression by Newton's method on scaled features, with a small ridge to keep it stable."""
    mu, sd = X.mean(0), X.std(0)
    Z = np.column_stack([np.ones(len(X)), (X - mu) / sd])
    w = np.zeros(Z.shape[1])
    for _ in range(iters):
        p = 1 / (1 + np.exp(-Z @ w))
        g = Z.T @ (p - y) + l2 * np.r_[0, w[1:]]
        H = (Z * (p * (1 - p))[:, None]).T @ Z + l2 * np.diag(np.r_[0, np.ones(len(w) - 1)])
        step = np.linalg.solve(H, g)
        w -= step
        if np.abs(step).max() < 1e-10:
            break
    return mu, sd, w


def predict(model, X):
    mu, sd, w = model
    return 1 / (1 + np.exp(-(w[0] + ((X - mu) / sd) @ w[1:])))


def group(image_id):
    # Some CEW closed-eye photos hold two faces (..._face_1, ..._face_2): keep both on the same side of the split.
    return re.sub(r'_face_\d+\.jpg$', '', image_id)


def held_out(cew, hf):
    """Splits CEW in half by source photo (fixed seed), tunes on one half plus the AI-generated photos, and
    scores only on the other, real, half."""
    groups = sorted(set(group(i) for i in cew['id']))
    rng = np.random.default_rng(SEED)
    test_groups = set(rng.permutation(groups)[: len(groups) // 2])
    test = np.array([group(i) in test_groups for i in cew['id']])
    tr, te = ~test, test
    y_tr, y_te = cew['y'][tr], cew['y'][te]

    # 1. The app's rule as it is: blink score >= 0.35.
    base = (cew['blink'][te] >= APP_FULL).astype(int)
    # 2. Same score, cut-off tuned on the real training half only.
    t_blink = best_threshold(y_tr, cew['blink'][tr])
    tuned = (cew['blink'][te] >= t_blink).astype(int)
    # 3. Logistic regression on four features, trained on AI-generated photos + the real training half. Its cut-off
    #    is tuned on the real training half, since real faces are what the app will see.
    X_tr = np.vstack([hf['X'], cew['X'][tr]])
    model = fit_logistic(X_tr, np.r_[hf['y'], y_tr])
    t_lr = best_threshold(y_tr, predict(model, cew['X'][tr]))
    p_te = predict(model, cew['X'][te])
    lr = (p_te >= t_lr).astype(int)

    out = {'split': {'seed': SEED, 'train_photos': int(tr.sum()), 'test_photos': int(te.sum()),
                     'test_closed': int(y_te.sum()), 'test_open': int((1 - y_te).sum()),
                     'train_for_model': {'ai_generated': len(hf['y']), 'cew_train_half': int(tr.sum())}}}
    ci = boot_ci(y_te, [base, tuned, lr], None)
    for k, (name, pred, score, thr) in enumerate([('app_rule_0.35', base, cew['blink'][te], APP_FULL),
                                                  ('blink_tuned_on_train_half', tuned, cew['blink'][te], t_blink),
                                                  ('logistic_v1', lr, p_te, t_lr)]):
        out[name] = {'threshold': round(thr, 4), **rates(y_te, pred), 'accuracy_ci': ci['accuracy_ci'][k],
                     'auc': auc(y_te, score), 'auc_ci': boot_ci(y_te, [pred], score)['auc_ci']}

    # Paired bootstrap: resample the same test photos for both rules, so the difference is measured directly.
    rng = np.random.default_rng(SEED + 1)
    diffs = {'logistic_v1': [], 'blink_tuned_on_train_half': []}
    for _ in range(BOOT):
        i = rng.integers(0, len(y_te), len(y_te))
        base_acc = (base[i] == y_te[i]).mean()
        diffs['logistic_v1'].append((lr[i] == y_te[i]).mean() - base_acc)
        diffs['blink_tuned_on_train_half'].append((tuned[i] == y_te[i]).mean() - base_acc)
    for name, v in diffs.items():
        out[name]['accuracy_gain_vs_app_rule'] = round(float(out[name]['accuracy'] - out['app_rule_0.35']['accuracy']), 4)
        out[name]['accuracy_gain_ci'] = np.percentile(v, [2.5, 97.5]).round(4).tolist()

    # Keep the model only if its accuracy gain over the app's rule is clearly above zero on real held-out photos.
    keep = out['logistic_v1']['accuracy_gain_ci'][0] > 0
    lo_lr, hi_base = out['logistic_v1']['accuracy_ci'][0], out['app_rule_0.35']['accuracy_ci'][1]
    out['decision'] = {'keep_logistic_v1': bool(keep), 'rule': 'keep if the 95% paired-bootstrap interval of the '
                       'accuracy gain over the 0.35 rule on held-out CEW lies above 0',
                       'accuracy_cis_overlap': bool(lo_lr <= hi_base)}
    return out, model, t_lr


def main():
    data = {name: load(name) for name in ('cew', 'cewhi', 'hf')}
    results = {'thresholds': {'full_blink': APP_FULL, 'part_blink': APP_PART}, 'bootstrap_resamples': BOOT,
               'datasets': {k: describe(k, d) for k, d in data.items() if d is not None}}
    if data['cew'] is not None and data['hf'] is not None:
        results['held_out_cew'], model, t_lr = held_out(data['cew'], data['hf'])
        path = os.path.join(HERE, 'eye_state_v1.json')
        if results['held_out_cew']['decision']['keep_logistic_v1']:
            mu, sd, w = model
            json.dump({'name': 'eye_state_v1', 'features': FEATURES,
                       'feature_help': {'blink_mean': '(eyeBlinkLeft + eyeBlinkRight) / 2',
                                        'blink_diff': '|eyeBlinkLeft - eyeBlinkRight|',
                                        'squint_mean': '(eyeSquintLeft + eyeSquintRight) / 2',
                                        'ear_mean': 'mean 6-point eye aspect ratio of both eyes'},
                       'mean': mu.round(6).tolist(), 'std': sd.round(6).tolist(),
                       'coef': w[1:].round(6).tolist(), 'intercept': round(float(w[0]), 6),
                       'threshold': round(t_lr, 4), 'use': 'p = 1/(1+exp(-(intercept + sum(coef*(x-mean)/std)))); '
                                                          'eyes closed if p >= threshold',
                       'held_out_cew': results['held_out_cew']['logistic_v1']}, open(path, 'w'), indent=2)
        elif os.path.exists(path):
            os.remove(path)
    json.dump(results, open(os.path.join(HERE, 'results.json'), 'w'), indent=2)
    print_tables(results)


def pct(v):
    return '-' if v is None else f'{100 * v:.1f}%'


def ci(c):
    return f'{100 * c[0]:.1f}-{100 * c[1]:.1f}'


def print_tables(r):
    print('| Data | Photos | Face found | Thr | Accuracy (95% CI) | Sensitivity | Specificity | AUC (95% CI) |')
    print('|---|---|---|---|---|---|---|---|')
    for name, d in r['datasets'].items():
        for t in (APP_FULL, APP_PART):
            m = d[f'at_{t}']
            a = f"{d['auc_blink']:.3f} ({d['auc_blink_ci'][0]:.3f}-{d['auc_blink_ci'][1]:.3f})" if d['auc_blink'] else '-'
            print(f"| {name} | {d['photos']} | {pct(d['face_rate'])} | {t} | {pct(m['accuracy'])} ({ci(m['accuracy_ci'])}) "
                  f"| {pct(m['sensitivity'])} | {pct(m['specificity'])} | {a} |")
        if 'best_threshold_in_sample' in d:
            b = d['best_threshold_in_sample']
            print(f"| {name} best (in-sample) | | | {b['threshold']} | {pct(b['accuracy'])} | {pct(b['sensitivity'])} "
                  f"| {pct(b['specificity'])} | EAR AUC {d['auc_ear']:.3f} |")
    if 'held_out_cew' in r:
        h = r['held_out_cew']
        print(f"\nHeld-out real CEW half: {h['split']['test_photos']} photos "
              f"({h['split']['test_closed']} closed, {h['split']['test_open']} open)")
        print('| Rule | Thr | Accuracy (95% CI) | Sensitivity | Specificity | Bal. acc | AUC (95% CI) | Gain vs 0.35 (95% CI) |')
        print('|---|---|---|---|---|---|---|---|')
        for name in ('app_rule_0.35', 'blink_tuned_on_train_half', 'logistic_v1'):
            m = h[name]
            g = f"{100 * m['accuracy_gain_vs_app_rule']:+.1f} pts ({100 * m['accuracy_gain_ci'][0]:+.1f} to {100 * m['accuracy_gain_ci'][1]:+.1f})" \
                if 'accuracy_gain_ci' in m else '-'
            print(f"| {name} | {m['threshold']} | {pct(m['accuracy'])} ({ci(m['accuracy_ci'])}) | {pct(m['sensitivity'])} "
                  f"| {pct(m['specificity'])} | {pct(m['balanced_accuracy'])} | {m['auc']:.3f} ({m['auc_ci'][0]:.3f}-{m['auc_ci'][1]:.3f}) | {g} |")
        print('Decision:', h['decision'])


if __name__ == '__main__':
    main()
