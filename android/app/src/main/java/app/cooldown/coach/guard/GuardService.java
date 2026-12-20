package app.cooldown.coach.guard;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Debug;
import android.os.SystemClock;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;
import android.view.OrientationEventListener;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import app.cooldown.coach.MainActivity;
import app.cooldown.coach.R;

/**
 * The Guard. While one of the player's chosen apps is on screen it watches with the front camera, measures
 * blinks, distance and neck angle once a second, asks StrainNet how strained the player is, and lets the nudge
 * policy pick how to suggest a break. It also keeps each app's time limit. It runs as a foreground service
 * with a notification, so the player always knows it is on, and it uses the camera only while a chosen app is open.
 */
public final class GuardService extends Service implements FrontCamera.Listener, SensorEventListener {
    static final String TAG = "CooldownGuard";
    public static final String ACTION_START = "app.cooldown.guard.START";
    public static final String ACTION_STOP = "app.cooldown.guard.STOP";
    public static final String ACTION_PAUSE = "app.cooldown.guard.PAUSE";
    public static final String ACTION_RESUME = "app.cooldown.guard.RESUME";
    public static final String ACTION_RELOAD = "app.cooldown.guard.RELOAD";
    public static final String ACTION_LABEL = "app.cooldown.guard.LABEL";
    /** For demos: shows the break card 10 seconds after a watched app is next on screen. Never trains the policy. */
    public static final String ACTION_DEMO = "app.cooldown.guard.DEMO";
    /** For field tests: puts a numbered marker in the test log (from the notification). */
    public static final String ACTION_MARK = "app.cooldown.guard.MARK";
    public static final String ACTION_CHECK = "app.cooldown.guard.CHECK";
    public static final String ACTION_PERF = "app.cooldown.guard.PERF", ACTION_PERF_STOP = "app.cooldown.guard.PERF_STOP";
    /** Logcat tag for the game test's phase changes, which the computer-side frame-rate recorder follows. */
    static final String PERF_TAG = "CooldownPerf";
    public static final String EXTRA_VALUE = "value";
    public static final String WEIGHTS = "guard/strainnet_v0.txt";
    private static final int NOTE_ID = 41, CHECKIN_ID = 42, PERF_ID = 43;
    private static final String CH_GUARD = "guard", CH_CHECKIN = "checkin";
    private static final int BREAK_SECONDS = 20;
    private static final long[] BREAK_DONE_BUZZ = {0, 70, 110, 70};
    private static final int[] ROTATION_TRIES = {0, 180, 90, 270};

    private static volatile GuardService instance;

    public static GuardService instance() {
        return instance;
    }

    /** One app the player asked the Guard to watch. cat: 0 game, 1 social, 2 video, 3 other. */
    static final class Watched {
        String pkg, label;
        int cat = 3;
        int limit; // minutes a day; 0 = no limit
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private HandlerThread camThread;
    private Handler cam;
    private GuardStore store;
    private ForegroundApp fg;
    private FrontCamera camera;
    private FaceReader face;
    private Overlay overlay;
    private SignalEngine engine;
    private StrainNet net;
    private NudgePolicy policy;
    private final Random rnd = new Random();
    private SensorManager sensors;
    private OrientationEventListener orientation;
    private PowerManager power;
    private KeyguardManager keyguard;
    private Vibrator vibrator;

    // Settings
    private final Map<String, Watched> apps = new HashMap<>();
    private String mode = "balanced";
    private boolean liveChip = true, warmFilter = true, closeWarn = true;
    private long pausedUntil;
    private int rotationOffset = -1; // which of ROTATION_TRIES found a face; -1 = still searching
    private SignalEngine.Profile profile = new SignalEngine.Profile();
    private double profileFNorm;
    // The accuracy check, while it runs; and the distance scale the last one set (0: none yet).
    private volatile AccuracyCheck check;
    // Where the neck's zero comes from: "check" (the accuracy check's eye-level hold), "calibration" (the in-app
    // calibration, when it was held upright) or "level" (none: 0 is a level head).
    private String neckZeroFrom = "level";
    private double[] profileCal = {0, 0}; // the in-app calibration's own pitch0 and tilt0, for the log
    // Started only to run the accuracy check, with the Guard off: it watches no app and stops when the check ends.
    private boolean checkOnly;
    // The game performance test, when one is running. perfOnly: the test started the Guard, so it stops it again.
    private volatile PerfTest perf;
    private boolean perfOnly;
    private int perfPhase = -1, perfSamplePhase = -1;
    private long perfLastSample, perfCpu0;
    private volatile int framesSeen;
    private int perfFrames0, battVoltage;
    private boolean battPlugged;
    private double distScale;
    private volatile int frameLong = 640; // the camera frame's long side, in pixels

    // Written by the camera thread, read by the main thread
    private volatile double tilt = Double.NaN;
    private volatile int deviceDeg;
    private volatile long eyesAwaySince; // 0 = eyes on the screen
    private volatile long lastFrameAt;
    private volatile double luma = Double.NaN;
    private volatile String cameraTrouble;
    private int rotationTry;
    private long noFaceSince;
    private final SignalEngine.Frame frame = new SignalEngine.Frame();

    // The session: one stretch of a watched app
    private Watched current;
    private long sessionStart, lastTick, awaySince, todayBaseAt, lastCurveAt;
    private double todayBase;
    private double[] pred = {Double.NaN, Double.NaN, Double.NaN, Double.NaN};
    private double[] hidden;
    private JSONArray curve;
    private double peakEye, peakNeck, peakFatigue;
    private int sessionNudges, sessionBreaks;
    private final SignalEngine.Totals second = new SignalEngine.Totals();
    private JSONObject day;
    private String dayName;
    private long lastFlush, lastNote, lastBatteryCheck, dutyStart;
    private boolean lowBattery, hot;

    // Nudges
    private long lastNudgeAt, snoozeUntil, lastCloseWarnAt, lastLimitAt, pendingAt;
    private int pendingCtx = -1, pendingAction;
    private int breakLeft = -1; // seconds left on the break screen, -1 with no break
    private BreakTimer breakTimer;
    private boolean breakForNudge;
    private long demoAt;

    private boolean started;

    // The test log (off unless the player turns it on; see TestLog)
    private int marks, fgNull, fgOther, fgWatched, ticks, faceErrors;
    // The face model runs on the GPU unless it failed there once; then on the CPU until the service restarts.
    private boolean gpuBroken;
    private int gpuFails;
    private long lastHealth, lastBatteryRead, lastCpuMs, tickLagMax, lastFaceErrorLog;
    private boolean lastTickScreen;
    private String lastGov = "", effMode = "balanced";
    private boolean lastWant, lastWarm;
    private int lastThermal, battLevel = -1, battStatus = -1, battTempDeci, battCurrent;
    private long secBlinks, secPartials;
    private String breakFrom = "";
    // Counted on the camera thread under synchronized (this), read and reset once a second
    private int statFrames, statFaces;
    private long statInferNs, statConvertNs;
    // This second's lowest and highest blink score, to check blink detection on each phone.
    private double statBlinkMin = Double.NaN, statBlinkMax = Double.NaN;
    private volatile int lastRotation = -1;
    private volatile double lastPitch = Double.NaN, lastYaw = Double.NaN, lastGaze = Double.NaN;
    private volatile boolean cameraLogged;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        store = new GuardStore(this);
        fg = new ForegroundApp(this);
        overlay = new Overlay(this);
        power = getSystemService(PowerManager.class);
        keyguard = getSystemService(KeyguardManager.class);
        vibrator = getSystemService(Vibrator.class);
        sensors = getSystemService(SensorManager.class);
        camThread = new HandlerThread("guard-camera");
        camThread.start();
        cam = new Handler(camThread.getLooper());
        camera = new FrontCamera(this, cam, this);
        net = loadNet(this, store);
        policy = NudgePolicy.fromText(store.text("policy"));
        loadSettings();
        engine = newEngine(profile);
        dayName = GuardStore.today();
        day = store.dayFile(dayName);
        store.prune();
        channels();
        Sensor acc = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        if (acc != null) sensors.registerListener(this, acc, SensorManager.SENSOR_DELAY_NORMAL, cam);
        orientation = new OrientationEventListener(this) {
            @Override
            public void onOrientationChanged(int deg) {
                if (deg != ORIENTATION_UNKNOWN) deviceDeg = ((deg + 45) / 90 * 90) % 360;
            }
        };
        if (orientation.canDetectOrientation()) orientation.enable();
    }

    public static StrainNet loadNet(Context c, GuardStore store) {
        try (InputStream in = c.getAssets().open(WEIGHTS)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            StrainNet n = StrainNet.parse(out.toString(StandardCharsets.UTF_8.name()));
            n.loadPersonal(store.text("strain_personal"));
            return n;
        } catch (IOException | RuntimeException e) {
            throw new IllegalStateException("StrainNet weights missing", e);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (action == null) action = ACTION_START;
        boolean fresh = !started;
        if (!started && ACTION_STOP.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!started) {
            if (!goForeground()) {
                stopSelf();
                return START_NOT_STICKY;
            }
            started = true;
            dutyStart = System.currentTimeMillis();
            main.post(tick);
            TestLog.device(this);
            TestLog.exitReasons(this);
            logSettings("service_start");
        }
        switch (action) {
            case ACTION_STOP:
                TestLog.event("stop");
                stop();
                break;
            case ACTION_PAUSE:
                TestLog.event("pause", "min", 30);
                pausedUntil = System.currentTimeMillis() + 30 * 60_000L;
                saveSetting("pausedUntil", pausedUntil);
                endSession(System.currentTimeMillis(), "paused");
                note();
                break;
            case ACTION_RESUME:
                TestLog.event("resume");
                pausedUntil = 0;
                saveSetting("pausedUntil", 0);
                note();
                break;
            case ACTION_RELOAD:
                loadSettings();
                logSettings("settings");
                note();
                break;
            case ACTION_DEMO:
                TestLog.event("demo_armed");
                demoAt = -1; // armed: set to a time once a watched app is on screen
                break;
            case ACTION_START:
                checkOnly = false; // the Guard proper, even if a check-only run is on
                perfOnly = false;
                break;
            case ACTION_PERF:
                if (fresh) perfOnly = true;
                if (!startPerf() && perfOnly) stop();
                break;
            case ACTION_PERF_STOP:
                endPerf("stopped");
                break;
            case ACTION_CHECK:
                if (fresh) checkOnly = true;
                if (!startCheck() && checkOnly) stop();
                break;
            case ACTION_MARK:
                marks++;
                TestLog.event("mark", "n", marks, "pkg", current == null ? null : current.pkg);
                vibrate(new long[]{0, 30});
                note();
                break;
            case ACTION_LABEL:
                label("eye", intent.getDoubleExtra(EXTRA_VALUE, 50));
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm != null) nm.cancel(CHECKIN_ID);
                break;
            default:
        }
        return START_NOT_STICKY;
    }

    private boolean goForeground() {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return false;
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA);
            else startForeground(NOTE_ID, notification());
            return true;
        } catch (RuntimeException e) {
            Log.w(TAG, "startForeground", e);
            return false;
        }
    }

    public void stop() {
        endSession(System.currentTimeMillis(), "stop");
        flushDay();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        instance = null;
        main.removeCallbacksAndMessages(null);
        if (current != null) endSession(System.currentTimeMillis(), "destroy");
        flushDay();
        TestLog.event("destroy");
        TestLog.flush();
        check = null;
        if (perf != null) {
            TestLog.event("perf_end", "why", "guard_stopped");
            Log.i(PERF_TAG, "end why=guard_stopped");
            perf = null;
        }
        overlay.hideAll();
        if (sensors != null) sensors.unregisterListener(this);
        if (orientation != null) orientation.disable();
        cam.post(() -> {
            camera.close();
            if (face != null) face.close();
            face = null;
        });
        camThread.quitSafely();
        super.onDestroy();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // The player swiped Cooldown away in recent apps. Some phones then end the whole process.
        TestLog.event("task_removed");
        TestLog.flush();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onTrimMemory(int level) {
        TestLog.event("trim_memory", "level", level);
        super.onTrimMemory(level);
    }

    @Override
    public void onLowMemory() {
        TestLog.event("low_memory");
        super.onLowMemory();
    }

    // ---------- settings ----------

    private void loadSettings() {
        JSONObject s = store.settings();
        TestLog.init(this, s.optBoolean("testLog", false));
        apps.clear();
        JSONArray list = s.optJSONArray("apps");
        if (list != null) {
            for (int i = 0; i < list.length(); i++) {
                JSONObject a = list.optJSONObject(i);
                if (a == null || a.optString("pkg").isEmpty()) continue;
                Watched w = new Watched();
                w.pkg = a.optString("pkg");
                w.label = a.optString("label", w.pkg);
                w.cat = Math.max(0, Math.min(3, a.optInt("cat", 3)));
                w.limit = Math.max(0, a.optInt("limit", 0));
                apps.put(w.pkg, w);
            }
        }
        mode = s.optString("mode", "balanced");
        liveChip = s.optBoolean("chip", true);
        warmFilter = s.optBoolean("warm", true);
        closeWarn = s.optBoolean("closeWarn", true);
        pausedUntil = s.optLong("pausedUntil", 0);
        rotationOffset = s.optInt("rotOffset", -1);
        distScale = s.optDouble("distScale", 0);
        if (Double.isNaN(distScale) || distScale < AccuracyCheck.SCALE_MIN || distScale > AccuracyCheck.SCALE_MAX) distScale = 0;
        JSONObject lastCheck = s.optJSONObject("check");
        if (distScale > 0 && !s.has("distScaleT") && lastCheck != null
                && !AccuracyCheck.consistent(lastCheck.optDouble("far", Double.NaN), lastCheck.optDouble("near", Double.NaN))) {
            // A scale from the first check build, which trusted the 30 cm hold alone; its own 20 cm hold disagreed.
            distScale = 0;
        }
        double neckZero = s.optDouble("neckZero", Double.NaN);
        JSONObject p = s.optJSONObject("profile");
        SignalEngine.Profile np = new SignalEngine.Profile();
        if (p != null) {
            np.pitch0 = p.optDouble("pitch0", 0);
            np.tilt0 = p.optDouble("tilt0", 0);
            np.blinkOpen = p.optDouble("blinkOpen", 0.1);
            np.blinkBase = p.optDouble("blinkBase", 15);
            np.minDistanceCm = p.optDouble("minDistanceCm", 30);
            np.neckDeg = p.optDouble("neckDeg", 30);
            profileFNorm = p.optDouble("fNorm", 0);
            if (Double.isNaN(profileFNorm)) profileFNorm = 0;
        }
        profileCal = new double[]{np.pitch0, np.tilt0};
        // The neck reading is the head's bend against the world: face pitch to the camera plus the phone's lean, less
        // the reading of a level head. The accuracy check's eye-level hold gives that zero. The in-app calibration
        // gives it only if it was held upright at eye level, as it asks; held lower, its zero is a bent neck, which
        // would read as 0 degrees, so a level head (0) is used instead.
        if (!Double.isNaN(neckZero)) {
            np.pitch0 = neckZero;
            np.tilt0 = 0;
            neckZeroFrom = "check";
        } else if (Math.abs(np.pitch0 + np.tilt0) <= CAL_UPRIGHT_DEG) {
            neckZeroFrom = "calibration";
        } else {
            np.pitch0 = 0;
            np.tilt0 = 0;
            neckZeroFrom = "level";
        }
        boolean changed = engine == null || np.blinkOpen != profile.blinkOpen || np.pitch0 != profile.pitch0
                || np.tilt0 != profile.tilt0 || np.minDistanceCm != profile.minDistanceCm || np.neckDeg != profile.neckDeg;
        profile = np;
        if (changed && engine != null) {
            SignalEngine e = newEngine(profile);
            synchronized (this) {
                engine = e;
            }
        }
        if (current != null && !apps.containsKey(current.pkg)) endSession(System.currentTimeMillis(), "unwatched");
        else if (current != null) current = apps.get(current.pkg); // a new limit or category applies at once
        if (!liveChip) overlay.liveOff();
    }

    private void saveSetting(String key, Object value) {
        JSONObject s = store.settings();
        try {
            s.put(key, value);
        } catch (JSONException ignored) {
        }
        store.saveSettings(s);
    }

    // ---------- the once-a-second loop ----------

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            try {
                step();
            } catch (RuntimeException e) {
                Log.e(TAG, "tick", e);
                TestLog.event("error", "where", "tick", "error", String.valueOf(e), "stack", TestLog.stack(e));
            }
            main.postDelayed(this, 1000);
        }
    };

    private void step() {
        long now = System.currentTimeMillis();
        String today = GuardStore.today();
        if (!today.equals(dayName)) {
            flushDay();
            dayName = today;
            day = store.dayFile(today);
            todayBaseAt = 0;
        }
        if (check != null) {
            checkTick(now);
            lastTick = now;
            return;
        }
        if (checkOnly) {
            // The check is over and its result is on screen: wait for Done, watching nothing.
            cam.post(camera::close);
            lastTick = now;
            return;
        }
        boolean paused = pausedUntil > now;
        if (!paused && pausedUntil != 0) {
            pausedUntil = 0;
            saveSetting("pausedUntil", 0);
        }
        PerfTest pt = perf;
        if (pt != null) paused = false; // the game test was asked for: it runs through a pause
        boolean screen = power.isInteractive() && !keyguard.isKeyguardLocked();
        String pkg = !paused && screen && ForegroundApp.allowed(this) ? fg.poll() : null;
        Watched app = pkg == null ? null : apps.get(pkg);
        boolean perfOff = false;
        if (pt != null) {
            int ph = pt.phase(now);
            perfTick(now, pt, ph, screen && app != null);
            // In the warm-up and the off phases the Guard is off: camera, face model and live chip.
            perfOff = perf != null && ph != PerfTest.ON;
            if (perfOff) app = null;
        }
        // Loop delay counts only between two ticks with the screen on: with it off, Android is free to hold the loop.
        if (lastTick > 0 && screen && lastTickScreen) tickLagMax = Math.max(tickLagMax, now - lastTick - 1000);
        lastTickScreen = screen;
        ticks++;
        if (!paused && screen) {
            if (pkg == null) fgNull++;
            else if (app != null) fgWatched++;
            else fgOther++; // never which app: only the player's chosen apps are named in the log
        }
        if (app == null) {
            // Cooldown itself may want the camera for its games: let go of it at once.
            // Leaving the watched app or turning the screen off during a break is the break itself, so the timer
            // keeps running; the session ends for a dark screen only once the break is over.
            if (breakLeft >= 0 && !paused && current != null) breakStep(now, true);
            away(now, paused || perfOff || (!screen && breakLeft < 0));
        } else {
            awaySince = 0;
            if (current == null || !current.pkg.equals(app.pkg)) {
                if (current != null) endSession(now, "switch");
                startSession(app, now);
            }
            inSession(now);
        }
        lastTick = now;
        if (TestLog.enabled() && now - lastHealth >= 60_000) health(now);
        if (now - lastNote > 15_000) note();
        if (now - lastFlush > 30_000) flushDay();
    }

    private void away(long now, boolean screenOffOrPaused) {
        // Out of the watched apps the camera is switched off at once, not just paused, so Android's camera dot goes
        // out too and Cooldown's own games can have the camera. Coming back opens it again in about a second.
        cam.post(camera::close);
        overlay.liveOff();
        overlay.warm(false);
        lastWarm = false;
        if (current == null) return;
        if (overlay.cardShowing()) overlay.hideCard();
        if (awaySince == 0) awaySince = now;
        // Leaving the app for half a minute after a nudge counts as taking the break.
        if (pendingCtx >= 0 && now - awaySince >= 30_000) resolveNudge(true, false, "left_app");
        if (screenOffOrPaused) endSession(now, "screen_off_or_paused");
        else if (now - awaySince >= 60_000) endSession(now, "away_60s");
    }

    private void startSession(Watched app, long now) {
        current = app;
        sessionStart = now;
        lastCurveAt = now;
        curve = new JSONArray();
        peakEye = peakNeck = peakFatigue = 0;
        sessionNudges = sessionBreaks = 0;
        pred = new double[]{Double.NaN, Double.NaN, Double.NaN, Double.NaN};
        synchronized (this) {
            engine.reset();
        }
        net.reset();
        todayBaseAt = 0;
        dutyStart = now;
        JSONObject a = appDay(app);
        inc(a, "sessions", 1);
        cameraLogged = false;
        TestLog.event("session_start", "sid", sessionStart, "pkg", app.pkg, "label", app.label, "cat", app.cat, "limit", app.limit,
                "rotOffset", rotationOffset);
        Log.i(TAG, "Session start: " + app.pkg);
    }

    private void endSession(long now, String why) {
        if (current == null) return;
        Watched app = current;
        if (pendingCtx >= 0) resolveNudge(false, false, "session_end");
        if (breakLeft >= 0) {
            TestLog.event("break_end", "from", breakFrom, "done", false, "left", breakLeft, "why", "session_end",
                    "waitSec", breakTimer == null ? 0 : breakTimer.waitSec(), "outSec", breakTimer == null ? 0 : breakTimer.outSec());
            breakLeft = -1;
            breakTimer = null;
            overlay.hideBreak();
        }
        long end = awaySince > 0 ? awaySince : now;
        double minutes = Math.max(0, (end - sessionStart) / 60_000.0);
        try {
            JSONObject s = new JSONObject()
                    .put("pkg", app.pkg).put("label", app.label).put("cat", app.cat)
                    .put("start", sessionStart).put("end", end).put("min", round1(minutes))
                    .put("peakEye", Math.round(peakEye)).put("peakNeck", Math.round(peakNeck)).put("peakFatigue", Math.round(peakFatigue))
                    .put("nudges", sessionNudges).put("breaks", sessionBreaks).put("curve", curve);
            JSONArray list = day.optJSONArray("sessions");
            if (list == null) day.put("sessions", list = new JSONArray());
            list.put(s);
            while (list.length() > 40) list.remove(0);
            if (minutes >= 5 && hidden != null) {
                JSONObject last = new JSONObject().put("pkg", app.pkg).put("label", app.label).put("end", end)
                        .put("min", round1(minutes)).put("hidden", new JSONArray(hidden))
                        .put("eye", round1(pred[StrainNet.EYE])).put("fatigue", round1(pred[StrainNet.FATIGUE]));
                store.saveText("last_session", last.toString());
                if (minutes >= 10) checkIn(app, minutes);
            }
        } catch (JSONException e) {
            Log.w(TAG, "session", e);
        }
        current = null;
        awaySince = 0;
        overlay.hideAll();
        cameraWant(false, 10);
        cam.post(camera::close);
        flushDay();
        TestLog.event("session_end", "sid", sessionStart, "pkg", app.pkg, "why", why, "min", minutes, "peakEye", peakEye, "peakNeck", peakNeck,
                "peakFatigue", peakFatigue, "nudges", sessionNudges, "breaks", sessionBreaks);
        Log.i(TAG, "Session end: " + app.pkg + " " + round1(minutes) + " min (" + why + ")");
    }

    private void inSession(long now) {
        Watched app = current;
        double dt = lastTick == 0 ? 1 : Math.max(0.2, Math.min(5, (now - lastTick) / 1000.0));
        double minutesOn = (now - sessionStart) / 60_000.0;
        if (todayBaseAt == 0 || now - todayBaseAt > 60_000) refreshToday(now);
        double minutesToday = todayBase + (now - todayBaseAt) / 60_000.0;
        int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
        boolean night = hour >= 23 || hour < 5;

        govern(now);

        SignalEngine.Row row;
        synchronized (this) {
            row = engine.row(now, minutesOn);
            engine.drain(second);
        }
        JSONObject a = appDay(app);
        addTotals(a, second);
        secBlinks = second.blinks;
        secPartials = second.partials;
        second.clear();
        if (night) inc(a, "lateMin", dt / 60);

        net.update(StrainNet.signals(row, profile.blinkBase, profile.minDistanceCm), dt);
        pred = net.predict(minutesOn, hour, app.cat);
        hidden = net.hidden();
        double strain = Math.max(pred[StrainNet.EYE], Math.max(pred[StrainNet.NECK], pred[StrainNet.FATIGUE]));
        peakEye = Math.max(peakEye, pred[StrainNet.EYE]);
        peakNeck = Math.max(peakNeck, pred[StrainNet.NECK]);
        peakFatigue = Math.max(peakFatigue, pred[StrainNet.FATIGUE]);
        if (TestLog.enabled()) logRow(now, row, minutesOn, minutesToday);
        if (row.frames > 0) {
            inc(a, "strainSum", strain);
            inc(a, "strainN", 1);
            max(a, "peak", strain);
        }
        if (now - lastCurveAt >= 60_000) {
            lastCurveAt = now;
            JSONArray pt = new JSONArray();
            for (double v : pred) pt.put(Math.round(v));
            curve.put(pt);
            while (curve.length() > 180) curve.remove(0);
        }

        boolean warm = warmFilter && (hour >= 22 || hour < 6);
        if (warm != lastWarm) {
            lastWarm = warm;
            TestLog.event("warm", "on", warm);
        }
        overlay.warm(warm);

        if (perf != null) {
            // The game test measures the Guard's running cost; nudges and breaks would stop the game it is measuring.
            if (liveChip) overlay.live(liveText(app, row, minutesToday), strainColor(strain));
            return;
        }
        if (breakLeft >= 0) {
            breakStep(now, false);
            return;
        }
        if (pendingCtx >= 0) {
            long away = eyesAwaySince;
            if (camera.isStreaming() && away > 0 && now - away >= 20_000) resolveNudge(true, false, "eyes_away");
            else if (now - pendingAt > 180_000) resolveNudge(false, false, "timeout");
        }
        if (demoAt == -1) demoAt = now + 10_000;
        if (demoAt > 0 && now >= demoAt && !overlay.cardShowing()) {
            demoAt = 0;
            TestLog.event("demo_card");
            overlay.card("Time for a short break", reason(row) + " Looking far away for " + BREAK_SECONDS
                            + " seconds lets your eyes relax and blink again.",
                    "Take a " + BREAK_SECONDS + "-second break", () -> startBreak(false, "demo"),
                    "5 more minutes", () -> {
                        TestLog.event("demo_choice", "choice", "snooze");
                        overlay.hideCard();
                    }, null, null);
            return;
        }
        nudges(now, app, row, minutesToday, minutesOn, strain, night);

        if (liveChip) overlay.live(liveText(app, row, minutesToday), strainColor(strain));
    }

    private void refreshToday(long now) {
        Set<String> pkgs = new HashSet<>(apps.keySet());
        Map<String, Double> m = fg.minutesToday(pkgs);
        for (Watched w : apps.values()) {
            Double v = m.get(w.pkg);
            if (v != null) put(appDay(w), "min", round1(v));
        }
        Double v = current == null ? null : m.get(current.pkg);
        todayBase = v == null ? 0 : v;
        todayBaseAt = now;
    }

    // ---------- nudges ----------

    private void nudges(long now, Watched app, SignalEngine.Row row, double minutesToday, double minutesOn, double strain, boolean night) {
        if (overlay.cardShowing()) return;
        // 1. The player's own time limit for this app.
        if (app.limit > 0 && minutesToday >= app.limit && now >= snoozeUntil && now - lastLimitAt >= 10 * 60_000L) {
            lastLimitAt = now;
            inc(appDay(app), "limitHits", 1);
            TestLog.event("limit_card", "pkg", app.pkg, "minToday", minutesToday, "limit", app.limit);
            vibrate(new long[]{0, 60, 80, 60});
            overlay.card("Your " + app.limit + (app.limit == 1 ? " minute" : " minutes") + " on " + app.label
                            + (app.limit == 1 ? " is up" : " are up"),
                    "You have used " + app.label + " for " + Math.round(minutesToday) + " minutes today. "
                            + "You set this limit yourself. A short break now helps your eyes and neck more than a long one later.",
                    "Close " + app.label, () -> {
                        TestLog.event("limit_choice", "choice", "close");
                        overlay.hideCard();
                        inc(appDay(app), "closedByLimit", 1);
                        goHome();
                    },
                    "Take a " + BREAK_SECONDS + "-second break", () -> {
                        TestLog.event("limit_choice", "choice", "break");
                        startBreak(false, "limit");
                    },
                    "5 more minutes", () -> {
                        TestLog.event("limit_choice", "choice", "snooze");
                        overlay.hideCard();
                        snoozeUntil = System.currentTimeMillis() + 5 * 60_000L;
                        lastLimitAt = 0;
                    });
            return;
        }
        // 2. Too close: right away, as a protective warning.
        if (closeWarn && !Double.isNaN(row.nearPct) && row.nearPct >= 60 && row.faceSec >= 10
                && now - lastCloseWarnAt >= 3 * 60_000L) {
            lastCloseWarnAt = now;
            inc(appDay(app), "closeWarns", 1);
            TestLog.event("too_close", "dist", row.distanceCm, "nearPct", row.nearPct, "faceSec", row.faceSec);
            vibrate(new long[]{0, 40});
            overlay.alert("Too close: " + Math.round(row.distanceCm) + " cm. Hold the phone a little farther away.", Overlay.HOT, 6000);
            return;
        }
        // 3. A break, when StrainNet says one is due. The nudge policy picks how to ask.
        boolean due = minutesOn >= 5 && (pred[StrainNet.MINUTES] <= 2 || strain >= 70);
        if (!due || pendingCtx >= 0 || now < snoozeUntil || now - lastNudgeAt < 10 * 60_000L) return;
        boolean overLimit = app.limit > 0 && minutesToday >= app.limit;
        int ctx = NudgePolicy.context(app.cat == 0, strain, night, overLimit);
        int action = policy.choose(ctx, rnd);
        pendingCtx = ctx;
        pendingAction = action;
        pendingAt = now;
        lastNudgeAt = now;
        sessionNudges++;
        inc(appDay(app), "nudges", 1);
        String why = reason(row);
        TestLog.event("nudge", "action", NudgePolicy.NAMES[action], "ctx", ctx, "strain", strain,
                "eye", pred[StrainNet.EYE], "neck", pred[StrainNet.NECK], "fatigue", pred[StrainNet.FATIGUE],
                "minPred", pred[StrainNet.MINUTES], "minOn", minutesOn, "overLimit", overLimit, "night", night, "why", why);
        switch (action) {
            case NudgePolicy.VIBRATE:
                vibrate(new long[]{0, 120, 90, 120});
                break;
            case NudgePolicy.CHIP:
                overlay.alert(why + " Look far away for " + BREAK_SECONDS + " seconds.", Overlay.AMBER, 9000);
                break;
            case NudgePolicy.CHIP_VIBRATE:
                vibrate(new long[]{0, 120, 90, 120});
                overlay.alert(why + " Look far away for " + BREAK_SECONDS + " seconds.", Overlay.AMBER, 9000);
                break;
            default:
                overlay.card("Time for a short break", why + " Looking far away for " + BREAK_SECONDS
                                + " seconds lets your eyes relax and blink again.",
                        "Take a " + BREAK_SECONDS + "-second break", () -> startBreak(true, "nudge"),
                        "5 more minutes", () -> {
                            overlay.hideCard();
                            snoozeUntil = System.currentTimeMillis() + 5 * 60_000L;
                            resolveNudge(false, false, "snooze");
                        }, null, null);
        }
        Log.i(TAG, "Nudge " + NudgePolicy.NAMES[action] + " in context " + ctx);
    }

    /** Says which load is highest, in plain words with the measured number. */
    private String reason(SignalEngine.Row row) {
        double eye = pred[StrainNet.EYE], neck = pred[StrainNet.NECK], fat = pred[StrainNet.FATIGUE];
        if (neck >= eye && neck >= fat && !Double.isNaN(row.neckDeg))
            return "Your neck is bent about " + Math.round(row.neckDeg) + "°.";
        if (fat > eye && fat > neck) return "You are showing signs of tiredness.";
        if (!Double.isNaN(row.blinkPerMin)) return "You are blinking " + Math.round(row.blinkPerMin) + " times a minute, well below normal.";
        return "Your eyes have been working hard.";
    }

    private void resolveNudge(boolean taken, boolean viaBreak, String how) {
        if (pendingCtx < 0) return;
        TestLog.event("nudge_result", "action", NudgePolicy.NAMES[pendingAction], "ctx", pendingCtx, "taken", taken,
                "how", how, "afterSec", (System.currentTimeMillis() - pendingAt) / 1000.0);
        policy.reward(pendingCtx, pendingAction, taken);
        store.saveText("policy", policy.toText());
        if (taken && !viaBreak && current != null) {
            sessionBreaks++;
            inc(appDay(current), "breaks", 1);
        }
        Log.i(TAG, "Nudge " + NudgePolicy.NAMES[pendingAction] + (taken ? " worked" : " ignored"));
        pendingCtx = -1;
    }

    private void startBreak(boolean forNudge, String from) {
        overlay.hideCard();
        breakLeft = BREAK_SECONDS;
        breakTimer = new BreakTimer(BREAK_SECONDS);
        breakForNudge = forNudge;
        breakFrom = from;
        eyesAwaySince = 0;
        TestLog.event("break_start", "from", from);
        overlay.showBreak(BREAK_SECONDS, () -> {
            TestLog.event("break_end", "from", breakFrom, "done", false, "left", breakLeft, "why", "skip",
                    "waitSec", breakTimer == null ? 0 : breakTimer.waitSec(), "outSec", breakTimer == null ? 0 : breakTimer.outSec());
            breakLeft = -1;
            breakTimer = null;
            overlay.hideBreak();
            if (breakForNudge) resolveNudge(false, false, "break_skipped");
        });
    }

    /** outside: the watched app is not in front or the screen is off; that time counts as looking away. */
    private void breakStep(long now, boolean outside) {
        if (breakTimer == null) breakTimer = new BreakTimer(BREAK_SECONDS);
        boolean seeing = !outside && camera.isStreaming() && now - lastFrameAt < 2000;
        boolean eyesAway = !seeing || eyesAwaySince > 0; // without a camera, the timer simply runs
        breakTimer.step(lastTick > 0 ? now - lastTick : 1000, eyesAway, outside);
        breakLeft = breakTimer.left();
        overlay.breakTick(breakLeft, outside || eyesAway);
        if (!breakTimer.done()) return;
        TestLog.event("break_end", "from", breakFrom, "done", true, "waitSec", breakTimer.waitSec(),
                "outSec", breakTimer.outSec(), "camera", seeing);
        breakLeft = -1;
        breakTimer = null;
        overlay.breakDone();
        vibrate(BREAK_DONE_BUZZ); // the eyes are elsewhere, so the end of the break is felt, not seen
        sessionBreaks++;
        if (current != null) inc(appDay(current), "breaks", 1);
        if (breakForNudge) resolveNudge(true, true, "break_done");
        snoozeUntil = Math.max(snoozeUntil, now + 3 * 60_000L);
    }

    // ---------- the accuracy check ----------

    private SignalEngine newEngine(SignalEngine.Profile p) {
        SignalEngine e = new SignalEngine(p);
        e.blinkListener = (t, full) -> {
            AccuracyCheck c = check;
            if (c != null) c.blink(t, full);
        };
        return e;
    }

    /** Starts the guided accuracy check over whatever is on screen (normally Cooldown's Guard tab). */
    private boolean startCheck() {
        if (check != null) return true;
        if (!Overlay.allowed(this)) return false;
        long now = System.currentTimeMillis();
        endSession(now, "check");
        overlay.hideCard();
        overlay.liveOff();
        check = new AccuracyCheck();
        TestLog.event("check_start", "lensFocal", TestLog.clean(camera.focalPx()), "webFNorm", TestLog.clean(profileFNorm),
                "oldScale", distScale);
        cameraWant(true, 15);
        showCheckStep(null);
        return true;
    }

    // ---------- the game performance test ----------

    private boolean startPerf() {
        if (perf != null) return true;
        if (check != null || apps.isEmpty()) {
            TestLog.event("perf_refused", "why", check != null ? "check" : "no_apps");
            return false;
        }
        long now = System.currentTimeMillis();
        endSession(now, "perf");
        overlay.hideCard();
        readBattery(now);
        BatteryManager bm = getSystemService(BatteryManager.class);
        int counter = bm == null ? 0 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER); // µAh
        double cap = counter > 0 && battLevel > 5 ? counter / 1000.0 * 100 / battLevel : Double.NaN;
        perf = new PerfTest(now, cap);
        perfPhase = perfSamplePhase = -1;
        perfLastSample = 0;
        TestLog.event("perf_start", "mode", mode, "plugged", battPlugged, "level", battLevel, "capMah", TestLog.clean(cap),
                "apps", apps.size(), "chip", liveChip, "lengthsMs", new JSONArray(java.util.Arrays.asList(
                        PerfTest.LENGTHS[0], PerfTest.LENGTHS[1], PerfTest.LENGTHS[2], PerfTest.LENGTHS[3])));
        Log.i(PERF_TAG, "start t=" + now + " mode=" + mode);
        vibrate(new long[]{0, 60});
        note();
        return true;
    }

    private void perfTick(long now, PerfTest pt, int ph, boolean game) {
        if (ph != perfPhase) {
            perfPhase = ph;
            TestLog.event("perf_phase", "phase", PerfTest.NAMES[ph]);
            Log.i(PERF_TAG, "phase=" + PerfTest.NAMES[ph] + " t=" + now);
            note();
            if (ph == PerfTest.DONE) {
                finishPerf(pt);
                return;
            }
        }
        if (perfLastSample > 0 && now - perfLastSample < PerfTest.SAMPLE_MS - 300) return;
        long cpu = android.os.Process.getElapsedCpuTime();
        int frames = framesSeen;
        if (perfLastSample == 0) {
            perfLastSample = now;
            perfCpu0 = cpu;
            perfFrames0 = frames;
            perfSamplePhase = ph;
            return;
        }
        double cpuPct = 100.0 * (cpu - perfCpu0) / Math.max(1, now - perfLastSample);
        readBattery(now);
        int thermal = Build.VERSION.SDK_INT >= 29 ? power.getCurrentThermalStatus() : 0;
        double headroom = Build.VERSION.SDK_INT >= 30 ? power.getThermalHeadroom(0) : Double.NaN;
        boolean counted = pt.add(now, perfSamplePhase, game, battPlugged, battCurrent, battVoltage, cpuPct,
                battTempDeci / 10.0, thermal, headroom);
        TestLog.event("perf_sample", "ph", PerfTest.NAMES[ph], "ok", counted, "game", game, "cur", battCurrent,
                "mv", battVoltage, "plug", battPlugged, "cpu", Math.round(cpuPct * 10) / 10.0, "bt", battTempDeci / 10.0,
                "th", thermal, "hr", TestLog.clean(headroom), "cam", camera.isStreaming(), "fr", frames - perfFrames0);
        perfLastSample = now;
        perfCpu0 = cpu;
        perfFrames0 = frames;
        perfSamplePhase = ph;
    }

    private void finishPerf(PerfTest pt) {
        perf = null;
        PerfTest.Stats on = pt.stats(1), off = pt.stats(0);
        boolean valid = pt.batteryValid();
        try {
            JSONObject r = new JSONObject().put("t", System.currentTimeMillis()).put("mode", mode)
                    .put("plugged", pt.anyPlugged()).put("batteryOk", valid).put("capMah", TestLog.clean(pt.capacityMah))
                    .put("on", perfStats(on)).put("off", perfStats(off))
                    .put("extraMa", TestLog.clean(pt.extraMa())).put("extraMaSe", TestLog.clean(pt.extraMaSe()))
                    .put("extraPct", TestLog.clean(pt.extraPct()))
                    .put("extraPerHourPct", TestLog.clean(pt.extraBatteryPerHourPct()));
            JSONObject s = store.settings();
            s.put("perf", r);
            store.saveSettings(s);
            TestLog.record("perf_result", r);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                Intent open = new Intent(this, MainActivity.class).putExtra("route", "guard")
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                String text = valid ? String.format(Locale.US, "With the Guard on, the game drew %+.0f mA (%+.0f%%). Open Cooldown for the rest.",
                        pt.extraMa(), pt.extraPct())
                        : on.n == 0 || off.n == 0 ? "No game was on screen long enough to compare. Open Cooldown for details."
                        : "Done. Battery figures need the phone unplugged; open Cooldown for the rest.";
                nm.notify(PERF_ID, new Notification.Builder(this, CH_GUARD).setSmallIcon(R.drawable.ic_guard)
                        .setContentTitle("Game test done").setContentText(text)
                        .setStyle(new Notification.BigTextStyle().bigText(text))
                        .setContentIntent(PendingIntent.getActivity(this, 5, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
                        .setAutoCancel(true).build());
            }
        } catch (JSONException e) {
            Log.w(TAG, "perf", e);
        }
        Log.i(PERF_TAG, "end why=done");
        vibrate(new long[]{0, 60, 100, 60, 100, 60});
        if (perfOnly) stop();
        else note();
    }

    private static JSONObject perfStats(PerfTest.Stats s) throws JSONException {
        return new JSONObject().put("n", s.n).put("ma", TestLog.clean(s.ma)).put("maSe", TestLog.clean(s.maSe))
                .put("mw", TestLog.clean(s.mw)).put("cpu", TestLog.clean(s.cpu)).put("temp", TestLog.clean(s.temp))
                .put("tempEnd", TestLog.clean(s.tempEnd)).put("thermalMax", s.thermalMax).put("headroomMax", TestLog.clean(s.headroomMax));
    }

    private void endPerf(String why) {
        if (perf == null) return;
        perf = null;
        TestLog.event("perf_end", "why", why);
        Log.i(PERF_TAG, "end why=" + why);
        if (perfOnly) stop();
        else note();
    }

    private void checkTick(long now) {
        AccuracyCheck c = check;
        boolean screen = power.isInteractive() && !keyguard.isKeyguardLocked();
        if (!screen) {
            endCheck("screen_off");
            return;
        }
        cameraWant(true, 15);
        if (!c.capturing()) return;
        int before = c.step();
        boolean advanced = c.finishIfDue(now);
        double[] st = c.lastStats;
        if (advanced || !c.capturing()) {
            TestLog.event(advanced ? "check_step" : "check_retry", "step", before, "why", advanced ? null : c.lastFail,
                    "n", (int) st[0], "p10", TestLog.clean(st[1]), "p50", TestLog.clean(st[2]), "p90", TestLog.clean(st[3]),
                    "far", TestLog.clean(c.far), "near", TestLog.clean(c.near), "neckUp", TestLog.clean(c.neckUp),
                    "neckDown", TestLog.clean(c.neckDown));
        }
        if (advanced) {
            vibrate(new long[]{0, 40, 90, 40});
            if (c.step() == AccuracyCheck.DONE) finishCheck();
            else showCheckStep(null);
        } else if (!c.capturing()) {
            showCheckStep(before == AccuracyCheck.BLINKS
                    ? "The camera did not see your face. Hold the phone so it can, then tap Ready."
                    : "moved".equals(c.lastFail)
                    ? "The reading changed while it measured. Keep the phone and your head still for the whole count, then tap Ready."
                    : "The camera did not see your face for long enough. Keep it in view and still, then tap Ready.");
        } else if (c.step() != AccuracyCheck.BLINKS) {
            overlay.checkBig(String.valueOf((c.captureLeftMs(now) + 999) / 1000));
        }
    }

    private static final String[][] CHECK_TEXT = {
            {"Accuracy check", "About 2 minutes. You need a 30 cm ruler or a sheet of A4 paper, good light, and to sit up. "
                    + "The front camera measures your distance, blinks and neck angle, and sets the Guard up for your face. "
                    + "Only the numbers are kept.", "Start"},
            {"30 cm away", "Rest the 0 end of a ruler on your cheekbone, just under one eye, and hold the phone's screen at "
                    + "the 30 cm mark. No ruler: the long side of an A4 sheet (29.7 cm), from cheekbone to screen. "
                    + "Look at the screen, tap Ready, and keep still until the count ends.", "Ready"},
            {"20 cm away", "The same way, at the 20 cm mark: or the short side of an A4 sheet (21 cm). "
                    + "Tap Ready and keep still until the count ends.", "Ready"},
            {"Blink on the buzz", "Hold the phone where you like and keep looking at the screen. Each time the phone buzzes, "
                    + "blink once, fully. There are 10 buzzes.", "Ready"},
            {"Head level", "Sit up straight with your head level and your eyes looking straight ahead. Hold the phone upright "
                    + "in front of your eyes, like a mirror. Tap Ready and hold still for 4 seconds.", "Ready"},
            {"Look down", "Now hold the phone low, near your lap, and bend your head down to look at it, as you would to read "
                    + "a message. Tap Ready and hold still for 4 seconds.", "Ready"},
    };

    private void showCheckStep(String note) {
        AccuracyCheck c = check;
        if (c == null) return;
        int s = c.step();
        if (s >= CHECK_TEXT.length) return;
        String[] t = CHECK_TEXT[s];
        String body = note == null ? t[1] : note + "\n\n" + t[1];
        String big = s == AccuracyCheck.INTRO ? "" : s + " / 5";
        Runnable skip = s == AccuracyCheck.INTRO ? null : () -> {
            AccuracyCheck cc = check;
            if (cc == null) return;
            TestLog.event("check_skip", "step", cc.step());
            cc.skip();
            if (cc.step() == AccuracyCheck.DONE) finishCheck();
            else showCheckStep(null);
        };
        overlay.showCheck(t[0], body, big, t[2], this::checkReady, skip, () -> endCheck("cancel"));
    }

    private void checkReady() {
        AccuracyCheck c = check;
        if (c == null) return;
        long now = System.currentTimeMillis();
        int s = c.step();
        c.ready(now);
        if (s == AccuracyCheck.INTRO) {
            showCheckStep(null);
            return;
        }
        if (!c.capturing()) return;
        if (s == AccuracyCheck.BLINKS) {
            overlay.checkCapturing("Blink once on each buzz", "0 / " + AccuracyCheck.CUES);
            for (int i = 0; i < AccuracyCheck.CUES; i++) {
                int n = i + 1;
                main.postDelayed(() -> {
                    if (check != c || !c.capturing()) return;
                    vibrate(new long[]{0, 70});
                    c.cue(System.currentTimeMillis());
                    overlay.checkBig(n + " / " + AccuracyCheck.CUES);
                }, 1500 + i * AccuracyCheck.CUE_GAP_MS);
            }
        } else {
            overlay.checkCapturing(s <= AccuracyCheck.DIST_NEAR ? "Keep still and look at the screen" : "Hold that position",
                    String.valueOf(AccuracyCheck.captureMs(s) / 1000));
        }
    }

    private void finishCheck() {
        AccuracyCheck c = check;
        if (c == null) return;
        if (Double.isNaN(c.far) && Double.isNaN(c.near) && Double.isNaN(c.neckUp) && Double.isNaN(c.neckDown) && c.cues() == 0) {
            // Every step skipped: keep the last real result.
            TestLog.event("check_end", "why", "all_skipped", "step", c.step());
            check = null;
            forgetCheckFrames();
            overlay.showCheckResult("Nothing was measured, so nothing changed. Run it again when you have a ruler or a sheet of A4 paper.",
                    this::checkClosed);
            return;
        }
        double scale = c.scale();
        double lens = camera.focalPx();
        double neckZero = c.neckZero();
        // What the in-app calibration (from the web camera) would have read at 30 cm, for comparison.
        double webFar = profileFNorm > 0.3 && !Double.isNaN(lens) && lens > 0 ? c.far * profileFNorm * frameLong / lens : Double.NaN;
        double hi, open;
        synchronized (this) {
            hi = engine.blinkThreshold();
            open = engine.openLevel();
        }
        try {
            long now = System.currentTimeMillis();
            JSONArray delays = new JSONArray(), peaks = new JSONArray();
            for (long d : c.fullDelays()) delays.put(d);
            for (double p : c.cuePeaks()) peaks.put(TestLog.clean(p));
            JSONObject r = new JSONObject()
                    .put("t", now)
                    .put("far", TestLog.clean(c.far)).put("near", TestLog.clean(c.near))
                    .put("ratio", TestLog.clean(c.ratio())).put("distOk", c.distanceConsistent())
                    .put("scale", TestLog.clean(scale))
                    .put("farErrRaw", TestLog.clean(c.farErrorRaw()))
                    .put("nearErrRaw", TestLog.clean(c.nearErrorRaw()))
                    .put("nearErr", TestLog.clean(c.nearErrorCorrected()))
                    .put("webFarErr", TestLog.clean(webFar - AccuracyCheck.FAR_CM))
                    .put("cues", c.cues()).put("hits", c.blinkHits()).put("partialHits", c.partialHits())
                    .put("extraBlinks", c.extraBlinks()).put("delays", delays).put("peaks", peaks)
                    .put("blinkHi", TestLog.clean(hi)).put("blinkOpen", TestLog.clean(open))
                    .put("neckUp", TestLog.clean(c.neckUp)).put("neckDown", TestLog.clean(c.neckDown))
                    .put("neckDrop", TestLog.clean(c.neckDrop())).put("neckOk", c.neckResponds())
                    .put("pitchUp", TestLog.clean(c.pitchUp)).put("tiltUp", TestLog.clean(c.tiltUp))
                    .put("pitchDown", TestLog.clean(c.pitchDown)).put("tiltDown", TestLog.clean(c.tiltDown))
                    .put("calPitch0", TestLog.clean(profileCal[0])).put("calTilt0", TestLog.clean(profileCal[1]))
                    .put("retries", c.retries).put("lensFocal", TestLog.clean(lens));
            JSONObject s = store.settings();
            s.put("check", r);
            if (!Double.isNaN(scale)) s.put("distScale", scale).put("distScaleT", now);
            if (!Double.isNaN(neckZero)) s.put("neckZero", neckZero);
            store.saveSettings(s);
            TestLog.record("accuracy_check", r);
            loadSettings(); // the new scale and neck zero, into the engine
        } catch (JSONException e) {
            Log.w(TAG, "check", e);
        }
        check = null;
        forgetCheckFrames();
        overlay.showCheckResult(checkSummary(c, scale), this::checkClosed);
        vibrate(new long[]{0, 60, 100, 60, 100, 60});
    }

    private static String checkSummary(AccuracyCheck c, double scale) {
        java.util.Locale us = java.util.Locale.US;
        StringBuilder sb = new StringBuilder();
        if (Double.isNaN(c.far) && Double.isNaN(c.near)) sb.append("Distance: not measured.");
        else if (Double.isNaN(c.far) || Double.isNaN(c.near)) sb.append(
                "Distance: one of the two holds was skipped, so it could not be cross-checked. Nothing was changed.");
        else if (!c.distanceConsistent()) sb.append(String.format(us,
                "Distance: the two holds did not agree. It read %.1f cm at 30 cm and %.1f cm at 20 cm, but 30 cm should read "
                        + "1.5 times 20 cm. One hold was probably off, so nothing was changed. Run it again with the ruler "
                        + "resting on your cheekbone.", c.far, c.near));
        else if (Double.isNaN(scale)) sb.append(String.format(us,
                "Distance: read %.0f cm at 30 cm, too far off to correct safely. Check the ruler and run it again.", c.far));
        else sb.append(String.format(us, "Distance: read %.1f cm at 30 cm, so it is now corrected for your face. At 20 cm "
                + "it then reads %.1f cm: %.1f cm off.", c.far, c.near * scale, Math.abs(c.near * scale - AccuracyCheck.NEAR_CM)));
        sb.append("\n\n");
        if (c.cues() == 0) sb.append("Blinks: not checked.");
        else sb.append("Blinks: caught ").append(c.blinkHits()).append(" of ").append(c.cues()).append(" blinks on the buzz")
                .append(c.partialHits() > 0 ? ", and " + c.partialHits() + " more only part-way." : ".");
        sb.append("\n\n");
        if (Double.isNaN(c.neckUp) || Double.isNaN(c.neckDown)) sb.append("Neck: not checked.");
        else if (c.neckResponds()) sb.append(String.format(us, "Neck: looking down read %.0f° more than a level head. Your level "
                + "head is now the Guard's 0°.", c.neckDrop()));
        else sb.append(String.format(us, "Neck: looking down read only %.0f° more than a level head, so nothing was changed. "
                + "Run it again and bend your head well down for the second hold.", c.neckDrop()));
        return sb.toString();
    }

    private void endCheck(String why) {
        AccuracyCheck c = check;
        if (c == null) return;
        TestLog.event("check_end", "why", why, "step", c.step());
        check = null;
        forgetCheckFrames();
        checkClosed();
    }

    /** The check's screen is closed. A Guard started only for the check stops here, as it was before. */
    private void checkClosed() {
        overlay.hideCheck();
        if (checkOnly && check == null) {
            TestLog.event("check_only_stop");
            stop();
        }
    }

    /** The check's frames went through the blink counter; they belong to no app, so they are dropped. */
    private void forgetCheckFrames() {
        synchronized (this) {
            engine.drain(new SignalEngine.Totals());
            engine.reset();
        }
    }

    private void goHome() {
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(home);
        } catch (RuntimeException e) {
            Log.w(TAG, "home", e);
        }
    }

    private void vibrate(long[] pattern) {
        if (vibrator != null && vibrator.hasVibrator()) vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1));
    }

    private String liveText(Watched app, SignalEngine.Row row, double minutesToday) {
        StringBuilder sb = new StringBuilder();
        sb.append(Math.round(minutesToday));
        if (app.limit > 0) sb.append('/').append(app.limit);
        sb.append(" min");
        if (hot) return sb.append(" · phone hot, camera resting").toString();
        if (!Double.isNaN(row.blinkPerMin)) sb.append(" · ").append(Math.round(row.blinkPerMin)).append(" blinks/min");
        if (!Double.isNaN(row.distanceCm)) sb.append(" · ").append(Math.round(row.distanceCm)).append(" cm");
        double m = pred[StrainNet.MINUTES];
        if (!Double.isNaN(m) && m < 30) sb.append(" · break in ").append(Math.max(0, Math.round(m))).append(" min");
        return sb.toString();
    }

    private static int strainColor(double s) {
        if (Double.isNaN(s) || s < 40) return Overlay.GOOD;
        return s < 70 ? Overlay.AMBER : Overlay.HOT;
    }

    // ---------- camera ----------

    /** Decides whether the camera should run now, at what frame rate, from the mode, heat and battery. */
    private void govern(long now) {
        boolean must = breakLeft >= 0 || pendingCtx >= 0;
        if (now - lastBatteryCheck > 60_000) {
            lastBatteryCheck = now;
            Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int level = b == null ? 100 : b.getIntExtra(BatteryManager.EXTRA_LEVEL, 100) * 100 / Math.max(1, b.getIntExtra(BatteryManager.EXTRA_SCALE, 100));
            int status = b == null ? -1 : b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            lowBattery = level <= 15 && status != BatteryManager.BATTERY_STATUS_CHARGING;
        }
        int thermal = Build.VERSION.SDK_INT >= 29 ? power.getCurrentThermalStatus() : 0;
        lastThermal = thermal;
        hot = thermal >= PowerManager.THERMAL_STATUS_SEVERE;
        if (hot && !must) {
            logGovernor("off_hot", thermal);
            lastWant = false;
            cameraWant(false, 8);
            return;
        }
        String m = thermal >= PowerManager.THERMAL_STATUS_MODERATE || lowBattery ? "saver" : mode;
        logGovernor(m, thermal);
        int on, off, fps;
        switch (m) {
            case "accurate":
                on = 1;
                off = 0;
                fps = 15;
                break;
            case "saver":
                on = 15;
                off = 30;
                fps = 8;
                break;
            default:
                on = 20;
                off = 10;
                fps = 10;
        }
        boolean want = must || off == 0 || (now - dutyStart) % ((on + off) * 1000L) < on * 1000L;
        lastWant = want;
        cameraWant(want, fps);
    }

    private void logGovernor(String m, int thermal) {
        effMode = m;
        String key = m + "|" + thermal + "|" + lowBattery;
        if (key.equals(lastGov)) return;
        lastGov = key;
        TestLog.event("governor", "mode", m, "thermal", thermal, "lowBattery", lowBattery);
    }

    private void cameraWant(boolean on, int fps) {
        cam.post(() -> {
            camera.setFps(fps);
            if (!on) {
                camera.pause();
                return;
            }
            if (face == null) {
                long t0 = SystemClock.elapsedRealtime();
                try {
                    face = new FaceReader(this, !gpuBroken);
                    TestLog.event("face_model", "ok", true, "ms", SystemClock.elapsedRealtime() - t0,
                            "delegate", face.delegate, "gpuError", face.gpuError);
                } catch (RuntimeException e) {
                    Log.e(TAG, "Face model failed to load", e);
                    TestLog.event("face_model", "ok", false, "error", String.valueOf(e), "stack", TestLog.stack(e));
                    cameraTrouble = "face model";
                    return;
                }
            }
            camera.start();
        });
    }

    @Override
    public void onFrame(ByteBuffer rgb, int width, int height, long timeMs, double brightness) {
        if (face == null) return;
        int base = (camera.sensorOrientation() - deviceDeg + 360) % 360;
        int tryIdx = rotationOffset >= 0 ? rotationOffset : rotationTry;
        int rotation = (base + ROTATION_TRIES[tryIdx]) % 360;
        // The lens's own focal length, from Android's camera specs for this very stream; scaled for this face once an
        // accuracy check has measured it (and only if its two holds agreed). On the Pixel 9a check of 17 Dec the lens
        // read 20.2 cm at a true 20, the in-app calibration (a single hold "at 30 cm", taken in the web camera) 23.6.
        // So the calibration's figure is only the fallback for a phone that reports no lens. During a check, the bare
        // lens figure, so the check sees the raw error.
        frameLong = Math.max(width, height);
        double lens = !Double.isNaN(camera.focalPx()) ? camera.focalPx()
                : (profileFNorm > 0.3 ? profileFNorm : FaceReader.DEFAULT_FNORM) * frameLong;
        double focal = check == null && distScale > 0 ? lens * distScale : lens;
        long t0 = System.nanoTime();
        try {
            face.read(rgb, width, height, rotation, timeMs, focal, frame);
        } catch (RuntimeException e) {
            Log.w(TAG, "face", e);
            faceErrors++;
            long t = System.currentTimeMillis();
            if (t - lastFaceErrorLog > 10_000) {
                lastFaceErrorLog = t;
                TestLog.event("error", "where", "face", "count", faceErrors, "delegate", face.delegate,
                        "error", String.valueOf(e), "stack", TestLog.stack(e));
            }
            if ("gpu".equals(face.delegate) && ++gpuFails >= 3) gpuFallback(String.valueOf(e));
            return;
        }
        gpuFails = 0;
        long inferNs = System.nanoTime() - t0;
        long now = System.currentTimeMillis();
        frame.t = now;
        frame.tilt = tilt;
        AccuracyCheck c = check;
        if (c != null) c.frame(frame.face, frame.distanceCm, frame.pitch, frame.tilt, frame.blink, now);
        synchronized (this) {
            engine.push(frame);
            statFrames++;
            if (frame.face) statFaces++;
            statInferNs += inferNs;
            statConvertNs += camera.convertNs();
            if (frame.face && !Double.isNaN(frame.blink)) {
                if (Double.isNaN(statBlinkMin) || frame.blink < statBlinkMin) statBlinkMin = frame.blink;
                if (Double.isNaN(statBlinkMax) || frame.blink > statBlinkMax) statBlinkMax = frame.blink;
            }
        }
        lastRotation = rotation;
        if (frame.face) {
            lastPitch = frame.pitch;
            lastYaw = face.yaw;
            lastGaze = frame.gazeAway;
        }
        if (!cameraLogged && TestLog.enabled()) {
            cameraLogged = true;
            JSONObject ci = camera.info();
            try {
                ci.put("frameW", width).put("frameH", height).put("deviceDeg", deviceDeg).put("base", base)
                        .put("focalUsed", TestLog.clean(focal)).put("profileFNorm", TestLog.clean(profileFNorm));
            } catch (JSONException ignored) {
            }
            TestLog.record("camera", ci);
        }
        lastFrameAt = now;
        framesSeen++;
        luma = brightness;
        cameraTrouble = null;
        if (frame.face) {
            noFaceSince = 0;
            if (rotationOffset < 0) {
                rotationOffset = rotationTry;
                int found = rotationTry;
                TestLog.event("rotation_found", "offset", ROTATION_TRIES[found], "rotation", rotation, "deviceDeg", deviceDeg);
                main.post(() -> saveSetting("rotOffset", found));
            }
        } else if (rotationOffset < 0) {
            // Until a face has been found once, try each way of turning the frame for 3 seconds.
            if (noFaceSince == 0) noFaceSince = timeMs;
            else if (timeMs - noFaceSince > 3000) {
                rotationTry = (rotationTry + 1) % ROTATION_TRIES.length;
                noFaceSince = timeMs;
            }
        }
        boolean away = !frame.face || face.lookingAway;
        if (!away) eyesAwaySince = 0;
        else if (eyesAwaySince == 0) eyesAwaySince = now;
    }

    /** The GPU failed on several frames in a row: run the face model on the CPU from now on. */
    private void gpuFallback(String why) {
        gpuBroken = true;
        gpuFails = 0;
        Log.w(TAG, "Face model: GPU failed, using the CPU: " + why);
        face.close();
        face = null;
        long t0 = SystemClock.elapsedRealtime();
        try {
            face = new FaceReader(this, false);
            TestLog.event("face_model", "ok", true, "ms", SystemClock.elapsedRealtime() - t0, "delegate", face.delegate,
                    "fallback", why);
        } catch (RuntimeException e) {
            Log.e(TAG, "Face model failed to load", e);
            TestLog.event("face_model", "ok", false, "error", String.valueOf(e), "stack", TestLog.stack(e));
            cameraTrouble = "face model";
        }
    }

    @Override
    public void onCameraLost(String why) {
        cameraTrouble = why;
        Log.w(TAG, "Camera: " + why);
        TestLog.event("camera_lost", "why", why);
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        // The screen's lean back from upright: 0 upright, 90 flat and facing up. The sign matters: a screen facing
        // down (held above the face, lying back) counts as 0, as the neck is not bent forward to see it.
        double z = Math.max(0, Math.min(1, e.values[2] / SensorManager.GRAVITY_EARTH));
        double t = Math.toDegrees(Math.asin(z));
        double prev = tilt;
        tilt = Double.isNaN(prev) ? t : prev + 0.15 * (t - prev);
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
    }

    // ---------- labels: how the model learns this person ----------

    /** A label from the player: "eye" (0-100 from the check-in) or "reaction" (reaction time against their best). */
    public void label(String kind, double value) {
        applyLabel(this, store, net, kind, value);
    }

    /** Applies a label to the last session's StrainNet state and saves the personal correction. */
    public static void applyLabel(Context c, GuardStore store, StrainNet n, String kind, double value) {
        try {
            String text = store.text("last_session");
            if (text == null) return;
            JSONObject last = new JSONObject(text);
            JSONArray h = last.optJSONArray("hidden");
            if (h == null) return;
            if (System.currentTimeMillis() - last.optLong("end") > 3 * 3600_000L) { // too long ago to say
                TestLog.event("label_skipped", "kind", kind, "value", value, "why", "last session over 3 h ago");
                return;
            }
            double[] hid = new double[h.length()];
            for (int i = 0; i < hid.length; i++) hid[i] = h.getDouble(i);
            int q;
            double target;
            if ("reaction".equals(kind)) {
                // value = reaction time divided by the player's best. 10% slower reads as clearly tired.
                q = StrainNet.FATIGUE;
                target = Math.max(0, Math.min(100, 20 + (value - 1) * 400));
            } else {
                q = StrainNet.EYE;
                target = Math.max(0, Math.min(100, value));
            }
            n.learn(hid, q, target);
            store.saveText("strain_personal", n.personalText());
            String dayName = GuardStore.today();
            JSONObject d = store.dayFile(dayName);
            JSONArray labels = d.optJSONArray("labels");
            if (labels == null) d.put("labels", labels = new JSONArray());
            labels.put(new JSONObject().put("t", System.currentTimeMillis()).put("kind", kind).put("target", Math.round(target))
                    .put("predicted", last.optDouble(q == StrainNet.EYE ? "eye" : "fatigue")).put("pkg", last.optString("pkg")));
            GuardService s = instance;
            if (s != null && s.day != null && dayName.equals(s.dayName)) s.day.put("labels", labels);
            else store.saveDay(dayName, d);
            TestLog.event("label", "kind", kind, "value", value, "target", target,
                    "predicted", last.optDouble(q == StrainNet.EYE ? "eye" : "fatigue"), "pkg", last.optString("pkg"),
                    "ageMin", (System.currentTimeMillis() - last.optLong("end")) / 60_000.0, "personalLabels", n.personalLabels());
            Log.i(TAG, "Label " + kind + " " + Math.round(target) + "; personal labels " + n.personalLabels());
        } catch (JSONException e) {
            Log.w(TAG, "label", e);
        }
    }

    private void checkIn(Watched app, double minutes) {
        int done = day.optInt("checkins", 0);
        if (done >= 3) return;
        put(day, "checkins", done + 1);
        TestLog.event("checkin_sent", "pkg", app.pkg, "min", minutes, "n", done + 1);
        int[] values = {15, 50, 85};
        String[] words = {"Fine", "A bit tired", "Sore or dry"};
        Notification.Builder b = new Notification.Builder(this, CH_CHECKIN)
                .setSmallIcon(R.drawable.ic_guard)
                .setContentTitle("How do your eyes feel?")
                .setContentText(Math.round(minutes) + " min of " + app.label + ". One tap teaches Cooldown how you feel.")
                .setAutoCancel(true)
                .setTimeoutAfter(30 * 60_000L);
        for (int i = 0; i < 3; i++) {
            Intent in = new Intent(this, GuardService.class).setAction(ACTION_LABEL).putExtra(EXTRA_VALUE, (double) values[i]);
            PendingIntent pi = PendingIntent.getService(this, 100 + i, in, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            b.addAction(new Notification.Action.Builder(null, words[i], pi).build());
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(CHECKIN_ID, b.build());
    }

    // ---------- notification ----------

    private void channels() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel g = new NotificationChannel(CH_GUARD, "Guard status", NotificationManager.IMPORTANCE_LOW);
        g.setDescription("Shows that the Guard is on, and lets you pause or stop it.");
        g.setShowBadge(false);
        nm.createNotificationChannel(g);
        NotificationChannel c = new NotificationChannel(CH_CHECKIN, "Eye check-ins", NotificationManager.IMPORTANCE_DEFAULT);
        c.setDescription("A one-tap question after a long session, so Cooldown learns how you feel.");
        nm.createNotificationChannel(c);
    }

    private Notification notification() {
        long now = System.currentTimeMillis();
        String text;
        PerfTest pt = perf;
        if (pt != null) {
            int ph = pt.phase(now);
            text = "Game test: " + (ph == PerfTest.ON ? "Guard on" : ph == PerfTest.WARMUP ? "warming up, Guard off" : "Guard off")
                    + " · " + (pt.leftMs(now) + 59_999) / 60_000 + " min left. Keep playing.";
        } else if (pausedUntil > now) {
            text = "Paused until " + new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date(pausedUntil));
        } else if (current != null) {
            text = "Watching " + current.label + (Double.isNaN(pred[StrainNet.MINUTES]) ? "" : " · break in about " + Math.round(pred[StrainNet.MINUTES]) + " min");
        } else {
            text = "On. Watching " + apps.size() + (apps.size() == 1 ? " app" : " apps") + ", camera off until one opens.";
        }
        Intent open = new Intent(this, MainActivity.class).putExtra("route", "guard")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        boolean paused = pausedUntil > now;
        Intent pr = new Intent(this, GuardService.class).setAction(paused ? ACTION_RESUME : ACTION_PAUSE);
        Intent st = new Intent(this, GuardService.class).setAction(ACTION_STOP);
        Notification.Builder nb = new Notification.Builder(this, CH_GUARD)
                .setSmallIcon(R.drawable.ic_guard)
                .setContentTitle("Cooldown Guard")
                .setContentText(text)
                .setContentIntent(content)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .addAction(new Notification.Action.Builder(null, paused ? "Resume" : "Pause 30 min",
                        PendingIntent.getService(this, 2, pr, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build())
                .addAction(new Notification.Action.Builder(null, "Stop",
                        PendingIntent.getService(this, 3, st, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
        if (TestLog.enabled()) {
            Intent mk = new Intent(this, GuardService.class).setAction(ACTION_MARK);
            nb.addAction(new Notification.Action.Builder(null, "Mark " + (marks + 1),
                    PendingIntent.getService(this, 4, mk, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
        }
        return nb.build();
    }

    // ---------- the test log ----------

    /** The settings, permissions and calibration, when the Guard starts and whenever they change. */
    /** The in-app calibration counts as upright when its head bend (face pitch plus phone lean) is within this. */
    static final double CAL_UPRIGHT_DEG = 15;

    private void logSettings(String ev) {
        if (!TestLog.enabled()) return;
        try {
            JSONArray list = new JSONArray();
            for (Watched w : apps.values()) {
                list.put(new JSONObject().put("pkg", w.pkg).put("label", w.label).put("cat", w.cat).put("limit", w.limit));
            }
            NotificationManager nm = getSystemService(NotificationManager.class);
            JSONObject o = new JSONObject().put("mode", mode).put("chip", liveChip).put("warm", warmFilter)
                    .put("closeWarn", closeWarn).put("apps", list).put("rotOffset", rotationOffset)
                    .put("profile", new JSONObject().put("blinkBase", TestLog.clean(profile.blinkBase))
                            .put("blinkOpen", TestLog.clean(profile.blinkOpen)).put("minDistanceCm", TestLog.clean(profile.minDistanceCm))
                            .put("neckDeg", TestLog.clean(profile.neckDeg)).put("pitch0", TestLog.clean(profile.pitch0))
                            .put("tilt0", TestLog.clean(profile.tilt0)).put("fNorm", TestLog.clean(profileFNorm))
                            .put("neckZeroFrom", neckZeroFrom).put("distScale", TestLog.clean(distScale)))
                    .put("permissions", new JSONObject()
                            .put("camera", checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
                            .put("usage", ForegroundApp.allowed(this)).put("overlay", Overlay.allowed(this))
                            .put("notifications", nm != null && nm.areNotificationsEnabled()))
                    .put("modelLabels", net.personalLabels())
                    .put("policyShown", policy.shown()).put("policyTaken", policy.taken());
            TestLog.record(ev, o);
        } catch (JSONException ignored) {
        }
    }

    /** One row a second while a watched app is open: what the camera saw, what StrainNet said, and the phone's state. */
    private void logRow(long now, SignalEngine.Row row, double minutesOn, double minutesToday) {
        int frames, faces;
        long inferNs, convertNs;
        double blinkMin, blinkMax, openLevel, blinkHi;
        synchronized (this) {
            frames = statFrames;
            faces = statFaces;
            inferNs = statInferNs;
            convertNs = statConvertNs;
            blinkMin = statBlinkMin;
            blinkMax = statBlinkMax;
            openLevel = engine.openLevel();
            blinkHi = engine.blinkThreshold();
            statFrames = statFaces = 0;
            statInferNs = statConvertNs = 0;
            statBlinkMin = statBlinkMax = Double.NaN;
        }
        if (now - lastBatteryRead >= 5000) readBattery(now);
        long cpu = android.os.Process.getElapsedCpuTime();
        long cpuMs = lastCpuMs == 0 ? 0 : cpu - lastCpuMs;
        lastCpuMs = cpu;
        TestLog.event("s", "sid", sessionStart, "mo", minutesOn, "md", minutesToday,
                "cam", camera.isStreaming() ? 1 : 0, "want", lastWant ? 1 : 0, "gm", effMode,
                "fr", frames, "ff", faces, "nb", secBlinks, "np", secPartials, "inf", frames == 0 ? Double.NaN : inferNs / 1e6 / frames,
                "cv", frames == 0 ? Double.NaN : convertNs / 1e6 / frames,
                "bmn", blinkMin, "bmx", blinkMax, "bo", openLevel, "bh", blinkHi,
                "rot", lastRotation, "rof", rotationOffset, "lu", luma,
                "bl", row.blinkPerMin, "pa", row.partialPerMin, "cl", row.closurePct, "di", row.distanceCm,
                "nr", row.nearPct, "ne", row.neckDeg, "nh", row.neckHighPct, "fs", row.faceSeen, "fsec", row.faceSec,
                "pi", lastPitch, "ya", lastYaw, "ga", lastGaze, "ti", tilt,
                "pe", pred[StrainNet.EYE], "pn", pred[StrainNet.NECK], "pf", pred[StrainNet.FATIGUE], "pm", pred[StrainNet.MINUTES],
                "th", lastThermal, "ba", battLevel, "chg", battStatus == BatteryManager.BATTERY_STATUS_CHARGING
                        || battStatus == BatteryManager.BATTERY_STATUS_FULL ? 1 : 0,
                "bt", battTempDeci / 10.0, "cur", battCurrent, "cpu", cpuMs,
                "ui", overlay.cardShowing() ? 1 : 0, "brk", breakLeft, "pend", pendingCtx >= 0 ? 1 : 0,
                "away", eyesAwaySince > 0 ? 1 : 0);
    }

    private void readBattery(long now) {
        lastBatteryRead = now;
        Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b != null) {
            battLevel = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) * 100 / Math.max(1, b.getIntExtra(BatteryManager.EXTRA_SCALE, 100));
            battStatus = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            battTempDeci = b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0);
            battVoltage = b.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0);
            battPlugged = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
        }
        BatteryManager bm = getSystemService(BatteryManager.class);
        // Raw: microamps on most phones, milliamps on some; the analyser works out which.
        if (bm != null) battCurrent = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW);
    }

    /** Once a minute: memory, how steady the once-a-second loop is, and how often the app in front was unknown. */
    private void health(long now) {
        lastHealth = now;
        if (now - lastBatteryRead >= 5000) readBattery(now);
        Runtime rt = Runtime.getRuntime();
        TestLog.event("health", "pssKb", Debug.getPss(), "javaKb", (rt.totalMemory() - rt.freeMemory()) >> 10,
                "nativeKb", Debug.getNativeHeapAllocatedSize() >> 10, "ticks", ticks, "tickLagMaxMs", tickLagMax,
                "fgNull", fgNull, "fgOther", fgOther, "fgWatched", fgWatched, "screen", power.isInteractive(),
                "paused", pausedUntil > now, "session", current != null, "camOpen", camera.isOpen(),
                "thermal", lastThermal, "ba", battLevel, "bt", battTempDeci / 10.0, "cur", battCurrent,
                "cpuMs", android.os.Process.getElapsedCpuTime());
        ticks = fgNull = fgOther = fgWatched = 0;
        tickLagMax = 0;
    }

    private void note() {
        lastNote = System.currentTimeMillis();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null && started) nm.notify(NOTE_ID, notification());
    }

    // ---------- the day's numbers ----------

    private JSONObject appDay(Watched w) {
        try {
            JSONObject all = day.optJSONObject("apps");
            if (all == null) day.put("apps", all = new JSONObject());
            JSONObject a = all.optJSONObject(w.pkg);
            if (a == null) all.put(w.pkg, a = new JSONObject());
            a.put("label", w.label).put("cat", w.cat).put("limit", w.limit);
            return a;
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private static void addTotals(JSONObject a, SignalEngine.Totals t) {
        if (t.frames == 0) return;
        inc(a, "frames", t.frames);
        inc(a, "faceFrames", t.faceFrames);
        inc(a, "blinks", t.blinks);
        inc(a, "partials", t.partials);
        inc(a, "faceMs", t.faceMs);
        inc(a, "closedMs", t.closedMs);
        inc(a, "nearFrames", t.nearFrames);
        inc(a, "distN", t.distN);
        inc(a, "distSum", t.distSum);
        inc(a, "neckN", t.neckN);
        inc(a, "neckSum", t.neckSum);
        inc(a, "neckHigh", t.neckHigh);
    }

    private static void inc(JSONObject o, String k, double v) {
        put(o, k, o.optDouble(k, 0) + v);
    }

    private static void max(JSONObject o, String k, double v) {
        put(o, k, Math.max(o.optDouble(k, 0), Math.round(v)));
    }

    private static void put(JSONObject o, String k, double v) {
        try {
            o.put(k, v == Math.rint(v) && Math.abs(v) < 1e15 ? (Object) (long) v : (Object) v);
        } catch (JSONException ignored) {
        }
    }

    private static double round1(double v) {
        return Math.round(v * 10) / 10.0;
    }

    private void flushDay() {
        lastFlush = System.currentTimeMillis();
        if (day != null && dayName != null) store.saveDay(dayName, day);
    }

    /** Saves the day's numbers now, for the report. Safe from any thread; waits at most a second. */
    public void flushNow() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            flushDay();
            return;
        }
        CountDownLatch done = new CountDownLatch(1);
        main.post(() -> {
            flushDay();
            done.countDown();
        });
        try {
            done.await(1, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** The live state for the app's Guard screen. */
    public JSONObject live() {
        JSONObject o = new JSONObject();
        try {
            long now = System.currentTimeMillis();
            o.put("paused", pausedUntil > now).put("pausedUntil", pausedUntil).put("hot", hot).put("lowBattery", lowBattery);
            o.put("camera", camera.isStreaming()).put("cameraTrouble", cameraTrouble).put("seenRecently", now - lastFrameAt < 3000);
            if (!Double.isNaN(luma)) o.put("luma", Math.round(luma));
            Watched w = awaySince == 0 ? current : null; // only while the app is actually on screen
            if (w != null) {
                o.put("app", new JSONObject().put("pkg", w.pkg).put("label", w.label).put("limit", w.limit)
                        .put("sessionMin", round1((now - sessionStart) / 60_000.0))
                        .put("todayMin", round1(todayBase + (todayBaseAt == 0 ? 0 : (now - todayBaseAt) / 60_000.0))));
                double[] p = pred;
                if (!Double.isNaN(p[0])) {
                    o.put("strain", new JSONObject().put("eye", Math.round(p[0])).put("neck", Math.round(p[1]))
                            .put("fatigue", Math.round(p[2])).put("minutes", Math.round(p[3])));
                }
            }
            o.put("model", new JSONObject().put("version", net.version).put("params", net.parameterCount())
                    .put("labels", net.personalLabels()));
            o.put("policy", new JSONObject().put("shown", policy.shown()).put("taken", policy.taken()));
            PerfTest pt = perf;
            if (pt != null) {
                int ph = Math.min(pt.phase(now), PerfTest.OFF2);
                o.put("perf", new JSONObject().put("phase", PerfTest.NAMES[ph]).put("phaseLeftMs", pt.phaseLeftMs(now))
                        .put("leftMs", pt.leftMs(now)).put("totalMs", pt.totalMs()));
            }
        } catch (JSONException ignored) {
        }
        return o;
    }

    public NudgePolicy policy() {
        return policy;
    }

    public StrainNet net() {
        return net;
    }
}
