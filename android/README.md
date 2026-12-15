# Cooldown for Android

The Cooldown app as an Android APK. It runs the same app as the website, inside a small native shell written in plain Java with no third-party libraries.

Everything the app needs is inside the APK:

- the screens;
- Bootstrap and its icons;
- the fonts;
- MediaPipe's face library (tasks-vision 0.10.17);
- the face model.

So it works with **no internet from the very first launch**. The internet is used only for the optional AI coach, which downloads a model when you turn it on.

| | |
|---|---|
| Package | `app.cooldown.coach` (version 1.2.1, code 10201) |
| Android | 8.0 or newer (API 26+), targets Android 14 |
| Size | about 23 MB |
| Needs | a front camera; an up-to-date **Android System WebView** (it runs the face model on the GPU through WebGL 2) |

## Install it on a phone

1. Download [Cooldown-1.2.1.apk](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/download/v1.2.1/Cooldown-1.2.1.apk) on the phone (from the [latest release](https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/latest)), or copy it over from a computer.
2. Open the file. If Android asks, allow **Install unknown apps** for the app you opened it with (Files or Chrome).
3. If Play Protect says the developer is unknown, tap **More details → Install anyway**. The APK is signed with the team's own key and is not on the Play Store yet.
4. Open **Cooldown**, tap **Get started**, then **Allow the front camera**, and choose **While using the app** when Android asks.

From a computer, with USB debugging on:

```bash
adb install -r Cooldown-1.2.1.apk
```

## Permissions

| Permission | Why | When it is asked |
|---|---|---|
| Camera | Face tracking: blinks, distance and neck angle. Frames are read in memory and dropped; nothing is recorded. | At setup, or when you start a session |
| Microphone | Breath Balloon only (it listens to how long you can hold an "aaah") | The first time you play Breath Balloon |
| Vibration | Haptics in the games | Never (no prompt) |
| Internet | Only the optional AI coach download | Never (no prompt) |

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

The camera pauses when the app goes to the background and comes back by itself when you return.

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

## Build it yourself

You need JDK 17 and the Android SDK (platform 35 and build tools). Android Studio includes both.

```bash
# 1. Put the third-party files in vendor/ (about 24 MB, downloaded once)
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

- The face model runs in the WebView on the GPU, the same as in Chrome. Moving it to the iQOO 16's NPU (LiteRT) is the next step for the native build.
- Speed depends on the phone's GPU and on Android System WebView being up to date (Play Store → Android System WebView → Update).
- Read-aloud needs a Text-to-Speech voice on the phone. Without one, the app says so.
