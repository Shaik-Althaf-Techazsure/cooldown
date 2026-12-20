"""StrainNet's inputs, computed exactly as StrainNet.java computes them on the phone.

Eight signals, each scaled to the person, are kept as three moving averages (30 s, 2 min and 10 min).
With the session's minutes, the hour of day and the app's category that makes 32 inputs.
"""
import numpy as np

TAUS = (30.0, 120.0, 600.0)
CATEGORIES = 4
# Used for a signal that has had no reading yet in this session.
INIT = np.array([0.6, 0.1, 0.05, 1.2, 0.1, 0.2, 0.2, 0.9])
N_INPUTS = 8 * len(TAUS) + 4 + CATEGORIES


def signals(row, blink_base, min_distance):
    """The eight signals from one row (arrays across sessions); NaN where there is no reading."""
    base = np.where(blink_base > 1, blink_base, 15.0)
    md = min_distance if min_distance > 1 else 30.0
    return np.stack([
        np.clip(row['blinkPerMin'] / base, 0, 3),
        np.clip(row['partialPerMin'] / 10, 0, 3),
        np.clip(row['closurePct'] / 100, 0, 1),
        np.clip(row['distanceCm'] / md, 0, 3),
        np.clip(row['nearPct'] / 100, 0, 1),
        np.clip(row['neckDeg'] / 90, 0, 1),
        np.clip(row['neckHighPct'] / 100, 0, 1),
        np.clip(row['faceSeen'], 0, 1),
    ])


class Features:
    def __init__(self, n):
        self.ema = np.zeros((8, len(TAUS), n))
        self.seen = np.zeros((8, n), bool)

    def update(self, sig, dt):
        for i in range(8):
            v = sig[i]
            ok = ~np.isnan(v)
            first = ok & ~self.seen[i]
            later = ok & self.seen[i]
            for j, tau in enumerate(TAUS):
                a = 1 - np.exp(-dt / tau)
                e = self.ema[i, j]
                self.ema[i, j] = np.where(first, v, np.where(later, e + a * (np.nan_to_num(v) - e), e))
            self.seen[i] |= ok

    def inputs(self, minutes, hour, cat):
        n = self.ema.shape[2]
        cols = []
        for i in range(8):
            for j in range(len(TAUS)):
                cols.append(np.where(self.seen[i], self.ema[i, j], INIT[i]))
        m = np.maximum(0, minutes)
        cols.append(np.clip(m / 60, 0, 3))
        cols.append(np.log1p(m) / np.log(181))
        cols.append(np.sin(2 * np.pi * hour / 24))
        cols.append(np.cos(2 * np.pi * hour / 24))
        for c in range(CATEGORIES):
            cols.append((cat == c).astype(float))
        x = np.stack(cols, 1)
        assert x.shape == (n, N_INPUTS)
        return x
