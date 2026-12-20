"""How fast the nudge policy learns, against a fixed reminder, on simulated people.

Each simulated person reacts differently to each way of nudging (vibrate, chip, card, chip + vibrate), and
differently in games than in other apps: some ignore a buzz, some hate a card mid-match. Their chance of taking
a break after each kind of nudge is hidden from the policy. We compare, over each person's first 60 nudges:
  - a fixed reminder: always the same card, like a timer app;
  - a random choice each time;
  - the nudge policy (Thompson sampling, the same rules as NudgePolicy.java).
Run: python3 simulate.py   Writes results.json. Needs only numpy.
"""
import json
import os

import numpy as np

ACTIONS = ['vibrate', 'chip', 'card', 'chip+vibrate']
VIBRATE, CHIP, CARD, CHIP_VIBRATE = range(4)
NUDGES = 60
PEOPLE = 2000
MAX_EVIDENCE = 40


def context(game, strain, night, over):
    band = 0 if strain < 40 else 1 if strain < 70 else 2
    return ((1 if game else 0) * 3 + band) * 4 + (2 if night else 0) + (1 if over else 0)


def allowed(ctx, a):
    if a == CARD and ctx >= 12:
        return (ctx & 1) == 1 or (ctx // 4) % 3 == 2
    return True


class Policy:
    """A copy of NudgePolicy.java: Beta beliefs per context and action, Thompson sampling, fading evidence."""

    def __init__(self, rng):
        self.rng = rng
        self.a = np.full((24, 4), 2.0)
        self.b = np.full((24, 4), 2.0)
        for c in range(24):
            if c >= 12:
                self.a[c, CARD], self.b[c, CARD] = 1, 3
            else:
                self.a[c, VIBRATE], self.b[c, VIBRATE] = 1, 2

    def choose(self, ctx):
        draws = [self.rng.beta(self.a[ctx, k], self.b[ctx, k]) if allowed(ctx, k) else -1 for k in range(4)]
        return int(np.argmax(draws))

    def reward(self, ctx, k, taken):
        if taken:
            self.a[ctx, k] += 1
        else:
            self.b[ctx, k] += 1
        n = self.a[ctx, k] + self.b[ctx, k]
        if n > MAX_EVIDENCE:
            f = MAX_EVIDENCE / n
            self.a[ctx, k] = max(1, self.a[ctx, k] * f)
            self.b[ctx, k] = max(1, self.b[ctx, k] * f)


def person(rng):
    """Hidden chance of a break after each nudge, in games and in other apps."""
    base = rng.uniform(0.15, 0.45, 4)
    fav = rng.integers(0, 4)
    base[fav] += rng.uniform(0.25, 0.45)  # everyone has a kind of nudge that works for them
    game = base.copy()
    game[CARD] *= rng.uniform(0.3, 0.8)  # a card mid-match is less welcome
    game[VIBRATE] += rng.uniform(-0.1, 0.15)
    return np.clip(base, 0.02, 0.95), np.clip(game, 0.02, 0.95)


def run(strategy, seed):
    rng = np.random.default_rng(seed)
    curve = np.zeros(NUDGES)
    for _ in range(PEOPLE):
        other, game = person(rng)
        pol = Policy(rng)
        for i in range(NUDGES):
            is_game = rng.random() < 0.55
            strain = rng.uniform(70, 95)  # nudges come when StrainNet says a break is due
            ctx = context(is_game, strain, rng.random() < 0.2, rng.random() < 0.3)
            if strategy == 'fixed':
                k = CARD
            elif strategy.startswith('always_'):
                k = ACTIONS.index(strategy[7:])
            elif strategy == 'random':
                k = rng.choice([a for a in range(4) if allowed(ctx, a)])
            else:
                k = pol.choose(ctx)
            p = (game if is_game else other)[k]
            taken = rng.random() < p
            if strategy == 'policy':
                pol.reward(ctx, k, taken)
            curve[i] += taken
    return curve / PEOPLE


def main():
    out = {}
    for name in ['fixed', 'random', 'policy']:
        c = run(name, seed=4)
        out[name] = {'first_10': round(float(c[:10].mean()), 3), 'nudges_21_to_60': round(float(c[20:].mean()), 3),
                     'curve': [round(float(x), 3) for x in c]}
        print(f'{name:7s} breaks taken: first 10 nudges {c[:10].mean():.0%}, nudges 21-60 {c[20:].mean():.0%}')
    # The fairest fixed rule: whichever single kind of nudge works best across everyone.
    best = max((run('always_' + a, seed=4)[20:].mean(), a) for a in ACTIONS)
    out['best_single_nudge'] = {'action': best[1], 'nudges_21_to_60': round(float(best[0]), 3)}
    print(f'best single nudge for everyone ({best[1]}): {best[0]:.0%}')
    lift = out['policy']['nudges_21_to_60'] / out['fixed']['nudges_21_to_60'] - 1
    out['lift_vs_fixed_after_20'] = round(lift, 3)
    out['lift_vs_best_single_after_20'] = round(out['policy']['nudges_21_to_60'] / best[0] - 1, 3)
    print(f"Against the best single nudge: {out['lift_vs_best_single_after_20']:+.0%}.")
    out['note'] = ('Simulated people with hidden preferences; the policy is a copy of NudgePolicy.java. '
                   'Real-phone numbers come from breaks the camera confirms.')
    print(f'After 20 nudges the policy gets {lift:+.0%} more breaks than a fixed reminder.')
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results.json'), 'w') as f:
        json.dump(out, f, indent=1)


if __name__ == '__main__':
    main()
