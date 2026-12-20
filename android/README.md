# Cooldown for Android

The Cooldown app as an Android APK. It runs the same app as the website, inside a small native shell written in plain Java. On top of that it has the **Guard**, a background service that watches the apps and games you choose (see [The Guard](#the-guard) below). The Guard is the only part with a third-party library: MediaPipe's Android face library.

Everything the app needs is inside the APK:

- the screens;
- Bootstrap and its icons;
- the fonts;
- MediaPipe's face library (tasks-vision 0.10.17);
- the face and hand models.

So it works with **no internet from the very first launch**. The internet is used only for the optional AI coach, which downloads a model when you turn it on.

| | |
|---|---|
| Package | `app.cooldown.coach` (version 1.4.0, code 10400) |
| Android | 9 or newer (API 28+), targets Android 14; 64-bit phones (arm64) |
| Size | about 53 MB |
| Needs | a front camera; an up-to-date **Android System WebView** (it runs the face model on the GPU through WebGL 2) |

## Install it on a phone

1. Download the APK on the phone from the [latest release](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/latest), or copy it over from a computer.
2. Open the file. If Android asks, allow **Install unknown apps** for the app you opened it with (Files or Chrome).
3. If Play Protect says the developer is unknown, tap **More details → Install anyway**. The APK is signed with the team's own key and is not on the Play Store yet.
4. Open **Cooldown**, tap **Get started**, then **Allow the front camera**, and choose **While using the app** when Android asks.

From a computer, with USB debugging on:

```bash
adb install -r Cooldown-1.4.0.apk
```

## Permissions

| Permission | Why | When it is asked |
|---|---|---|
| Camera | Face, hand and body tracking: blinks, distance, neck angle, finger and posture games. Frames are read in memory and dropped; nothing is recorded. | At setup, or when you start a session |
| Microphone | Breath Balloon only (it listens to how long you can hold an "aaah") | The first time you play Breath Balloon |
| Vibration | Haptics in the games | Never (no prompt) |
| Internet | The optional AI coach download, your Cooldown Care account if you connect one, and the AI plan if you ask for one | Never (no prompt) |
| Notifications | The Guard's running notification (Pause, Stop), the after-session eye check-in, and the posture coach's reminders | When you start the Guard or turn on a reminder |
| Run at startup | Sets your reminders again after the phone restarts | Never (no prompt) |
| Usage access | The Guard reads which app is in front and for how long, to match it to your list | Guard setup (opens Android's Usage access page) |
| Display over other apps | The Guard's chip, break card and warm filter, drawn over the watched app | Guard setup (opens Android's page) |
| Run in the background (battery optimisation) | So the phone does not close the Guard in the middle of a game | Guard setup (recommended, not required) |
| Foreground service (camera) | Lets the Guard use the front camera while another app is in front. Android shows a notification for as long as it runs. | Never (no prompt) |

If you refuse the camera or microphone, that part is skipped and the app says how to turn it back on. If you also ticked "don't ask again", the app offers a button to open Cooldown's settings page.

## What the Android shell adds

The website relies on Chrome features that a plain WebView lacks. The shell (`app/src/main/java/app/cooldown/coach/` plus `app/src/main/web/native/bridge.js`) supplies them with native Android code:

| Feature | In the app |
|---|---|
| Read-aloud reports | Android's Text-to-Speech. It needs a voice installed (Settings → System → Languages → Text-to-speech). Choose a Hindi voice for हिन्दी reports. |
| Share card | The Android share sheet |
| Export my numbers | Saved to **Download/Cooldown/** |
| Screen stays on during a match | Yes, and it turns off again when the session ends or the app is in the background |
| Landscape during a match | The screen turns to landscape for the match and back to portrait after |
| Full screen | Always: the status and navigation bars are hidden |
| Back button | Closes a dialog; leaves a Body game; asks before ending a session; on Home, leaves the app |
| Battery level | Read from Android for the Player Battery |
| Reminders | Daily notifications set with Android's AlarmManager (`Reminders.java`). Android may show them a few minutes late to save battery. |
| AI plan with your own key | Sent by the app itself over HTTPS, because most AI services refuse requests from a web page |

The camera pauses when the app goes to the background and comes back by itself when you return.

## The Guard

The Guard lives in `app/src/main/java/app/cooldown/coach/guard/` and runs natively, without the WebView:

| Part | What it does |
| --- | --- |
| `GuardService` | Foreground service. Once a second it checks the app in front. If that app is on your list, it starts a session, turns on the camera, updates the chip and decides on nudges. When you leave the app or the screen goes off, it switches the camera off at once. |
| `ForegroundApp` | Finds the app in front and today's minutes, from Android's usage events |
| `FrontCamera` | Camera2 front camera at 640×480, 8 to 15 frames a second, turned into RGB in memory. It also reads the lens focal length, for distance. |
| `FaceReader` | MediaPipe Face Landmarker (the same `face_landmarker.task` as the web app) on the GPU, or the CPU where the GPU fails: blinks, gaze, iris size for distance, head pitch |
| `SignalEngine` | One row of signals a second, the same rules as `js/engine.js` |
| `StrainNet`, `NudgePolicy` | Our two models (model cards in [../ml/README.md](../ml/README.md)) |
| `Overlay` | The chip, the cards, the 20-second break and the warm filter. Touches pass through the chip and the filter. |
| `AccuracyCheck` | The two-minute check against a ruler and the buzzes: it keeps the readings and works out the distance scale, the error at 20 cm after correction and the blinks caught on cue. Plain Java, tested in `ml/tests`. |
| `BreakTimer` | The break's countdown: it runs while the eyes are off the screen, outside the watched app or with the screen off. Tested in `ml/tests`. |
| `GuardStore` | Encrypted files (AES-256-GCM, key in Android Keystore), 60 days kept |

**Camera duty cycle.** In Balanced mode the camera runs 20 s and rests 10 s. Accurate keeps it on. Saver runs 15 s and rests 30 s.
It switches to Saver by itself when the phone gets warm or the battery is under 15%. When the phone is very hot, it stops the camera.

**Telemetry.** MediaPipe's Android library includes Google's usage logging (Firebase datatransport). The manifest removes that logging's upload backend and the network-state permission it needs. When the face model loads, logcat shows `Transport backend 'cct' is not registered`, so nothing is sent.

**vivo and iQOO phones.** These phones close background apps hard. After setup:
1. Open **App info → Battery** (the Guard's setup screen links to App info) and allow background activity, or high background power use. The wording differs between Funtouch OS and OriginOS versions.
2. In the recent apps screen, lock Cooldown so a "clear all" does not close it.

Check both on the real phone. Menu names change between versions.

**Test log.** For field tests, **Guard → Test log** records what the Guard measured and did, once a second. While it is on, the notification gets a **Mark** button for scripted checks. **Send the log** saves one `.jsonl.gz` file to Download/Cooldown and opens the share sheet. `ml/fieldlog/analyze.py` turns the logs into a report. The tester guide is in [../ml/fieldlog/README.md](../ml/fieldlog/README.md).

**Starting it.** Android 14 lets an app start using the camera from the background only if it started the camera service while it was on screen. So you start the Guard from the Guard tab. After the phone restarts or the app is updated, opening Cooldown once starts it again. Overlays do not show on top of Android's own Settings app. Android does not allow that.

## Test checklist for a real phone

An Android 14 emulator passed all of these, but its fake camera shows no face, its graphics are software-only, it has no voice installed and it hears only silence. The items marked ★ need a real phone.

- [ ] Install, open, and finish setup with the camera allowed
- [ ] ★ Calibrate: your face is found, distance and head angle show numbers, fps is 15 or more
- [ ] Play: the screen turns to landscape, the match runs, the match summary shows
- [ ] ★ Blinks are counted and the live panel reacts when you lean in close
- [ ] ★ A cooldown break: each step is checked by the camera
- [ ] ★ Read aloud speaks the report (install a voice first if it is silent)
- [ ] Reports → Share card opens the share sheet
- [ ] Me → Settings → Export my numbers saves a file to Download/Cooldown
- [ ] ★ Body → Breath Balloon asks for the microphone and the balloon grows while you say "aaah"
- [ ] Back button: during a match it asks before ending; during a Body game it leaves the game
- [ ] Press Home during a match, come back: the camera and match carry on
- [ ] Airplane mode on: everything above still works except the optional AI coach
- [ ] Guard: the setup list turns green after Allow on each row, and **Start the Guard** shows the notification
- [ ] Guard: open a watched app, and the chip shows minutes at the top. Touches under the chip still work.
- [ ] ★ Guard: the chip shows blinks a minute and distance after about 15 s with your face in view
- [ ] ★ Guard: hold the phone very close for 10 s, and the "too close" chip shows
- [ ] Guard: set a 1-minute limit, and the limit card shows. **Close** goes Home; **Take a 20-second break** counts down.
- [ ] ★ Guard: during the break, look away and the countdown says "Good"; look back and it asks you to look away
- [ ] Guard: during the break, press Home: the countdown keeps going on the home screen and the phone buzzes at the end
- [ ] ★ Guard: **Accuracy check** (a ruler or A4 sheet; the Guard on or off): each step counts down, the phone buzzes 10 times for the blinks, and the result shows on the Guard tab
- [ ] Guard: during the accuracy check, Cancel and the screen going off both end it cleanly; started with the Guard off, the Guard is off again afterwards
- [ ] ★ Guard: **Game test** with a watched 3D game, once with the cable and `ml/perf/fps.py` running (frame rate), once unplugged (battery). The notification shows the phase; there are no nudges; the phone buzzes 3 times at the end and the result shows on the Guard tab
- [ ] Guard: the game test's Stop button ends it; started with the Guard off, the Guard is off again afterwards
- [ ] ★ Body → Posture coach → **Check my posture**: it asks you to step back, then to turn, and shows a score and angles that look right
- [ ] ★ Posture coach: start squats and do 8 good ones: they count as 8. Then let your knees fall in on purpose: it says so, your legs turn red, and that one isn't counted
- [ ] ★ Body → AI Lab → **3D Twin**: stand tall until it beeps, then move. The hologram follows you without a long delay, the lower back turns red when you bend over, and Replay in 3D turns all the way round
- [ ] ★ AI Lab → **Pulse by camera**: sit still in good light and compare the result with a watch. Then cover the front camera or point it at a wall: it must not give a number
- [ ] Posture coach: turn on a reminder for a few minutes from now, lock the phone, and see it arrive; tapping it opens the coach
- [ ] Home tab left open for a minute: the app settles to about 0% CPU (no endless animations)
- [ ] Guard: the demo link shows the break card 10 s after a watched app opens
- [ ] Guard: Pause and Stop work from the notification
- [ ] ★ Guard: after a session of 10 minutes or more, the eye check-in notification comes, and tapping an answer updates the model card
- [ ] ★ Guard: play for 20 minutes, then check that the game's frame rate and the phone's temperature are fine (see the camera duty cycle above)
- [ ] ★ vivo/iQOO: lock the app in recents, play, and check that the Guard is still running 30 minutes later

## Build it yourself

You need JDK 17 and the Android SDK (platform 35 and build tools). Android Studio includes both.

```bash
# 1. Put the third-party files in vendor/ (about 41 MB, downloaded once)
sh scripts/vendor.sh

# 2. Build (from the android/ folder)
cd android
./gradlew assembleRelease     # app/build/outputs/apk/release/app-release.apk
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
```

Notes:

- On a drive mounted `noexec`, run `sh gradlew …` instead of `./gradlew …`.
- If the Android SDK is not found, create `android/local.properties` with `sdk.dir=/path/to/Android/Sdk`.

The build copies the web app into the APK and rewrites its CDN links to the bundled copies. It fails if any outside link is left, so a release never depends on the internet by accident. The version number comes from `APP_VERSION` in `js/config.js`.

**Signing.** Release builds are signed with the key named in `android/keystore.properties`:

```properties
storeFile=/absolute/path/to/cooldown-release.jks
storePassword=…
keyAlias=cooldown
keyPassword=…
```

That file and the key are kept out of git. Without them, the release build is signed with the local debug key. Android only installs an update over an existing copy when both are signed with the same key, so keep the release key safe and backed up.

**Debug build.** The debug build installs next to the release one, as `app.cooldown.coach.debug`. You can inspect its pages from Chrome on a computer at `chrome://inspect`.

## Known limits

- The face model runs in the WebView on the GPU, the same as in Chrome. The Guard runs it natively on the GPU and moves it to the CPU if the GPU fails to load it or fails on 3 frames in a row. Moving both to the iQOO 16's NPU (LiteRT) is the next step for the native build.
- The release APK is for 64-bit phones only (arm64-v8a). That keeps the download smaller. The debug build also runs on x86_64 emulators.
- The Guard's StrainNet v0 learned from simulated sessions; see [../ml/README.md](../ml/README.md).
- Speed depends on the phone's GPU and on Android System WebView being up to date (Play Store → Android System WebView → Update).
- Read-aloud needs a Text-to-Speech voice on the phone. Without one, the app says so.
