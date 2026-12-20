# Field test: the Guard on real phones

Before Cooldown 1.3 goes public, we test the Guard on our own phones and our friends' phones. The app records a
**test log**, each tester sends it to the team lead, and `analyze.py` turns the logs into a report: what worked,
what the camera measured against a ruler, how much battery and CPU it used, and whether the phone stopped it.

## What the test log records

The log records numbers and events only:

- **Once a second, while one of your chosen apps is open:**
  - whether the camera was on and how many frames it read;
  - whether a face was found;
  - blinks;
  - distance;
  - neck angle;
  - StrainNet's scores;
  - battery level, current and temperature;
  - the phone's heat level;
  - CPU time.
- **Events:**
  - the Guard starting and stopping;
  - sessions;
  - nudges and what you did with them;
  - limit cards;
  - breaks;
  - check-ins;
  - crashes;
  - why Android ended the app (Android 11 and later).
- **Once:** the phone model, Android version and screen.

It does **not** record:

- camera images or sound;
- messages;
- any other app's name. Only the apps you chose to watch are named, and other apps count only as "other".

The log stays on the phone until you tap **Send the log**. You can delete it at any time. Tell each friend this
before they test, and only use logs from people who agreed.

## For each tester (about 15 minutes, plus normal use)

**Setup**

1. Install the APK. Open **Cooldown** and finish the first setup, including the 15-second camera calibration. If you skipped calibration, do it now: **Me → Calibrate again**.
2. Open the **Guard** tab and allow each item on its setup list.
3. On vivo and iQOO phones, also open **App info → Battery** and allow background activity, then lock Cooldown in recent apps.
4. Under **Apps to watch**, add one game you play and one social or video app.
5. Turn on **Test log** (near the bottom of the Guard tab), then tap **Start the Guard**.
6. After installing a newer build, or restarting the phone, open Cooldown once. Android lets the Guard turn its camera back on only from the app.

**Game performance test (13 minutes, a watched game)**

Tap **Run the game test** in the Guard tab, open the game and play until the phone buzzes 3 times. The Guard is off, then on, then off again; the report's **Game performance test** section compares them. For battery figures run it unplugged; for frame rate run it with the cable in and `ml/perf/fps.py` recording, then pass its `summary.json` to the analyser with `--fps`. See [ml/perf/README.md](../perf/README.md).

**Accuracy check (2 minutes, needs a 30 cm ruler or a sheet of A4 paper)**

With the test log on, tap **Run the accuracy check** in the Guard tab and follow the screens. It works with the Guard on or off; if it is off, the Guard turns on just for the check and off again after it. Rest the 0 end of the ruler on your cheekbone, just under one eye, with the screen at the mark. Do it in normal room light, sitting up. The result goes into the log as `accuracy_check`, and the report adds an **Accuracy checks** table, plus a summary across every tester at the end. Run it first: it is the quickest way to get real accuracy numbers.

**Scripted checks (10 minutes, needs a ruler or measuring tape)**

Open the social or video app, sit in normal room light, and hold the phone upright (portrait).

For each step below:
1. Pull down the notifications and tap **Mark 1** (then Mark 2, and so on) on the Cooldown Guard notification.
2. Close the notifications.
3. Do the task for **30 seconds**.

| Mark | Task for 30 s |
|---|---|
| 1 | Phone **30 cm** from your eyes (measure it), sitting upright, looking at the screen |
| 2 | Phone at **50 cm** |
| 3 | Phone at **20 cm** |
| 4 | Phone in your **lap**, head bent down to look at it |
| 5 | Phone raised to **eye level**, head straight |
| 6 | At a normal distance, **blink slowly 10 times**, about one every 3 seconds |
| 7 | Phone still in front of you, but **look at a far wall** |
| 8 | **Turn the room light off**, or dim it, and keep looking at the screen |

**Normal use (the most important part)**

- **Use your apps normally.** Play the game and scroll the social app as you usually would, for at least 20 to 30 minutes at a time. Do this on 2 days if you can.
- **React honestly.** When a nudge or card appears, do what you would really do.
- **Answer the check-in.** When "How do your eyes feel?" appears after a long session, answer it.
- **Test the battery.** Keep the phone unplugged for at least one session.
- **Test the limit card.** Set one app's limit just above today's minutes, so the limit card appears.
- **Check the frame rate (optional).** If your phone shows a game FPS counter (vivo and iQOO Game Mode can), note the FPS with the Guard on and off.

**Send it**

Guard tab → **Test log** → **Send the log**. It saves `cooldown-testlog-<phone>-<time>.jsonl.gz` in Download/Cooldown and opens the share sheet. Send it to the team lead by WhatsApp, Drive or email.

Also tell the team lead:
- your phone model;
- anything odd: the chip didn't show, the Guard stopped, the phone got hot, a reading looked wrong.

## For the team lead

1. Put every file you receive in one folder, for example `~/cooldown-work/fieldlogs/`.
2. Run:

```bash
python3 ml/fieldlog/analyze.py ~/cooldown-work/fieldlogs --out ~/cooldown-work/fieldlogs/report.md
```

A tester's log keeps growing across app updates. To report only on the newest build, add `--since '2026-12-17 14:44'`, using the phone's own clock time of the install.

The report has one section per phone:
- the phone and build;
- what happened to the Guard (starts, stops, kills, crashes);
- each session: camera on time, frames a second, face found, model time, light, blinks, distance, neck, StrainNet, CPU, battery and temperature;
- the eight scripted checks, with a verdict against the ruler;
- nudges, limits, breaks and check-ins;
- memory and loop health;
- a list of **flags** to look at first.

### Your own phone over USB (optional)

`scripts/phone-log.sh` saves Android's own log while you test. It catches native crashes and the system's reasons for killing apps, which the test log cannot always see. You need `adb` and USB debugging on.

```bash
sh scripts/phone-log.sh ~/cooldown-work/fieldlogs/usb-myphone
```

Stop it with Ctrl+C when you are done. The folder then holds the Android log and the memory, battery, heat and exit-reason dumps. The log includes other apps' system lines, so keep it on your own computer.

## Log format (version 1)

One JSON object per line. Each line has:
- `t`: Unix time in milliseconds;
- `ev`: the event type.

The main types:

| `ev` | Fields |
|---|---|
| `device` | maker, model, sdk, release, soc, app, debug, ramMb, hz, hzMax, screen, batteryOptimised, powerSave, tzMin |
| `service_start`, `settings` | mode, chip, warm, closeWarn, apps (pkg, label, cat, limit), rotOffset, profile, permissions, modelLabels, policyShown, policyTaken |
| `session_start`, `session_end` | sid (session start time), pkg, label, cat, limit; on end: why, min, peaks, nudges, breaks |
| `s` (once a second) | see the next table |
| `camera` | id, w, h, sensorDeg, focalPx, focalUsed, fpsRange, facePriority, deviceDeg, base |
| `face_model` | ok, ms, delegate (gpu or cpu), gpuError, fallback, error |
| `rotation_found` | offset, rotation, deviceDeg |
| `governor` | mode (balanced, accurate, saver, off_hot), thermal, lowBattery |
| `nudge`, `nudge_result` | action, ctx, strain, eye, neck, fatigue, minPred, minOn, why; taken, how, afterSec |
| `limit_card`, `limit_choice` | minToday, limit; choice (close, break, snooze) |
| `too_close` | dist, nearPct, faceSec |
| `break_start`, `break_end` | from (limit, nudge, demo); done, left, why (skip, session_end), waitSec, outSec (seconds counted outside the app or with the screen off) |
| `check_start`, `check_step`, `check_retry`, `check_skip`, `check_end` | the accuracy check's steps: lens focal, old scale; each step's medians; a step asked again because the face was not seen; why it stopped (cancel, screen_off) |
| `accuracy_check` | far, near (cm read at 30 and 20 cm, lens only), ratio and distOk (do the two holds agree: 30 cm should read 1.5 times 20 cm), scale (set only if they agree), farErrRaw, nearErrRaw, nearErr (20 cm error after correction), webFarErr (the in-app calibration's error at 30 cm), cues, hits, partialHits, extraBlinks, delays (ms from each buzz to a full blink, -1 none), peaks (highest eye closure after each buzz), blinkHi, blinkOpen, neckUp, neckDown (face pitch + phone lean, degrees), neckDrop, neckOk, pitchUp/tiltUp/pitchDown/tiltDown, calPitch0/calTilt0 (the in-app calibration's zero), retries, lensFocal |
| `perf_tap`, `perf_start`, `perf_phase`, `perf_end`, `perf_refused` | the game performance test: button taps; start (mode, plugged, battery level and capacity); each phase (warmup, off1, on, off2, done); stopped early and why |
| `perf_sample` | every 2 s during the game test: phase, ok (counted), game (a watched game on screen), cur (battery current, raw), mv, plug, cpu (Cooldown's CPU, % of one core), bt (battery °C), th (heat status), hr (thermal headroom), cam, fr (camera frames) |
| `perf_result` | the test's result: on and off (samples, mA, its standard error, mW, CPU, temperature, heat), extraMa ± extraMaSe, extraPct, extraPerHourPct, batteryOk, plugged |
| `checkin_sent`, `label`, `label_skipped` | min; kind, value, target, predicted, ageMin, personalLabels |
| `mark` | n, pkg |
| `health` (once a minute) | pssKb, javaKb, nativeKb, ticks, tickLagMaxMs, fgNull, fgOther, fgWatched, screen, camOpen, thermal, battery |
| `exit` | at, reason, desc, importance, pssKb, process |
| `crash`, `error` | thread or where, error, stack |
| other events | log_on, log_off, log_sent, guard_start, guard_stop, stop, destroy, pause, resume, task_removed, trim_memory, low_memory, camera_lost, warm, demo_* |

Fields of `s`:

| Field | Meaning |
|---|---|
| sid, mo, md | session, minutes on, minutes today |
| cam, want, gm | camera streaming, governor wanted it, governor mode |
| fr, ff, nb, np, inf, cv | frames, frames with a face, blinks, partial blinks, average model time in ms, average time to turn a camera frame into RGB in ms |
| rot, rof, lu | frame rotation, rotation offset, light (0 to 255) |
| bmn, bmx, bo, bh | this second's lowest and highest blink score, the open-eye level the blink thresholds follow, and the score a blink must reach |
| bl, pa, cl, di, nr, ne, nh, fs, fsec | the signal engine's row |
| pi, ya, ga, ti | head pitch, yaw, gaze-away score, phone tilt (0 upright, 90 flat and facing up; a screen facing down counts as 0) |
| pe, pn, pf, pm | StrainNet: eye, neck, tiredness, minutes to a break |
| th, ba, chg, bt, cur, cpu | heat level, battery %, charging, battery °C, raw battery current (µA or mA, depending on the phone), process CPU ms in this second |
| ui, brk, pend, away | card on screen, break seconds left, nudge waiting, eyes away |
