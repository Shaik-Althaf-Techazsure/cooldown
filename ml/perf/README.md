# Game performance test

What does the Guard cost a game? This measures it on a real phone while someone plays: frame rate, battery, CPU and heat, with
the Guard off, then on, then off again.

## The design

- **13 minutes:** 1 minute of warm-up (loading, menus; not counted), then the Guard off for 3 minutes, on for 6, off for 3.
- **Off, on, off.** A phone warms up through a game, and a warm phone draws more current and can slow down. With an off phase
  on each side of the on phase, a steady drift lands equally on both sides, so it counts neither for nor against the Guard.
- **The first 10 seconds of each phase are left out**, while the camera and face model start or stop.
- **Only time with the game on screen counts.**
- **No nudges or breaks during the test**, so the game is not interrupted. The live chip stays, as in normal use.
- **"Guard off"** means the camera, face model and live chip are off. Cooldown still checks the app in front once a second, as
  it always does.

## What measures what

| Measure | Where from | Needs |
|---|---|---|
| Battery current and power, % of the battery per hour | the app, every 2 s (Android's battery current, voltage and capacity) | **the phone unplugged** |
| Cooldown's CPU, battery temperature, Android's heat status | the app, every 2 s | nothing |
| The game's frame rate, 1% low, slow frames | `fps.py` on a computer: the time each frame reached the screen, from Android's compositor | USB cable |
| The game's CPU, total CPU, GPU clock, skin temperature | `fps.py` on a computer | USB cable |

An app cannot read another app's frame rate, so frame rate needs a computer. With the cable in, though, the charger feeds the
phone and the battery current means nothing. So there are two runs:

1. **With the cable (frame rate, CPU, heat).** Turn the test log on. On the computer, start the recorder:

   ```bash
   python3 ml/perf/fps.py --out ~/cooldown-work/perf/run1-cable
   ```

   Then tap **Run the game test** in Cooldown's Guard tab, open the game and play. The recorder follows the phases from the
   app and stops when the phone buzzes 3 times. It writes `fps.md`, `summary.json`, `frames.csv`, `samples.csv` and
   `fps.png`.

2. **Unplugged (battery).** Unplug the phone and tap **Run the game test** again. Play until it buzzes 3 times. The result
   shows on the Guard tab.

Then plug in, send the log (Guard tab, **Send the log**), and analyse both runs together:

```bash
python3 ml/fieldlog/analyze.py LOG.jsonl.gz --fps ~/cooldown-work/perf/run1-cable/summary.json --out report.md
```

## Getting numbers worth quoting

- **Play a demanding 3D game**, the kind the Guard is for: a battle royale or a racing game, in an actual match. A menu or a
  card game hardly loads the phone and proves little.
- **Play the same way throughout.** Big changes in the scene swing the frame rate and battery more than the Guard does.
- **Use the Guard's normal mode** (balanced), as people will. Note the mode: the report shows it.
- **Run it at least twice**, and on more than one phone if you can, an iQOO or vivo above all. Quote each run with its phone,
  game and mode.
- **Check that it worked:** the report's phase table shows how much of each phase the game was on screen and when the camera
  was on. With the Guard on in balanced mode, the camera should be on about two-thirds of the time.

## Limits

- Battery current is the whole phone's. The Guard's share is the difference between on and off, and the game's own draw
  swings with what is on screen. The report gives a standard error from 30-second blocks; a difference smaller than twice
  that is noise.
- Cooldown's CPU figure is its own process. The camera driver and the GPU work for the face model run elsewhere: they show in
  the battery current, the GPU clock and the frame rate, not in Cooldown's CPU.
- The recorder reads the frames Android keeps per layer, its last 127. It polls about 3 times a second and counts any poll
  that found the whole buffer new, where frames might have been missed. The report says how many.
