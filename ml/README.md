# Cooldown's own models

The Guard uses one proven face model (Google's MediaPipe Face Landmarker, unchanged) to turn camera frames into
face points. Everything after that is Cooldown's own: the signal engine, **StrainNet** and the **nudge policy**.
All three run on the phone in plain Java, with no ML library and no network.

| Part | What it does | Where |
| --- | --- | --- |
| Signal engine | Face readings (about 10 a second) to one row a second: blinks and partial blinks a minute, eye closure, distance, share of time too close, neck angle, share of time with a high neck angle, how often the face is in view. Same rules as the in-app game (`js/engine.js`). | `android/.../guard/SignalEngine.java` |
| StrainNet v0 | Predicts eye strain, neck load and tiredness (0 to 100) and the minutes until a break is due (0 to 60), once a second. | `android/.../guard/StrainNet.java`, trained by `strainnet/train.py` |
| Nudge policy | Picks how to ask for a break (vibrate, chip, card, chip + vibrate) and learns which one this person acts on. | `android/.../guard/NudgePolicy.java`, simulated by `nudge/simulate.py` |

## StrainNet v0: model card

**Inputs (32).** Eight signals, each scaled to the person (blinks against their own relaxed rate, distance
against their own limit), kept as three moving averages: 30 seconds, 2 minutes and 10 minutes (24 inputs). Plus
the session's minutes (two ways), the hour of day (sine and cosine) and the kind of app (game, social, video,
other). Code: `strainnet/features.py`, mirrored exactly in `StrainNet.java`.

**Network.** 32 → 64 → 32 → 4, tanh hidden layers, sigmoid outputs. **4,324 weights**, about 4,200
multiply-adds a second: nothing next to the face model.

**Training data: simulated, and that is a limit.** Real labelled sessions do not exist yet, so v0 learns from
2,300 simulated people (`strainnet/sim.py`). Each has their own relaxed blink rate, holding distance and posture;
eye strain, neck load and tiredness build up during a session (faster in games, late at night, and when the
phone is close) and ease during breaks. The signals the Guard would see are drawn from those loads with noise.
The direction of each effect follows published findings (blinking drops at a screen, Tsubota and Nakamori 1993;
eye closure rises with drowsiness, the PERCLOS research); the sizes are our assumptions.

**Targets.** Eye and neck: half the rule engine's verdict (weak labels, as `js/engine.js` would judge the
signals) and half the hidden load. Tiredness: the hidden load. Minutes to a break: how long until any load
reaches 70 if the person carries on.

**Results on 400 held-out simulated people** (`strainnet/results.json`), mean absolute error, lower is better:

| Output | StrainNet v0 | Baseline | Baseline used |
| --- | --- | --- | --- |
| Eye strain (0-100) | 2.8 | 7.5 | the rule engine alone |
| Neck load (0-100) | 3.7 | 9.6 | the rule engine alone |
| Tiredness (0-100) | 3.9 | 13.4 | one average guess for everyone |
| Minutes to a break | 8.0 | 29.6 | a fixed 20-minute reminder |

"A break is due within 5 minutes": precision 0.91, recall 0.73.

These are scores on simulated people. They show the model learns what it was meant to learn; they do not show
it is right about real people. That comes from the next part.

**Learning each person on the phone.** After a session of 10 minutes or more the Guard asks one question
("How do your eyes feel?": Fine, A bit tired, Sore or dry). A reaction test taken soon after a session also
counts: slower than the player's best reads as tired. Each answer nudges a personal correction to StrainNet's
last layer (`StrainNet.learn`, ten small gradient steps with a pull back towards the shared model). The shared
weights never change, and nothing leaves the phone.

**Checks.** `tests/GuardTest.java` runs one simulated session through the Java model and compares it with the
Python model at every minute (largest gap about 0.00002 on a 0 to 100 scale), and checks that a check-in moves
only the output it is about.

**Retrain:** `cd ml/strainnet && python3 train.py` (numpy only, no GPU). It rewrites
`android/app/src/main/assets/guard/strainnet_v0.txt`, `results.json` and the parity file.

## Nudge policy: model card

A contextual bandit with Thompson sampling. The context is the kind of app (game or not), the strain level
(low, medium, high), late night or not, and past the time limit or not: 24 contexts. For each context and each of
the four ways of nudging it keeps a Beta belief about "this person takes a break after this nudge". It draws one
guess from each belief and uses the best; a break the camera confirms (eyes off the screen for 20 seconds,
leaving the app, or finishing the break card) strengthens that choice, and an ignored nudge weakens it. Old
evidence fades after 40 nudges per choice, so it follows habits as they change. In games, the full card is
allowed only past the time limit or at high strain.

**Simulation** (`nudge/simulate.py`, 2,000 simulated people with hidden preferences, 60 nudges each):

| Strategy | Breaks taken, nudges 21 to 60 |
| --- | --- |
| Fixed break card every time (a timer app) | 29% |
| Random kind of nudge | 37% |
| Best single kind of nudge for everyone, chosen in hindsight | 40% |
| **Nudge policy** | **44%** |

So: 53% more breaks than a fixed reminder, and 10% more than the best one-size-fits-all choice, which no app
could know in advance. On real phones the same number comes from breaks the camera confirms.

## The Guard's tests

```sh
sh ml/tests/run.sh   # signal engine, StrainNet against Python, nudge policy (needs a JDK 17+)
python3 ml/fieldlog/analyze.py ml/fieldlog/sample-emulator.jsonl.gz   # the field-log report, on an emulator sample
```
