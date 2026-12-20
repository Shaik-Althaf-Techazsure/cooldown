"""Simulated Guard sessions for training StrainNet v0.

Real labelled sessions do not exist yet, so v0 learns from simulated ones. Each simulated person has their own
relaxed blink rate, holding distance and posture. During a session three hidden loads build up: eye strain,
neck load and fatigue. They grow faster in games, late at night and when the phone is held close, and they ease
when the person looks away for a while. The signals the Guard would see (blink rate, partial blinks, eye
closure, distance, neck angle and how often the face is in view) are drawn from those loads with noise.

The effects follow published findings in direction, not in exact size:
- blinking drops at a screen to roughly a third to two thirds of the relaxed rate (Tsubota and Nakamori, 1993);
- eye closure (PERCLOS) rises with drowsiness (driver-fatigue research);
- people lean in and look down more as a session goes on.

Targets for each moment:
- eye and neck: half the rule engine's verdict on the signals (weak labels, as js/engine.js would judge them)
  and half the hidden load;
- fatigue: the hidden fatigue (on the phone, reaction tests take its place);
- minutes to break: how long until any load reaches 70 if the person carries on without a break.
"""
import numpy as np

from features import Features, signals

MIN_DISTANCE = 30.0
HOUR_WEIGHTS = np.array([4, 3, 2, 1, 1, 1, 1, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 6, 7, 8, 9, 9, 8, 6], float)
HOUR_P = HOUR_WEIGHTS / HOUR_WEIGHTS.sum()
CATEGORY_P = [0.45, 0.30, 0.15, 0.10]  # game, social, video, other
THRESHOLD = 70.0


def sigmoid(z):
    return 1 / (1 + np.exp(-z))


def minutes_to(level, rate, cap=60.0):
    """Minutes until a load following d/dt = rate * (1 - level / 110) reaches THRESHOLD, with no break."""
    level = np.minimum(level, 109.0)
    t = -110.0 / np.maximum(rate, 1e-6) * np.log((110.0 - THRESHOLD) / (110.0 - level))
    return np.where(level >= THRESHOLD, 0.0, np.minimum(t, cap))


def rule_scores(blink, partial, closure, near, neck, neck_high, b0):
    """The rule engine's verdicts (weak labels), from signals smoothed over about two minutes."""
    floor = np.maximum(8, 0.6 * b0)
    deficit = np.clip((floor - blink) / floor, 0, 1)
    eye = 100 * np.clip(0.4 * np.minimum(1, 2 * deficit) + 0.2 * np.clip((closure - 8) / 12, 0, 1)
                        + 0.25 * near / 100 + 0.15 * np.clip((partial - 2) / 5, 0, 1), 0, 1)
    neck_s = 100 * np.clip(0.6 * neck_high / 100 + 0.4 * np.clip((neck - 20) / 25, 0, 1), 0, 1)
    return eye, neck_s


def simulate(n, seed, every=30, max_minutes=120, trace=False):
    """Simulates n sessions second by second.

    Returns (X, Y, meta): model inputs and targets sampled every `every` seconds, and for each sample its
    session, minute, category and the rule engine's own eye and neck scores (for comparison).
    With trace=True it also returns the raw per-second signals of every session (for the parity test).
    """
    rng = np.random.default_rng(seed)
    b0 = rng.uniform(10, 24, n)
    keep = rng.uniform(0.35, 0.75, n)
    d0 = np.clip(rng.normal(36, 6, n), 22, 55)
    n0 = np.clip(rng.normal(18, 7, n), 0, 45)
    ke, kf, kn = rng.uniform(0.6, 1.6, n), rng.uniform(0.5, 1.5, n), rng.uniform(0.5, 1.5, n)
    cat = rng.choice(4, n, p=CATEGORY_P)
    hour = rng.choice(24, n, p=HOUR_P)
    night = (hour >= 23) | (hour < 5)
    length = rng.uniform(5, max_minutes, n) * 60
    game = (cat == 0).astype(float)
    down = np.isin(cat, [1, 2]).astype(float)

    E = rng.uniform(0, 25, n)
    F = np.clip(np.where(night, 40, 15) + rng.normal(0, 8, n), 0, 80)
    N = rng.uniform(0, 20, n)
    rE = ke * (1.1 + 0.9 * game + 0.5 * (d0 < 30))
    rF = kf * (0.4 + 0.6 * night + 0.3 * game)
    rN = kn * (0.7 + 0.5 * down)

    feats = Features(n)
    smooth = np.full((6, n), np.nan)  # two-minute averages of the raw signals, for the weak labels
    a_smooth = 1 - np.exp(-1 / 120)
    ar = np.zeros((6, n))
    rho = 0.98
    away_left = np.zeros(n)
    dt = 1 / 60
    X, Y, meta, raw = [], [], [], []
    seconds = int(length.max())
    for t in range(seconds):
        ar = rho * ar + np.sqrt(1 - rho ** 2) * rng.standard_normal((6, n))
        start = (away_left <= 0) & (rng.random(n) < 1 / (12 * 60))
        away_left = np.where(start, rng.uniform(20, 120, n), away_left - 1)
        away = away_left > 0
        E = np.where(away, np.maximum(0, E - 8 * dt), E + rE * (1 - E / 110) * dt)
        N = np.where(away, np.maximum(0, N - 6 * dt), N + rN * (1 - N / 110) * dt)
        F = np.where(away, np.maximum(0, F - 1 * dt), F + rF * (1 - F / 110) * dt)

        blink = np.clip(b0 * keep * (1 - 0.35 * E / 100) * (1 + 0.3 * (F / 100) ** 2) + 1.5 * ar[0], 0, 60)
        partial = np.clip(0.5 + 5 * E / 100 + 0.8 * ar[1], 0, 30)
        closure = np.clip(3 + 14 * (F / 100) ** 2 + 1.2 * ar[2], 0, 100)
        dist = np.clip(d0 - 7 * E / 100 - 5 * F / 100 - 3 * game + 2 * ar[3], 12, 80)
        near = 100 * sigmoid((MIN_DISTANCE - dist) / 2.5)
        neck = np.clip(n0 + 22 * N / 100 + 4 * down + 3 * ar[4], 0, 90)
        neck_high = 100 * sigmoid((neck - 30) / 4)
        face = np.clip(np.where(away, 0.05, 0.95 + 0.03 * ar[5]), 0, 1)

        seen = ~away
        nan = np.nan
        row = dict(
            blinkPerMin=np.where(seen & (t >= 15), blink, nan),
            partialPerMin=np.where(seen & (t >= 15), partial, nan),
            closurePct=np.where(seen & (t >= 5), closure, nan),
            distanceCm=np.where(seen, dist, nan),
            nearPct=np.where(seen, near, nan),
            neckDeg=np.where(seen, neck, nan),
            neckHighPct=np.where(seen, neck_high, nan),
            faceSeen=face,
        )
        sig = signals(row, b0, MIN_DISTANCE)
        feats.update(sig, 1.0)
        for i, v in enumerate([row['blinkPerMin'], row['partialPerMin'], row['closurePct'], row['nearPct'],
                               row['neckDeg'], row['neckHighPct']]):
            ok = ~np.isnan(v)
            smooth[i] = np.where(ok & np.isnan(smooth[i]), v, smooth[i])
            smooth[i] = np.where(ok, smooth[i] + a_smooth * (v - smooth[i]), smooth[i])
        if trace:
            raw.append(np.stack([row[k] for k in ['blinkPerMin', 'partialPerMin', 'closurePct', 'distanceCm',
                                                  'nearPct', 'neckDeg', 'neckHighPct', 'faceSeen']]))

        if t >= 60 and t % every == 0:
            live = t < length
            if live.any():
                minutes = t / 60.0
                x = feats.inputs(np.full(n, minutes), hour, cat)
                eye_r, neck_r = rule_scores(*(np.nan_to_num(smooth[i], nan=v) for i, v in
                                              enumerate([12, 1, 4, 10, 20, 20])), b0)
                mtb = np.minimum(np.minimum(minutes_to(E, rE), minutes_to(N, rN)), minutes_to(F, rF))
                y = np.stack([0.5 * E + 0.5 * eye_r, 0.5 * N + 0.5 * neck_r, F, mtb], 1)
                idx = np.nonzero(live)[0]
                X.append(x[idx])
                Y.append(y[idx])
                meta.append(np.stack([idx, np.full(len(idx), minutes), cat[idx], eye_r[idx], neck_r[idx]], 1))
    if not X:
        out = (np.zeros((0, 32)), np.zeros((0, 4)), np.zeros((0, 5)))
    else:
        out = (np.concatenate(X).astype(np.float64), np.concatenate(Y), np.concatenate(meta))
    if trace:
        return out + (np.stack(raw, 2), dict(b0=b0, cat=cat, hour=hour, length=length))
    return out
