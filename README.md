<p align="center"><img src="docs/screenshots/hero.jpg" alt="Five Cooldown screens: Home with the Player Battery, the Color Clash game, the Body Report radar, the Head Pilot game and the coach report in Hinglish"></p>

# Cooldown

**An on-device AI player-health coach for mobile gamers, built to live inside iQOO Game Mode.**
iQOO Builders Cup 2026 · Healthtech track

[![tests](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/test.yml/badge.svg)](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/test.yml)
[![docker](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/docker.yml/badge.svg)](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/docker.yml)

- **Live app:** https://shaik-althaf-techazsure.github.io/cooldown/ (open it in Chrome on an Android phone and allow the camera)
- **Android app with the Guard:** download the APK from the [latest release](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/latest) (version 1.4.0: 53 MB, Android 9+, works offline)
- **On a computer:** `docker run -d --name cooldown -p 8080:8080 ghcr.io/shaik-althaf-techazsure/cooldown`, then open http://localhost:8080 in Chrome
- **Demo video (2:01):** [watch it in the browser](https://shaik-althaf-techazsure.github.io/cooldown/docs/media/cooldown-demo.mp4), or get the file from [docs/media](docs/media/) with its captions

iQOO already cools the phone. Cooldown cools the player.

---

## Demo video

[![Watch the 2:01 demo: a real player, a real phone, the Guard, the 3D twin, the posture coach and the report](docs/media/video-poster.jpg)](https://shaik-althaf-techazsure.github.io/cooldown/docs/media/cooldown-demo.mp4)

Every app screen in the video is a real recording: a real person, on a real Android phone, with the real camera. Some parts are sped up, and the video playing under the Guard is blurred because it belongs to other people.

Not in the video: the doctor's dashboard and the weekly check-up, and the pulse reading, which gave no clear number in our recordings.

## The problem

India has about 555 million gamers (Lumikai, 2026), mostly young people playing on phones for hours, often late at night. Long sessions bring:

- **eye strain**, because people blink less while they stare at a screen;
- **text neck**, from looking down for hours;
- **the screen held too close** to the face;
- **fading focus** and slower reactions.

Phones only offer screen-time limits. Those count minutes, nag, and cut players off mid-match. Young players ignore them, and they never see how the player is actually doing.

## What Cooldown does

1. **Watches while you play.** The front camera tracks five signals during a match: how often you blink, how long your eyes stay closed, how close the phone is, how far your neck bends, and whether your reactions are slowing.
2. **Breaks between matches, never during them.** When your signals drop, Cooldown offers a short break after the match: look far away, reset your neck, blink slowly. The camera confirms each step.
3. **Explains the session.** A coach report in English, हिन्दी or Hinglish says what happened and when to take the next break. It can read the report aloud.
4. **A battery for the player.** The **Player Battery** sits next to the phone's own battery ("Phone 100% · You 73%"). It drains while you play, drains faster under strain, and recharges with camera-confirmed breaks. XP, levels, 19 badges and a daily streak reward healthy habits, not hours played.
5. **Body Check.** Eight short games test your eyes, ears, hands, brain, neck and lungs, using the screen, speakers, touch screen, motion sensor, camera and microphone. A 5-minute run ends in a **Body Report**: a radar chart, a 0–100 score per part, what each score means, one tip each, and the change since last time.

There is also a morning reaction test (based on the PVT-B used in sleep research) that sets the day's starting battery, and a family mode with stricter limits behind a PIN.

### The Guard: every app you choose (Android, new in 1.3)

Pick the apps and games to watch (BGMI, Instagram, YouTube…) and give each a daily limit. While one of them is
open, the Guard works in the background with the front camera:

- It counts blinks, partial blinks and eye closure, and measures how close the phone is and how far your neck bends.
- A small see-through chip at the top shows "12/30 min · 14 blinks/min · 34 cm". Touches pass straight through it.
- **StrainNet**, our own model, predicts eye strain, neck load and tiredness, and how many minutes are left before you need a break.
- It nudges you when a break is due, in the way that works for you: a buzz, the chip, or a card. The **nudge policy**, our second model, learns which one you act on.
- At the limit it offers three choices: close the app, a 20-second break (the camera checks that you look away; leaving the app or turning the screen off counts too, and the phone buzzes when it is done), or 5 more minutes.
- Late at night it can warm the screen.
- A daily report per app shows:
  - minutes against the limit;
  - blinks, distance and neck angle;
  - the weight on your neck in kg;
  - breaks taken;
  - what to change, from your own numbers, each tip with the study behind it.
- An **accuracy check** of two minutes measures how far off the Guard is for your face and your phone. You need a ruler or a sheet of A4 paper. The camera reads your distance at 30 cm and 20 cm, catches 10 blinks on 10 buzzes, and compares eye level with looking down. It corrects distance for your face only when the two holds agree (30 cm must read 1.5 times 20 cm, whatever the lens), and takes your level head as the neck's zero.
- A **game performance test** of 13 minutes measures what the Guard costs a game on your phone: the Guard off, on, then off again while you play. The app measures battery, heat and its own CPU. A computer over USB measures the game's frame rate ([ml/perf](ml/perf/README.md)).

The camera runs only while a watched app is on screen. It rests in cycles to save battery and backs off when the phone is hot.
Nothing leaves the phone.

### Health check-up and Cooldown Care for doctors (new in 1.4)

**On the phone: a weekly check-up.** **Reports → Health check-up** builds a check-up from the last 7 days. It uses
the Guard's numbers, or your matches if the Guard is off:

- hours a day on screen;
- blinks a minute against your resting rate, and how many blinks close fully;
- how much of the time the phone is too close;
- neck angle and the load it puts on your neck;
- late-night minutes.

You add how your eyes and neck have felt, and any symptoms. Cooldown then scores **eyes**, **neck** and **sleep**
from 0 to 100. Every finding states what was measured, the threshold, a next step and the study behind it. Rare
symptoms that screens do not cause, such as double vision, raise an urgent "see an eye doctor" alert.

**Your account, if you want one.** The first time the app opens, it shows how to use each part and then offers to
connect an account. You create the account on the Cooldown Care website, get a one-time code there, and type it in the
app. The password is never typed in the app. From then on each new check-up is saved to your account by itself, and one
made offline is saved the next time the app opens. You can see your check-ups on the website too. Only numbers and
answers are saved, never images. You can skip the account and use everything else without it.

**Sharing with a doctor, only if you choose.** Your account has an 8-character share code. A doctor, optometrist or
physiotherapist sees nothing until you give it to them. From the app or the website you can stop sharing with any
doctor, get a new share code, disconnect the phone, or delete the account with everything in it.

**For the doctor: Cooldown Care** ([server/](server/README.md)) is a FastAPI and Postgres server with a dashboard
that works like a small CRM:

- the patient list with eye, neck and sleep risk, a status pipeline (new → reviewing → follow-up → stable → closed),
  priority, tags and follow-up dates;
- an alerts inbox;
- each patient's trends, findings with sources, symptoms, report history and notes;
- a printable clinical summary;
- an optional AI-written summary of a report, for demo patients only and off until a key is set. It rewords the report and never sets a score ([details](server/README.md#ai-summary-optional-demo-patients-only));
- panel analytics.

The server and the phone run the same screening rules and the same survey model. A test checks they agree to the digit on 137 cases.

**Screening, not diagnosis.** Cooldown is a wellness and screening aid, not a medical device. Findings are for a
clinician's review.

### Posture coach: check, plan, guided exercise (new in 1.4)

Body → **Posture coach**:

- **A one-minute posture check.** Prop up the phone, step back and stand facing it, then sideways. MediaPipe's Pose
  Landmarker runs on the phone, and `js/fit/posture.js` turns its points into angles: head forward, upper-body lean,
  hips over feet, shoulder level, head tilt and sideways lean. It corrects for a phone that isn't upright.
- **A week of exercise and food ideas, from an AI model you choose.** It knows your angles and the answers you picked
  (goal, time, diet, foods to avoid, sore spots). It runs through your Cooldown Care server, which holds the key, or with
  your own API key. 15 models are in the list, and any other can be typed in.
- **The app checks every line of an AI plan.** It keeps only exercises it can show, limits the amounts, and drops food
  that doesn't fit your diet, and anything about fasting, calories, supplements or medicine. Without an AI, or offline,
  the phone makes a plan from fixed rules. Under-18s always get that one.
- **A coach that watches you move.** The camera follows all 16 exercises. When your form slips it says what to fix, such
  as "Push your knees out, over your toes", and draws that part of you in red until it is right. A repetition with a
  mistake in it is not counted. Holds and stretches count time only while you are in the right position. At the end it
  tells you what to work on. `js/fit/form.js` has the rules: plain angles and distances from the body model's points,
  compared with how you stood before you started. They are our own limits, not a trained form model, and one camera can't
  see everything, such as how round your back is.
- **Change from day to day.** Each check is compared with the last day's. Changes under 3° count as the same.

### AI Lab: a live 3D twin and a pulse reading (new in 1.4)

Body → **AI Lab**. Both screens always use the real camera, even with simulated signals turned on in Settings.

- **3D Twin.** MediaPipe's Pose Landmarker also gives each body point in metres, in 3D. `js/lab/body3d.js` turns them
  upright with the phone's motion sensor, steadies them, and works out the turning force that the weight above puts on
  the neck, lower back and knees, from published body-segment weights. `js/lab/hologram.js` draws about 6,500 points of
  light in plain WebGL, coloured by that force. 100% is a reference pose: head held level, upper body bent level, or a
  squat with level thighs. You can turn the hologram, and replay the last 7 seconds from every side.
  *Limits:* it is an estimate from one camera, without speed, carried weight or muscle strength. One camera guesses
  depth, so you stand tall for a second first and that lean is taken out.
- **Pulse by camera.** The Face Landmarker finds the forehead and both cheeks in every frame, and `js/lab/pulse.js` reads
  the pulse from their colour with the POS method (Wang et al., IEEE TBME 2017). The model finds the skin; the pulse
  itself comes from signal processing, not from a trained model. In a dim room the screen turns white to light the face.
  **If no clear rhythm stands out, it gives no number.** On 120 made-up recordings with no pulse, with jumps and
  changing light, one gave a number in 75 seconds of trying. All 96 with a normal pulse were read to within 5 beats.
  *Limits:* those are synthetic signals. It has not been compared with a medical device on real people.
- **Reminders (Android app).** A daily posture check, the day's session, and posture breaks. A reminder for something you
  have already done today stays quiet.

It gives general wellbeing advice, not medical care. The limits for "a little off" and "work on this" are our own.

## How the AI is built in

Everything runs on the phone. No camera frame is saved or sent anywhere.

| Stage | What it is | What it does |
|---|---|---|
| Face landmark model | MediaPipe Face Landmarker: 478 face points including both irises, plus blink scores | Runs about 15 times a second on the front camera. Gives blinks, eye closure, distance (from iris size) and head angle |
| Personal baseline | A 15-second calibration | Learns your relaxed blink rate and upright pose, so every flag is measured against you, not an average |
| Fatigue engine | Rules over the signals and your reaction times | Spots strain within a match, scores it, and decides when to offer a break |
| Governor | A frame-rate watchdog | If the game's frame rate drops, it lowers the camera check rate so play stays smooth |
| Coach | A built-in writer for three languages, plus an optional on-device language model ([WebLLM](https://github.com/mlc-ai/web-llm) on WebGPU) | Turns the numbers into a short report. The built-in writer works offline; the optional model rewrites it more naturally, on the phone |

**The Guard's own models.** The Guard uses the same face model through MediaPipe's Android library. Everything after it is ours and runs in plain Java on the phone:
- the **signal engine** turns face points into one row of signals a second;
- **StrainNet** is a 4,324-weight network that reads those signals over 30 seconds, 2 minutes and 10 minutes;
- the **nudge policy** is a contextual bandit that learns which nudge each person acts on.

On 400 held-out simulated people, StrainNet's errors are 2 to 4 times smaller than the rule engine's. In simulation, the nudge policy gets 53% more breaks taken than a fixed reminder.
StrainNet v0 learned from simulated sessions, and the scores above are on simulated people too.
After each session, a one-tap check-in ("How do your eyes feel?") gives StrainNet a real answer to learn from. It uses that answer to adjust to each person, on the phone.
The model cards, with every number and how to retrain, are in [ml/README.md](ml/README.md).

**On the iQOO 16 (the plan for the Final):** a native Android build runs the same face model and a small language model on the Snapdragon NPU with LiteRT, which keeps the GPU free for the game. The target is under 1% frame-rate cost at 165 Hz. Today's prototype is a web app, so its face model runs on the phone's graphics chip through WebGL.

## Screenshots

These screens come from the app's demo mode (simulated signals), filmed at phone size.

| Home | Calibration | Coach report | Body tab | Body Report | Me |
|---|---|---|---|---|---|
| <img src="docs/screenshots/home.jpg" width="140" alt="Home with the Player Battery"> | <img src="docs/screenshots/calibrate.jpg" width="140" alt="Calibration with the face mesh"> | <img src="docs/screenshots/report-hinglish.jpg" width="140" alt="Coach report in Hinglish"> | <img src="docs/screenshots/body-hub.jpg" width="140" alt="Body tab with the radar chart"> | <img src="docs/screenshots/body-report.jpg" width="140" alt="Body Report with scores per body part"> | <img src="docs/screenshots/me.jpg" width="140" alt="Me tab with level and badges"> |

| Playing, with live readings | Match summary |
|---|---|
| <img src="docs/screenshots/play.jpg" width="420" alt="Aim trainer in landscape with the live readings panel"> | <img src="docs/screenshots/match-summary.jpg" width="420" alt="Match summary: your signals dropped"> |
| **Camera-checked break** | **Recharged** |
| <img src="docs/screenshots/cooldown.jpg" width="420" alt="Break step: look far away"> | <img src="docs/screenshots/recharged.jpg" width="420" alt="Break done: battery 75% to 97%"> |

The Body games (Blink Coach, new in 1.3, has no screenshot yet):

| Edge Sight | Sound Sweep | Tap Storm | Memory Grid | Color Clash | Head Pilot | Breath Balloon |
|---|---|---|---|---|---|---|
| <img src="docs/screenshots/game-edge-sight.jpg" width="110" alt="Edge Sight"> | <img src="docs/screenshots/game-sound-sweep.jpg" width="110" alt="Sound Sweep"> | <img src="docs/screenshots/game-tap-storm.jpg" width="110" alt="Tap Storm"> | <img src="docs/screenshots/game-memory-grid.jpg" width="110" alt="Memory Grid"> | <img src="docs/screenshots/game-color-clash.jpg" width="110" alt="Color Clash"> | <img src="docs/screenshots/game-head-pilot.jpg" width="110" alt="Head Pilot"> | <img src="docs/screenshots/game-breath-balloon.jpg" width="110" alt="Breath Balloon"> |
| Eyes | Ears | Hands | Brain | Brain | Neck | Lungs |

## Status

| Built and working | Next |
|---|---|
| The full web app (installable PWA): calibration, live tracking, aim trainer, camera-checked breaks, reports in three languages, Player Battery, XP and badges, the eight Body games and the Body Report | Moving the face model to the iQOO 16's NPU with LiteRT |
| The Android app (APK): the same app with every library and the face and hand models inside, so it works offline from the first launch. It uses Android's voice, share sheet and Downloads folder. | Publishing it on the Play Store |
| **The Guard** (1.3): it watches chosen apps and games in the background. It has a live chip, StrainNet, the nudge policy, per-app limits, camera-checked breaks and daily reports. | Real sessions with consenting players. Their check-ins will train StrainNet v1. |
| **Hands-free games and the posture coach** (1.4): hand and body models on the phone, a week plan, and exercises the camera coaches and counts | More tests on real people. So far they were checked with drawn test figures and one real person. |
| **AI Lab** (1.4): the live 3D twin and the pulse reading | Comparing the pulse with a watch or a finger clip on real people |
| **Health check-up and Cooldown Care** (1.4): accounts, share codes, and the doctor's dashboard, running with Docker | Hosting it on a public server. Today it runs on your own computer or server. |
| Offline use after the first load; encrypted storage on the phone | Hooking into iQOO Game Mode directly. Today the Guard finds the open app through Android's usage data. |
| Unit tests for the web app and for the Guard: signal engine, StrainNet checked against the Python model, nudge policy, break timer, accuracy check, game test | A review of the break routines by an optometrist or physiotherapist |

The camera, microphone, motion-sensor and earphone parts need a real phone. Demo mode lets anyone try every screen without one.

---

## Try it

### On any computer, with Docker (one command)

Install [Docker](https://docs.docker.com/get-docker/) (Docker Desktop on Windows or macOS), then run:

```bash
docker run -d --name cooldown -p 8080:8080 --restart unless-stopped ghcr.io/shaik-althaf-techazsure/cooldown
```

Open http://localhost:8080 in Chrome and allow the camera; a laptop webcam works. The image holds the app, its libraries, the fonts and the face and hand models, so after this one download it works with no internet. It runs on Intel/AMD and ARM computers, including Apple Silicon Macs.

To build the image yourself instead, straight from GitHub with no clone:

```bash
docker build -t cooldown https://github.com/Shaik-Althaf-Techazsure/cooldown.git#main && docker run -d --name cooldown -p 8080:8080 cooldown
```

From a clone, `docker compose up -d` does the same.

- Stop and remove it with `docker rm -f cooldown`.
- If port 8080 is taken, use `-p 9090:8080` and open http://localhost:9090.
- Open it as `localhost` on the same computer. Browsers only allow the camera on `localhost` or `https://`, so an address such as `http://192.168.1.5:8080` opened from another device shows the app but blocks the camera.

### Android app (APK)

Download the APK from the [latest release](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/latest) and install it on an Android 9+ phone (64-bit, which is any recent phone). Then open **Cooldown** and allow the front camera. It needs no internet. To use the Guard, open the **Guard** tab. It walks you through four more permissions: usage access, display over other apps, notifications and running in the background. Install steps, permissions and a test checklist are in [android/README.md](android/README.md), along with how to build the APK yourself.

### In Chrome on a phone

Open the [live app](https://shaik-althaf-techazsure.github.io/cooldown/) in Chrome on an Android phone. Allow the camera when asked, then follow the 1-minute setup. To install it, open Chrome's menu and tap **Add to Home screen → Install**. Cooldown then opens full screen like a normal app.

The camera only works over `https://` or on `localhost`.

### On a computer

You need Python 3 (or any static file server). From this folder:

```bash
npm start
```

or, without npm:

```bash
python3 -m http.server 8080 --bind 127.0.0.1
```

Open http://localhost:8080 in Chrome. A laptop webcam works for the camera parts.

The face model needs WebGL. If your browser has none (some virtual machines and remote desktops), the app says so and offers **simulated signals** instead. While those are on, every screen shows a yellow **Simulated** badge, so a demo can never be mistaken for real tracking. You can also turn them on in **Me → Settings → Demo**.

### From a computer to a phone over USB

Turn on USB debugging on the phone, plug it in, keep `npm start` running, then:

```bash
adb reverse tcp:8080 tcp:8080
```

Open `http://localhost:8080` in Chrome on the phone. The phone sees your computer's server as its own localhost, so the camera is allowed.

**Offline:** open the app once while online and start one match with the camera. After that, the app, Bootstrap, the face library and the face model are cached on the phone, and it works with no internet. The optional AI coach is a separate download (see [Privacy](#privacy)).

## Tests

```bash
npm test
```

Node 18 or newer. The tests cover the fatigue engine, break and battery rules, readiness scoring, the Body game scores, XP, levels and badges.
For the posture coach they check the angles against a figure with known ones, that the counter counts exactly the reps
the figure does, that it names each of the form mistakes when the figure makes it and doesn't count that rep, that the phone's own plan fits every mix of answers, and that unsafe lines in an AI plan are dropped.

```bash
sh ml/tests/run.sh
```

JDK 17 or newer. These are the Guard's tests:
- the signal engine;
- StrainNet in Java, checked against the Python model it was trained as;
- personal learning from check-ins;
- the nudge policy;
- the break timer and the accuracy check's sums;
- the game test's phases and battery arithmetic (and `python3 ml/perf/fps.py --selftest` for the frame-rate recorder);
- the saved files.

```bash
cd server && ../../venvs/server/bin/python -m pytest -q tests
```

These are Cooldown Care's API tests:
- consent and sharing;
- doctors seeing only their own patients;
- red flags and worsening alerts;
- bad input and size limits;
- new share codes;
- deleting everything;
- the AI summary, against a stand-in service: nothing that identifies a patient is sent, and real patients are refused;
- the posture coach's plan, against a stand-in service: only the allowed fields get through, and a consent mark is needed.

`tests/screening.test.mjs` checks that the phone's screening (`js/screening.js`) gives the server's exact result on
137 cases from `server/tests/make_fixtures.py`.

GitHub Actions runs them, plus a syntax check of every script, on each push. It also builds the Docker image, checks that it serves the app with no outside links, and publishes it to `ghcr.io`.

## Deploy

It is a static site: plain HTML, CSS and JavaScript, with no build step. Every path is relative, so it works at a domain root or in a sub-folder.

| Host | How |
|---|---|
| **Docker** | `docker compose up -d`, or the one-line commands in [Try it](#try-it). nginx serves the app, with every library and the face and hand models inside the image (see `Dockerfile`). |
| **GitHub Pages** | *Settings → Pages → Deploy from a branch → `main` / root*. The `.nojekyll` file makes Pages serve every file as is. |
| **Netlify** | *Add new site → Deploy manually*, then drag this folder in. The `_headers` file adds security headers. |
| **Cloudflare Pages** | `npx wrangler pages deploy . --project-name cooldown` from this folder. `_headers` is applied. |
| **Vercel** | `npx vercel` from this folder, framework "Other", no build command. |

**Cooldown Care** (the doctors' server) is separate: `cd server && docker compose up -d --build`, or the Render
blueprint `render.yaml`. See [server/README.md](server/README.md).

When you change files, bump `VERSION` in `sw.js` (for example `cooldown-1.4.1`) so installed copies drop the old offline cache.

To film the app on a real phone, see [docs/recording-the-demo.md](docs/recording-the-demo.md).

---

## How it works

| Signal | How it is measured | Flag (default) |
|---|---|---|
| Blink rate | Eye-blink scores from the face model, with open/closed thresholds tuned to you during calibration | Below 8 a minute, or below 60% of your relaxed rate |
| Eyes closed | Share of the match the eyes were shut | Over 15% (normal blinking alone is about 4–8%) |
| Distance | Iris width in pixels against the average human iris (11.7 mm). The optional 30 cm step tunes it to your camera | Closer than 30 cm for over 40% of the match |
| Neck bend | Head pitch from the face model plus the phone's tilt sensor, compared with your upright pose | Over 30° for over 50% of the match |
| Reaction drift | Average time to hit a target, compared with your first match of the session | Slower by over 10% |
| Session length | Clock | Over 40 minutes |

All defaults can be changed in Settings. Family mode adds stricter limits behind a PIN; only a hash of the PIN is kept.

- **Camera checks a second:** 15 by default, because a blink lasts only about 100–300 ms. If the game's frame rate drops, the governor lowers the rate.
- **Readiness test:** based on the 3-minute PVT-B (Basner et al., 2011). Taps of 355 ms or slower count as lapses, and taps under 100 ms count as too early. The 60-second quick mode is a lighter version for daily use, and its score allows for touchscreens being slower than a lab button.
- **Coach:** reports are written from your numbers by built-in templates in three languages, so they work offline. The optional on-device AI coach can rewrite them.

### Player Battery

A wellness indicator from 0 to 100%, not a medical measure. The rules are in `js/energy.js`:

| Event | Effect |
|---|---|
| A new day | Starts at 80%, or at 40% + 0.6 × today's readiness score once you take the test |
| Playing | −1.5% a minute, plus −4% a minute for each live warning (low blinking, too close, neck bent, slower reactions, eyes closed) |
| A break step | +6% if the camera confirmed it, +3% if you reported it yourself |
| A full break | +4% bonus, so one camera-checked break adds up to 22% |
| Time away | +12% for each hour without playing |

### XP, levels, badges and streaks

Worked out from the saved history in `js/progress.js`, so deleting a session takes its XP with it.

- **XP:** a match 10, a clean match +15, a finished break 30, each camera-checked step 10 (self-reported 4), the first readiness test of the day 25 (later ones 5). Playing longer earns less than playing well.
- **Levels:** 100 XP to level 2, then each level needs 50 more than the last (Rookie, Contender, Pro, Elite, Master, Legend).
- **Body games:** each game 15 XP + 1 for every 10 points scored, doubled on the daily game, +10 for beating your best. A finished Body Check adds 60.
- **Streak:** a day counts when you take the readiness test, finish a break or play a Body game.
- **Badges (19):** First Cooldown, Recharged, Proof of Rest, Eagle Eye, Arm's Length, Chin Up, Clean Sweep, Early Bird, Sharp, On a Roll, Iron Habit, Pro Player, and for the Body tab: Full Body Check, Hawk Eye, Golden Ears, Lightning Hands, Memory Master, Big Breath, All-Rounder. Streak and level badges stay earned once won.

### Body tab: eight games, one report, and three hands-free games

Each game takes 30–60 seconds and turns what it measures into a score from 0 to 100. The rules are in `js/body.js`; the games are in `js/arcade/`.

| Game | Body part | What you do | What it measures | Uses |
|---|---|---|---|---|
| Edge Sight | Eyes | Keep your eyes on the centre dot; tap the ring where a faint flash appeared | The faintest flash you catch (each hit makes the next one fainter) and how many of 8 directions you saw | Screen |
| Blink Coach | Eyes | Look at the screen as usual for 20 s; then 10 guided blinks: close fully at a low note, open at a chime and a buzz | How many of your normal blinks close all the way, and how many guided blinks are complete (shut for at least 0.3 s) rather than part-way. Part-way blinks leave the lower eye to dry (Portello et al., 2013); blink exercises reduced dry-eye symptoms in a 4-week trial (Kim et al., 2021). | Front camera |
| Sound Sweep | Ears | Tap when a rising tone goes silent; then say which ear each beep was in | The highest tone you hear (average of two sweeps, 8–20 kHz) and left–right hearing | Wired earphones |
| Tap Storm | Hands | Tap two pads in turn for 10 s; then hold the phone still for 8 s | Taps a second, how even the rhythm is, and hand steadiness from the motion sensor | Touch, motion sensor |
| Memory Grid | Brain | Repeat a growing sequence of lit tiles (Corsi-style) | The longest sequence you remember | Touch |
| Color Clash | Brain | Tap the ink colour, not the word (Stroop-style), for 30 s | Speed, accuracy, and how much clashing words slow you | Touch |
| Head Pilot | Neck | Turn your head as far as is comfortable each way; then steer a comet into orbs with your head | Range of head turn (the camera follows up to about 40°), left–right balance and control | Front camera |
| Breath Balloon | Lungs | Take a deep breath and hold a steady "aaah" | How long you hold it and how steady it is | Microphone |

**Hands-free games.** Nothing on the screen is touched; the front camera is the controller. They are played on their own and are not part of the Body Check.

| Game | Body part | What you do | How it works | Uses |
|---|---|---|---|---|
| Finger Shooter | Hands | Hold up two fingers like a V, move them to aim, snap them shut to shoot | MediaPipe Hand Landmarker finds the two fingertips. The game learns how wide you open them, so hand size and distance don't matter. Dropping a raised thumb also shoots. | Front camera |
| Eye Snake | Eyes | Glance left, right, up or down, past the edge of the phone, to turn the snake | Iris position and the face model's look scores, minus the head's own movement, so turning your head while watching the screen doesn't steer. It first learns your middle and how far you look each way. | Front camera |
| Blow Up | Lungs | Breathe in, then blow with rounded lips; the balloon fills while you blow. Three breaths. | The camera reads your lip shape against your own resting mouth. It can't see air, so if you allow the microphone it also checks that air can be heard. | Front camera, microphone (optional) |

If the camera can't read the player, a hands-free game says what to change and gives no score. `tests/gestures.test.mjs` covers the gesture rules in `js/arcade/gestures.js`.

- **Body Report:** ears, hands, neck and lungs get their game's score; eyes is the average of Edge Sight and Blink Coach, and brain of Memory Grid and Color Clash. The Body Score is the average of the parts you checked. The report shows a radar chart (the last check as a dashed outline), the strongest and weakest part, a card per part with what it means and one tip, and the Body Score over time.
- **Parts a phone can't measure are left out, not scored as zero.** No motion sensor means the steady hold is skipped; if the camera can't see a face, Head Pilot says so and can be skipped.
- **Why people come back:** 1–3 stars per game, personal bests with a "New best!" ribbon, combos, sound effects and vibration, a daily challenge worth double XP, seven badges and the streak.
- **Demo mode:** with simulated signals on, the camera and microphone games use made-up readings, and every report made that way is marked *Simulated signals*.

## Privacy

- Camera frames are read in memory and dropped straight away. None is saved, uploaded or shown to anyone else.
- Breath Balloon and Blow Up read only how loud the microphone is. No sound is recorded, saved or sent, and the microphone is switched off when the game ends.
- Only numbers are stored, for example "12 blinks a minute". They are encrypted (AES-GCM) in the browser's IndexedDB on the phone.
- The app works without an account. Nothing leaves the phone unless you tap **Share** on the weekly card, which asks
  first, or you connect a Cooldown Care account. Then each new check-up's numbers and answers are saved there, with the
  phone's model, and only doctors you give your share code to see them. You can turn saving off, stop sharing with a
  doctor, disconnect the phone or delete the account, from the app. **Delete everything** deletes the account too.
- **Me → Settings → Your data** exports everything as JSON or deletes everything.
- The only other network requests are the first download of the app's libraries and the face, hand and body models from public CDNs. Once cached, the app works offline.
- **Posture coach:** camera pictures are read in memory and dropped; only angles, your answers and exercise counts are kept, encrypted. If you ask an AI for a plan, the angles and the answers you picked go to the service you chose. The app shows you exactly what before the first time. It never sends a picture, your name, your email or which health box you ticked. An API key you enter is encrypted on the phone and left out of exports.
- **AI Lab:** camera pictures are read in memory and dropped. Only the pulse result and its time are kept, encrypted. The 3D twin keeps nothing.
- **Optional AI coach:** this downloads a small language model (several hundred MB to over 1 GB, depending on the model you pick) and runs it on the phone's GPU through WebGPU. Use Wi-Fi. Your report text never leaves the phone.

**The Guard (Android):**
- **Camera.** It runs only while an app you chose is on screen, and stops the moment you leave it.
- **What it stores.** Frames are turned into face points in memory and dropped straight away. Only per-minute numbers are kept, encrypted with a key in Android's Keystore.
- **Notification.** Android shows a notification for as long as the Guard runs. From it you can pause or stop the Guard.
- **Usage access.** The Guard reads only which app is in front and for how long.
- **Delete it all.** **Guard → Delete the Guard's data** removes every number and the personal model.
- **Telemetry.** MediaPipe's Android library includes Google's usage logging. The build strips out its upload path, and a test run confirms that nothing is sent.
- **Test log.** It is off unless you turn it on, and it is for field tests. It records the same numbers once a second in the app's private storage, unencrypted, for at most 7 days. It leaves the phone only when you tap **Send the log**. See [ml/fieldlog/README.md](ml/fieldlog/README.md).

Cooldown is a wellness coach, not a medical device. It does not diagnose anything.

## Limits we know about

- **NPU.** A web engine cannot reach the phone's NPU, so the face model runs on the GPU through WebGL, in Chrome and in the Android app alike. The next step for the iQOO 16 build is moving it to the NPU with LiteRT.
- **Estimates, not measurements.** Distance and neck angle are estimates from the face model: good enough to spot a habit, not to measure posture clinically. The 30 cm calibration step improves distance a lot.
- **Lighting and framing.** Very dark rooms make blinks harder to see; the live panel says *Dim* when the room is too dark. Blink and eye-closure flags are only raised when the camera saw your face for at least half the match at 8 or more checks a second, so a bad angle does not cause a false alarm.
- **Built for Android Chrome.** It runs in other modern browsers, but battery, vibration and orientation lock are Android Chrome features.
- **Frame-rate cap.** Some phones cap browsers at 60 fps even on a 120 or 144 Hz screen. The frame-rate test (**Me → Frame-rate test**) compares the same cap with and without the camera, so the comparison is still fair.
- **Body games are a fitness check-in, not tests.** Sound Sweep is not a hearing test: phone speakers and earphones roll off above 15–17 kHz, so compare yourself with yourself on the same earphones. Breath Balloon depends on the microphone and the room, and Edge Sight on screen brightness. The report says this and points to a doctor if something worries you.
- **The posture check is an estimate.** Tested with a drawn figure of known angles, the body model followed changes closely, but read the head about 8° further forward than it was drawn, so that limit is set wide. It couldn't see tilted hips, so the app doesn't report them. It has not been compared with a physiotherapist's measurements. Compare yourself with yourself, with the phone in the same place.
- **Only one part of the check-up is a trained model.** Screen time is scored by a small model fitted on a survey of 100 students (cross-validated AUC 0.755, 95% range 0.67 to 0.86). That is about level with the rule it replaces, not proven better. A neck model was tested on 400 students and was too weak to use (AUC 0.60 at best). Everything else is rules from studies, and each finding cites its source. See [ml/risk/MODEL_CARD.md](ml/risk/MODEL_CARD.md).
  The check-up flags patterns for a clinician's review and does not diagnose. The eye-closed rule (blink score ≥ 0.35)
  was checked on 2,423 labelled real face photos (CEW): 95.4% correct (95% CI 94.6–96.2), AUC 0.990. On a held-out
  half it scored 95.1%. These are still photos, not video. See [ml/eyes/REPORT.md](ml/eyes/REPORT.md).
- **The Guard's models are v0.** StrainNet learned from simulated sessions. It starts from rules that research supports, and it learns each person from their own check-ins, but its scores on real people are not measured yet.
- **The Guard is Android only.** It needs usage access and the right to draw over other apps, which only Android allows. Some phones (vivo, iQOO, Xiaomi and others) close background apps to save battery. The setup screen links to the right page.
- **The camera dot.** While the Guard's camera runs, Android shows its green camera dot. That is how it should be.
- **Sensors need permission.** The camera, microphone and motion sensor each ask the first time (on iPhone the motion sensor asks every visit). If one is refused, that part is skipped and the report shows it as not checked.

## Project layout

```
index.html              every screen (Bootstrap 5, mobile shell)
css/app.css             theme and layout
js/app.js               controller: screens, session flow, settings
js/vision.js            MediaPipe Face Landmarker: blink, distance, head pose
js/engine.js            fatigue engine: blinks, flags, strain, summaries
js/game.js              aim trainer (canvas)
js/cooldown.js          camera-checked break routine
js/energy.js            Player Battery: start, drain, charge, rest
js/progress.js          XP, levels, badges and streaks
js/readiness.js         reaction test (PVT-B rules) and scoring
js/coach.js             reports in English / हिन्दी / Hinglish, voice, optional AI coach
js/arcade.js            Body tab: game runner, results, Body Report, radar chart
js/arcade/*.js          the Body games, their shared kit (sound, particles, taps) and the gesture rules
js/hands.js             finger tracking for the Finger Shooter (MediaPipe Hand Landmarker)
js/fit.js               the posture coach: screens, posture check, guided workouts, AI settings, reminders
js/fit/*.js             its parts: posture angles, exercises and rep counting, the plan and its checks, the AI request, the figure
js/pose.js              body tracking (MediaPipe Pose Landmarker)
js/body.js              Body games list, scoring, organ notes, XP and badges
js/overlay.js           face-tracking HUD drawn on the camera previews
js/guard.js             the Guard tab: setup, app picker, live card, daily report, model card
js/guide.js             the first-time guide and the Home screen's "Getting started" list
js/checkup.js           the weekly health check-up, the account and its doctors
js/screening.js         check-up screening rules (same as server/app/risk.py)
js/care.js              talks to the Cooldown Care server
js/sim.js               simulated signals (demo mode and tests)
js/sensors.js           tilt, battery, wake lock, full screen, vibration
js/store.js             encrypted on-phone storage
js/config.js            defaults and thresholds
sw.js                   offline cache
manifest.webmanifest    install as an app
_headers                security headers (Netlify, Cloudflare)
tests/*.test.mjs        unit tests (npm test)
ml/                     the Guard's own models: StrainNet training, the nudge simulation, model cards, tests
ml/eyes/                eye-closed rule checked on labelled face photos (CEW, and an AI-generated set)
js/risk-model.js        the survey model, for the phone (made by ml/risk/train.py)
ml/risk/                survey model: training, results and model card
server/                 Cooldown Care: API (FastAPI), database (Postgres), doctors' dashboard, tests, Docker
render.yaml             hosts Cooldown Care on Render
scripts/make_icons.py   draws the app icons (npm run icons)
docs/                   screenshots, the demo video, and how to film it on a phone
android/                the Android app: native shell and the Guard (Java), Gradle build, signing (see android/README.md)
scripts/vendor.sh       copies the CDN libraries, fonts, face, hand and body models into vendor/ (for the APK and Docker)
scripts/localize.py     points index.html at vendor/ instead of the CDNs (Docker)
Dockerfile              the Docker image: bundles everything, served by nginx on port 8080
docker/nginx.conf       the image's web server: file types, security headers, caching
docker-compose.yml      docker compose up -d
```

## Credits

- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) and the Face, Hand and Pose Landmarker models (Apache 2.0)
- [Bootstrap 5](https://getbootstrap.com) and [Bootstrap Icons](https://icons.getbootstrap.com) (MIT)
- [WebLLM](https://github.com/mlc-ai/web-llm) (Apache 2.0). Each language model has its own licence.
- Oswald and Rubik fonts from Google Fonts (SIL Open Font License)
- Basner M, Mollicone D, Dinges DF. *Validity and sensitivity of a brief psychomotor vigilance test (PVT-B) to total and partial sleep deprivation.* Acta Astronautica, 2011.
- The far-look step follows the 20-20-20 eye-care rule: every 20 minutes, look about 6 metres (20 feet) away for 20 seconds.
- Stroop JR. *Studies of interference in serial verbal reactions.* Journal of Experimental Psychology, 1935 (Color Clash).
- Corsi PM. *Human memory and the medial temporal region of the brain.* PhD thesis, McGill University, 1972 (the idea behind Memory Grid).
- Song F, Tan X, Liu X, Chen S. *Eyes closeness detection from still images with multi-scale histograms of principal oriented gradients.* Pattern Recognition, 2014 (the CEW dataset, used for research validation only; not redistributed).
- [MichalMlodawski/closed-open-eyes](https://huggingface.co/datasets/MichalMlodawski/closed-open-eyes) on Hugging Face (ODC-BY), AI-generated faces, used only as a secondary check.
- [FastAPI](https://fastapi.tiangolo.com) (MIT), [SQLAlchemy](https://www.sqlalchemy.org) (MIT), [PostgreSQL](https://www.postgresql.org) (PostgreSQL License).
- The demo video is narrated by the maker. The music was made for the video from synthesised tones.

## License

Copyright © 2026 the Cooldown team. All rights reserved. The code is shared for the iQOO Builders Cup evaluation. Third-party libraries and models keep their own licences (see Credits).
