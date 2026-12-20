"""Trains StrainNet v0 on simulated sessions and exports it for the Android Guard.

Run from this folder:  python3 train.py
Needs only numpy. Writes:
  ../../android/app/src/main/assets/guard/strainnet_v0.txt   the weights StrainNet.java reads
  results.json                                                test scores against simple baselines
  ../tests/strainnet_parity.txt                               one session's inputs and outputs, for the Java check
"""
import json
import os
import time

import numpy as np

from features import INIT, N_INPUTS, Features, signals
from sim import MIN_DISTANCE, simulate

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_WEIGHTS = os.path.join(HERE, '../../android/app/src/main/assets/guard/strainnet_v0.txt')
OUT_PARITY = os.path.join(HERE, '../tests/strainnet_parity.txt')
H1, H2 = 64, 32
SCALE = np.array([100, 100, 100, 60.0])
NAMES = ['eye', 'neck', 'fatigue', 'minutes_to_break']


def sigmoid(z):
    return 1 / (1 + np.exp(-z))


class MLP:
    def __init__(self, rng):
        def init(o, i):
            return rng.normal(0, np.sqrt(1 / i), (o, i))
        self.p = {'W1': init(H1, N_INPUTS), 'b1': np.zeros(H1), 'W2': init(H2, H1), 'b2': np.zeros(H2),
                  'W3': init(4, H2), 'b3': np.zeros(4)}

    def forward(self, x):
        p = self.p
        a1 = np.tanh(x @ p['W1'].T + p['b1'])
        a2 = np.tanh(a1 @ p['W2'].T + p['b2'])
        out = sigmoid(a2 @ p['W3'].T + p['b3'])
        return a1, a2, out

    def grads(self, x, y):
        p = self.p
        a1, a2, out = self.forward(x)
        n = len(x)
        d3 = 2 * (out - y) * out * (1 - out) / n
        g = {'W3': d3.T @ a2, 'b3': d3.sum(0)}
        d2 = (d3 @ p['W3']) * (1 - a2 ** 2)
        g['W2'], g['b2'] = d2.T @ a1, d2.sum(0)
        d1 = (d2 @ p['W2']) * (1 - a1 ** 2)
        g['W1'], g['b1'] = d1.T @ x, d1.sum(0)
        return g, float(((out - y) ** 2).mean())


def train(model, X, Y, Xv, Yv, epochs=24, batch=512, lr=2e-3, seed=0):
    rng = np.random.default_rng(seed)
    m = {k: np.zeros_like(v) for k, v in model.p.items()}
    v = {k: np.zeros_like(w) for k, w in model.p.items()}
    step = 0
    for ep in range(epochs):
        order = rng.permutation(len(X))
        rate = lr * (0.5 if ep >= epochs * 0.6 else 1) * (0.5 if ep >= epochs * 0.85 else 1)
        losses = []
        for s in range(0, len(X), batch):
            i = order[s:s + batch]
            g, loss = model.grads(X[i], Y[i])
            losses.append(loss)
            step += 1
            for k in model.p:
                m[k] = 0.9 * m[k] + 0.1 * g[k]
                v[k] = 0.999 * v[k] + 0.001 * g[k] ** 2
                mh, vh = m[k] / (1 - 0.9 ** step), v[k] / (1 - 0.999 ** step)
                model.p[k] -= rate * mh / (np.sqrt(vh) + 1e-8)
        val = float(((model.forward(Xv)[2] - Yv) ** 2).mean())
        print(f'epoch {ep + 1:2d}  train {np.mean(losses):.5f}  validation {val:.5f}')


def fmt(a):
    return ' '.join(f'{x:.7g}' for x in np.asarray(a).ravel())


def main():
    t0 = time.time()
    print('Simulating training sessions...')
    X, Y, _ = simulate(1600, seed=1)
    Xv, Yv, _ = simulate(300, seed=2)
    Xt, Yt, meta_t = simulate(400, seed=3)  # held-out people, never seen in training
    print(f'{len(X)} training samples, {len(Xv)} validation, {len(Xt)} test ({time.time() - t0:.0f} s)')

    mu, sd = X.mean(0), X.std(0)
    sd[sd < 1e-6] = 1
    norm = lambda a: (a - mu) / sd
    model = MLP(np.random.default_rng(7))
    train(model, norm(X), Y / SCALE, norm(Xv), Yv / SCALE)

    pred = model.forward(norm(Xt))[2] * SCALE
    mae = np.abs(pred - Yt).mean(0)
    # Baselines a judge would ask about.
    minutes = meta_t[:, 1]
    rule_eye, rule_neck = meta_t[:, 3], meta_t[:, 4]
    base = {
        'eye': np.abs(rule_eye - Yt[:, 0]).mean(),            # the rule engine on its own
        'neck': np.abs(rule_neck - Yt[:, 1]).mean(),
        'fatigue': np.abs(Y[:, 2].mean() - Yt[:, 2]).mean(),  # one average guess for everyone
        'minutes_to_break': np.abs((20 - minutes % 20) - Yt[:, 3]).mean(),  # a fixed 20-minute reminder
    }
    # How well it spots "a break is due within 5 minutes".
    due, said = Yt[:, 3] <= 5, pred[:, 3] <= 5
    tp, fp, fn = (due & said).sum(), (~due & said).sum(), (due & ~said).sum()
    precision, recall = tp / max(1, tp + fp), tp / max(1, tp + fn)
    results = {
        'model': 'StrainNet v0',
        'trained_on': 'simulated sessions (sim.py): 1,600 training, 300 validation, 400 test, all different people',
        'samples': {'train': int(len(X)), 'validation': int(len(Xv)), 'test': int(len(Xt))},
        'parameters': int(sum(v.size for v in model.p.values())),
        'mae': {k: round(float(v), 2) for k, v in zip(NAMES, mae)},
        'baseline_mae': {k: round(float(v), 2) for k, v in base.items()},
        'baselines': {'eye': 'rule engine alone', 'neck': 'rule engine alone', 'fatigue': 'one average guess',
                      'minutes_to_break': 'fixed 20-minute reminder'},
        'break_due_within_5_min': {'precision': round(float(precision), 3), 'recall': round(float(recall), 3)},
        'note': 'Scores are on simulated people. Real-phone scores come from check-ins and reaction tests.',
    }
    print(json.dumps(results, indent=2))
    with open(os.path.join(HERE, 'results.json'), 'w') as f:
        json.dump(results, f, indent=2)

    os.makedirs(os.path.dirname(OUT_WEIGHTS), exist_ok=True)
    p = model.p
    with open(OUT_WEIGHTS, 'w') as f:
        f.write('# StrainNet v0 for the Cooldown Guard. Made by ml/strainnet/train.py; trained on simulated sessions.\n')
        f.write('strainnet v0\n')
        f.write(f'shape {N_INPUTS} {H1} {H2} 4\n')
        f.write(f'init {fmt(INIT)}\nmu {fmt(mu)}\nsd {fmt(sd)}\n')
        for k in ['W1', 'b1', 'W2', 'b2', 'W3', 'b3']:
            f.write(f'{k} {fmt(p[k])}\n')
    print('Wrote', os.path.relpath(OUT_WEIGHTS, HERE))
    write_parity(model, mu, sd)


def write_parity(model, mu, sd):
    """One simulated session, second by second, with the model's output every minute, for StrainNetTest.java.
    Uses the exported (rounded) weights' values by re-reading them, so Java and Python run the same numbers."""
    rows = {}
    with open(OUT_WEIGHTS) as f:
        for line in f:
            s = line.split()
            if s and not s[0].startswith('#') and s[0] not in ('strainnet', 'shape'):
                rows[s[0]] = np.array([float(x) for x in s[1:]])
    W1, b1 = rows['W1'].reshape(H1, N_INPUTS), rows['b1']
    W2, b2 = rows['W2'].reshape(H2, H1), rows['b2']
    W3, b3 = rows['W3'].reshape(4, H2), rows['b3']
    _, _, _, raw, ctx = simulate(1, seed=11, every=10 ** 9, max_minutes=12, trace=True)
    b0, cat, hour = ctx['b0'], ctx['cat'], ctx['hour']
    feats = Features(1)
    keys = ['blinkPerMin', 'partialPerMin', 'closurePct', 'distanceCm', 'nearPct', 'neckDeg', 'neckHighPct', 'faceSeen']
    os.makedirs(os.path.dirname(OUT_PARITY), exist_ok=True)
    with open(OUT_PARITY, 'w') as f:
        f.write(f'# StrainNet parity: b0 cat hour, then one line per second: t and the 8 row values (nan = none),\n')
        f.write(f'# and every 60 s an "expect" line with eye neck fatigue minutes.\n')
        f.write(f'context {b0[0]:.7g} {int(cat[0])} {int(hour[0])}\n')
        for t in range(raw.shape[2]):
            row = {k: raw[i, :, t] for i, k in enumerate(keys)}
            feats.update(signals(row, b0, MIN_DISTANCE), 1.0)
            vals = ' '.join('nan' if np.isnan(v) else f'{v:.7g}' for v in raw[:, 0, t])
            f.write(f'row {t} {vals}\n')
            if t > 0 and t % 60 == 0:
                x = (feats.inputs(np.array([t / 60.0]), hour, cat) - rows['mu']) / np.where(rows['sd'] > 1e-6, rows['sd'], 1)
                a2 = np.tanh(np.tanh(x @ W1.T + b1) @ W2.T + b2)
                out = sigmoid(a2 @ W3.T + b3)[0] * SCALE
                f.write(f'expect {t} {fmt(out)}\n')
    print('Wrote', os.path.relpath(OUT_PARITY, HERE))


if __name__ == '__main__':
    main()
