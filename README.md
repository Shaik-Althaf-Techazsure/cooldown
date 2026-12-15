<p align="center"><img src="docs/screenshots/hero.jpg" alt="Five Cooldown screens: Home with the Player Battery, the Color Clash game, the Body Report radar, the Head Pilot game and the coach report in Hinglish"></p>

# Cooldown

**An on-device AI player-health coach for mobile gamers, built to live inside iQOO Game Mode.**
iQOO Builders Cup 2026 · Healthtech track

[![tests](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/test.yml/badge.svg)](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/test.yml)
[![docker](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/docker.yml/badge.svg)](https://github.com/Shaik-Althaf-Techazsure/cooldown/actions/workflows/docker.yml)

- **Live app:** https://shaik-althaf-techazsure.github.io/cooldown/ (open it in Chrome on an Android phone and allow the camera)
- **Android app:** [download Cooldown-1.2.1.apk](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/download/v1.2.1/Cooldown-1.2.1.apk) (23 MB, Android 8.0+, works offline; [all releases](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/latest))
- **On a computer:** `docker run -d --name cooldown -p 8080:8080 ghcr.io/shaik-althaf-techazsure/cooldown`, then open http://localhost:8080 in Chrome
- **Demo video (2:54):** [watch it in the browser](https://shaik-althaf-techazsure.github.io/cooldown/docs/media/cooldown-demo.mp4), or get the file from [docs/media](docs/media/) with its captions

iQOO already cools the phone. Cooldown cools the player.

---

## Demo video

[![Watch the 2:54 demo: the problem, the app working, and how the AI is built in](docs/media/video-poster.jpg)](https://shaik-althaf-techazsure.github.io/cooldown/docs/media/cooldown-demo.mp4)

The video is a screen recording of this app, filmed at phone size on a computer. The computer has no front camera, motion sensor or microphone, so in the video those readings come from the app's **demo mode**. The app labels this itself with a yellow *Simulated* badge. On a phone, the same screens use the real front camera, motion sensor and microphone.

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
5. **Body Check.** Seven short games test your eyes, ears, hands, brain, neck and lungs, using the screen, speakers, touch screen, motion sensor, camera and microphone. A 4-minute run ends in a **Body Report**: a radar chart, a 0–100 score per part, what each score means, one tip each, and the change since last time.

There is also a morning reaction test (based on the PVT-B used in sleep research) that sets the day's starting battery, and a family mode with stricter limits behind a PIN.

## How the AI is built in

Everything runs on the phone. No camera frame is saved or sent anywhere.

| Stage | What it is | What it does |
|---|---|---|
| Face landmark model | MediaPipe Face Landmarker: 478 face points including both irises, plus blink scores | Runs about 15 times a second on the front camera. Gives blinks, eye closure, distance (from iris size) and head angle |
| Personal baseline | A 15-second calibration | Learns your relaxed blink rate and upright pose, so every flag is measured against you, not an average |
| Fatigue engine | Rules over the signals and your reaction times | Spots strain within a match, scores it, and decides when to offer a break |
| Governor | A frame-rate watchdog | If the game's frame rate drops, it lowers the camera check rate so play stays smooth |
| Coach | A built-in writer for three languages, plus an optional on-device language model ([WebLLM](https://github.com/mlc-ai/web-llm) on WebGPU) | Turns the numbers into a short report. The built-in writer works offline; the optional model rewrites it more naturally, on the phone |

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

The seven Body games:

| Edge Sight | Sound Sweep | Tap Storm | Memory Grid | Color Clash | Head Pilot | Breath Balloon |
|---|---|---|---|---|---|---|
| <img src="docs/screenshots/game-edge-sight.jpg" width="110" alt="Edge Sight"> | <img src="docs/screenshots/game-sound-sweep.jpg" width="110" alt="Sound Sweep"> | <img src="docs/screenshots/game-tap-storm.jpg" width="110" alt="Tap Storm"> | <img src="docs/screenshots/game-memory-grid.jpg" width="110" alt="Memory Grid"> | <img src="docs/screenshots/game-color-clash.jpg" width="110" alt="Color Clash"> | <img src="docs/screenshots/game-head-pilot.jpg" width="110" alt="Head Pilot"> | <img src="docs/screenshots/game-breath-balloon.jpg" width="110" alt="Breath Balloon"> |
| Eyes | Ears | Hands | Brain | Brain | Neck | Lungs |

## Status

| Built and working | Next |
|---|---|
| The full web app (installable PWA): calibration, live tracking, aim trainer, camera-checked breaks, reports in three languages, Player Battery, XP and badges, the seven Body games and the Body Report | Moving the face model to the iQOO 16's NPU with LiteRT |
| The Android app (APK): the same app with every library and the face model inside, so it works offline from the first launch. It uses Android's voice, share sheet and Downloads folder. | Publishing it on the Play Store |
| Offline use after the first load; encrypted storage on the phone | Hooking into Game Mode so it works during any game, not only the built-in aim trainer |
| 29 unit tests for the fatigue engine, scoring, XP and badges | Sessions with consenting testers, and a review of the break routines by an optometrist or physiotherapist |

The camera, microphone, motion-sensor and earphone parts need a real phone. Demo mode lets anyone try every screen without one.

---

## Try it

### On any computer, with Docker (one command)

Install [Docker](https://docs.docker.com/get-docker/) (Docker Desktop on Windows or macOS), then run:

```bash
docker run -d --name cooldown -p 8080:8080 --restart unless-stopped ghcr.io/shaik-althaf-techazsure/cooldown
```

Open http://localhost:8080 in Chrome and allow the camera; a laptop webcam works. The image holds the app, its libraries, the fonts and the face model, so after this one download it works with no internet. It runs on Intel/AMD and ARM computers, including Apple Silicon Macs.

To build the image yourself instead, straight from GitHub with no clone:

```bash
docker build -t cooldown https://github.com/Shaik-Althaf-Techazsure/cooldown.git#main && docker run -d --name cooldown -p 8080:8080 cooldown
```

From a clone, `docker compose up -d` does the same.

- Stop and remove it with `docker rm -f cooldown`.
- If port 8080 is taken, use `-p 9090:8080` and open http://localhost:9090.
- Open it as `localhost` on the same computer. Browsers only allow the camera on `localhost` or `https://`, so an address such as `http://192.168.1.5:8080` opened from another device shows the app but blocks the camera.

### Android app (APK)

[Download Cooldown-1.2.1.apk](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/download/v1.2.1/Cooldown-1.2.1.apk) from the [latest release](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/latest) and install it on any Android 8.0+ phone. Then open **Cooldown** and allow the front camera. It needs no internet. Install steps, permissions and a test checklist are in [android/README.md](android/README.md), along with how to build the APK yourself.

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

Node 18 or newer. The tests cover the fatigue engine, break and battery rules, readiness scoring, the Body game scores, XP, levels and badges. GitHub Actions runs them, plus a syntax check of every script, on each push. It also builds the Docker image, checks that it serves the app with no outside links, and publishes it to `ghcr.io`.

## Deploy

It is a static site: plain HTML, CSS and JavaScript, with no build step. Every path is relative, so it works at a domain root or in a sub-folder.

| Host | How |
|---|---|
| **Docker** | `docker compose up -d`, or the one-line commands in [Try it](#try-it). nginx serves the app, with every library and the face model inside the image (see `Dockerfile`). |
| **GitHub Pages** | *Settings → Pages → Deploy from a branch → `main` / root*. The `.nojekyll` file makes Pages serve every file as is. |
| **Netlify** | *Add new site → Deploy manually*, then drag this folder in. The `_headers` file adds security headers. |
| **Cloudflare Pages** | `npx wrangler pages deploy . --project-name cooldown` from this folder. `_headers` is applied. |
| **Vercel** | `npx vercel` from this folder, framework "Other", no build command. |

When you change files, bump `VERSION` in `sw.js` (for example `cooldown-1.2.1`) so installed copies drop the old offline cache.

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

### Body tab: seven games, one report

Each game takes 30–45 seconds and turns what it measures into a score from 0 to 100. The rules are in `js/body.js`; the games are in `js/arcade/`.

| Game | Body part | What you do | What it measures | Uses |
|---|---|---|---|---|
| Edge Sight | Eyes | Keep your eyes on the centre dot; tap the ring where a faint flash appeared | The faintest flash you catch (each hit makes the next one fainter) and how many of 8 directions you saw | Screen |
| Sound Sweep | Ears | Tap when a rising tone goes silent; then say which ear each beep was in | The highest tone you hear (average of two sweeps, 8–20 kHz) and left–right hearing | Wired earphones |
| Tap Storm | Hands | Tap two pads in turn for 10 s; then hold the phone still for 8 s | Taps a second, how even the rhythm is, and hand steadiness from the motion sensor | Touch, motion sensor |
| Memory Grid | Brain | Repeat a growing sequence of lit tiles (Corsi-style) | The longest sequence you remember | Touch |
| Color Clash | Brain | Tap the ink colour, not the word (Stroop-style), for 30 s | Speed, accuracy, and how much clashing words slow you | Touch |
| Head Pilot | Neck | Turn your head as far as is comfortable each way; then steer a comet into orbs with your head | Range of head turn (the camera follows up to about 40°), left–right balance and control | Front camera |
| Breath Balloon | Lungs | Take a deep breath and hold a steady "aaah" | How long you hold it and how steady it is | Microphone |

- **Body Report:** eyes, ears, hands, neck and lungs get their game's score; brain is the average of Memory Grid and Color Clash. The Body Score is the average of the parts you checked. The report shows a radar chart (the last check as a dashed outline), the strongest and weakest part, a card per part with what it means and one tip, and the Body Score over time.
- **Parts a phone can't measure are left out, not scored as zero.** No motion sensor means the steady hold is skipped; if the camera can't see a face, Head Pilot says so and can be skipped.
- **Why people come back:** 1–3 stars per game, personal bests with a "New best!" ribbon, combos, sound effects and vibration, a daily challenge worth double XP, seven badges and the streak.
- **Demo mode:** with simulated signals on, the camera and microphone games use made-up readings, and every report made that way is marked *Simulated signals*.

## Privacy

- Camera frames are read in memory and dropped straight away. None is saved, uploaded or shown to anyone else.
- Breath Balloon reads only how loud the microphone is. No sound is recorded, saved or sent, and the microphone is switched off when the game ends.
- Only numbers are stored, for example "12 blinks a minute". They are encrypted (AES-GCM) in the browser's IndexedDB on the phone.
- No account and no server. Nothing leaves the phone unless you tap **Share** on the weekly card, and that asks first.
- **Me → Settings → Your data** exports everything as JSON or deletes everything.
- The only network requests are the first download of the app's libraries and the face model from public CDNs. Once cached, the app works offline.
- **Optional AI coach:** this downloads a small language model (several hundred MB to over 1 GB, depending on the model you pick) and runs it on the phone's GPU through WebGPU. Use Wi-Fi. Your report text never leaves the phone.

Cooldown is a wellness coach, not a medical device. It does not diagnose anything.

## Limits we know about

- **NPU.** A web engine cannot reach the phone's NPU, so the face model runs on the GPU through WebGL, in Chrome and in the Android app alike. The next step for the iQOO 16 build is moving it to the NPU with LiteRT.
- **Estimates, not measurements.** Distance and neck angle are estimates from the face model: good enough to spot a habit, not to measure posture clinically. The 30 cm calibration step improves distance a lot.
- **Lighting and framing.** Very dark rooms make blinks harder to see; the live panel says *Dim* when the room is too dark. Blink and eye-closure flags are only raised when the camera saw your face for at least half the match at 8 or more checks a second, so a bad angle does not cause a false alarm.
- **Built for Android Chrome.** It runs in other modern browsers, but battery, vibration and orientation lock are Android Chrome features.
- **Frame-rate cap.** Some phones cap browsers at 60 fps even on a 120 or 144 Hz screen. The frame-rate test (**Me → Frame-rate test**) compares the same cap with and without the camera, so the comparison is still fair.
- **Body games are a fitness check-in, not tests.** Sound Sweep is not a hearing test: phone speakers and earphones roll off above 15–17 kHz, so compare yourself with yourself on the same earphones. Breath Balloon depends on the microphone and the room, and Edge Sight on screen brightness. The report says this and points to a doctor if something worries you.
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
js/arcade/*.js          the seven Body games and their shared kit (sound, particles, taps)
js/body.js              Body games list, scoring, organ notes, XP and badges
js/overlay.js           face-tracking HUD drawn on the camera previews
js/sim.js               simulated signals (demo mode and tests)
js/sensors.js           tilt, battery, wake lock, full screen, vibration
js/store.js             encrypted on-phone storage
js/config.js            defaults and thresholds
sw.js                   offline cache
manifest.webmanifest    install as an app
_headers                security headers (Netlify, Cloudflare)
tests/*.test.mjs        unit tests (npm test)
scripts/make_icons.py   draws the app icons (npm run icons)
docs/                   screenshots, the demo video, and how to film it on a phone
android/                the Android app: native shell (Java), Gradle build, signing (see android/README.md)
scripts/vendor.sh       copies the CDN libraries, fonts and face model into vendor/ (for the APK and Docker)
scripts/localize.py     points index.html at vendor/ instead of the CDNs (Docker)
Dockerfile              the Docker image: bundles everything, served by nginx on port 8080
docker/nginx.conf       the image's web server: file types, security headers, caching
docker-compose.yml      docker compose up -d
```

## Credits

- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) and the Face Landmarker model (Apache 2.0)
- [Bootstrap 5](https://getbootstrap.com) and [Bootstrap Icons](https://icons.getbootstrap.com) (MIT)
- [WebLLM](https://github.com/mlc-ai/web-llm) (Apache 2.0). Each language model has its own licence.
- Oswald and Rubik fonts from Google Fonts (SIL Open Font License)
- Basner M, Mollicone D, Dinges DF. *Validity and sensitivity of a brief psychomotor vigilance test (PVT-B) to total and partial sleep deprivation.* Acta Astronautica, 2011.
- The far-look step follows the 20-20-20 eye-care rule: every 20 minutes, look about 6 metres (20 feet) away for 20 seconds.
- Stroop JR. *Studies of interference in serial verbal reactions.* Journal of Experimental Psychology, 1935 (Color Clash).
- Corsi PM. *Human memory and the medial temporal region of the brain.* PhD thesis, McGill University, 1972 (the idea behind Memory Grid).
- Demo video narration: Microsoft's Indian-English neural voice. The music was made for the video from synthesised tones.

## License

Copyright © 2026 the Cooldown team. All rights reserved. The code is shared for the iQOO Builders Cup evaluation. Third-party libraries and models keep their own licences (see Credits).
