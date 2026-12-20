package app.cooldown.coach;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import app.cooldown.coach.guard.ForegroundApp;
import app.cooldown.coach.guard.GuardService;
import app.cooldown.coach.guard.GuardStore;
import app.cooldown.coach.guard.NudgePolicy;
import app.cooldown.coach.guard.Overlay;
import app.cooldown.coach.guard.StrainNet;
import app.cooldown.coach.guard.TestLog;

/**
 * The Guard's controls for the page, as window.CooldownGuard: which apps to watch and their limits, the setup
 * checklist (camera, usage access, drawing over apps, notifications, battery), start and stop, the live state
 * and the report. Methods run on a WebView background thread.
 */
final class GuardBridge {
    private static final String TAG = "CooldownGuard";
    /** Well-known apps whose Play Store category is missing or too broad. 0 game, 1 social, 2 video. */
    private static final Map<String, Integer> KNOWN = new HashMap<>();

    static {
        for (String p : new String[]{"com.pubg.imobile", "com.tencent.ig", "com.dts.freefireth", "com.dts.freefiremax",
                "com.activision.callofduty.shooter", "com.supercell.clashofclans", "com.supercell.clashroyale",
                "com.supercell.brawlstars", "com.mobile.legends", "com.miHoYo.GenshinImpact", "com.kiloo.subwaysurf",
                "com.ludo.king", "com.king.candycrushsaga", "com.roblox.client", "com.mojang.minecraftpe",
                "com.nextwave.wcc2", "com.krafton.bgmi"}) KNOWN.put(p, 0);
        for (String p : new String[]{"com.instagram.android", "com.facebook.katana", "com.snapchat.android",
                "com.twitter.android", "in.mohalla.sharechat", "in.mohalla.video", "com.eterno.shortvideos",
                "com.whatsapp", "org.telegram.messenger", "com.facebook.orca", "com.reddit.frontpage",
                "com.pinterest", "com.instagram.barcelona"}) KNOWN.put(p, 1);
        for (String p : new String[]{"com.google.android.youtube", "com.netflix.mediaclient", "in.startv.hotstar",
                "com.jio.media.ondemand", "com.mxtech.videoplayer.ad", "com.amazon.avod.thirdpartyclient",
                "tv.twitch.android.app", "com.zhiliaoapp.musically"}) KNOWN.put(p, 2);
    }

    private final MainActivity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final GuardStore store;
    private StrainNet idleNet; // for the model card while the Guard is off

    GuardBridge(MainActivity activity) {
        this.activity = activity;
        this.store = new GuardStore(activity);
        TestLog.init(activity, store.settings().optBoolean("testLog", false));
    }

    // ---------- state ----------

    @JavascriptInterface
    public String state() {
        JSONObject o = new JSONObject();
        try {
            o.put("supported", true);
            o.put("maker", String.valueOf(Build.MANUFACTURER).toLowerCase(java.util.Locale.ROOT));
            o.put("testLog", new JSONObject().put("on", TestLog.enabled()).put("bytes", TestLog.size()).put("days", TestLog.days()));
            GuardService s = GuardService.instance();
            o.put("running", s != null);
            o.put("permissions", permissions());
            JSONObject settings = store.settings();
            settings.remove("rotOffset");
            o.put("settings", settings);
            if (s != null) o.put("live", s.live());
            else o.put("model", modelInfo(null));
        } catch (JSONException e) {
            Log.w(TAG, "state", e);
        }
        return o.toString();
    }

    private JSONObject permissions() throws JSONException {
        boolean notes;
        if (Build.VERSION.SDK_INT >= 33) notes = granted(Manifest.permission.POST_NOTIFICATIONS);
        else {
            NotificationManager nm = activity.getSystemService(NotificationManager.class);
            notes = nm == null || nm.areNotificationsEnabled();
        }
        PowerManager pm = activity.getSystemService(PowerManager.class);
        return new JSONObject()
                .put("camera", granted(Manifest.permission.CAMERA))
                .put("usage", ForegroundApp.allowed(activity))
                .put("overlay", Overlay.allowed(activity))
                .put("notifications", notes)
                .put("battery", pm != null && pm.isIgnoringBatteryOptimizations(activity.getPackageName()));
    }

    private boolean granted(String p) {
        return activity.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED;
    }

    private JSONObject modelInfo(StrainNet n) throws JSONException {
        if (n == null) {
            if (idleNet == null) idleNet = GuardService.loadNet(activity, store);
            n = idleNet;
        }
        return new JSONObject().put("version", n.version).put("params", n.parameterCount()).put("labels", n.personalLabels());
    }

    // ---------- the phone's apps ----------

    /** Every app with a launcher icon (except Cooldown), most used first, with its icon, category and daily minutes. */
    @JavascriptInterface
    public String apps() {
        PackageManager pm = activity.getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> found = pm.queryIntentActivities(launcher, 0);
        Map<String, Double> week = new HashMap<>();
        boolean usage = ForegroundApp.allowed(activity);
        if (usage) {
            long now = System.currentTimeMillis();
            week = new ForegroundApp(activity).minutesBetween(now - 7 * 86_400_000L, now, null);
        }
        Set<String> seen = new HashSet<>();
        List<JSONObject> list = new ArrayList<>();
        for (ResolveInfo r : found) {
            String pkg = r.activityInfo.packageName;
            if (pkg.startsWith("app.cooldown.coach") || !seen.add(pkg)) continue; // Cooldown itself, any build
            try {
                ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
                Double m = week.get(pkg);
                list.add(new JSONObject()
                        .put("pkg", pkg)
                        .put("label", String.valueOf(r.loadLabel(pm)))
                        .put("cat", category(pkg, ai))
                        .put("perDay", m == null ? 0 : Math.round(m / 7))
                        .put("icon", icon(r.loadIcon(pm))));
            } catch (PackageManager.NameNotFoundException | JSONException e) {
                Log.w(TAG, "app " + pkg, e);
            }
        }
        list.sort((a, b) -> {
            int c = Long.compare(b.optLong("perDay"), a.optLong("perDay"));
            return c != 0 ? c : a.optString("label").compareToIgnoreCase(b.optString("label"));
        });
        JSONArray out = new JSONArray();
        for (JSONObject o : list) out.put(o);
        JSONObject res = new JSONObject();
        try {
            res.put("usage", usage).put("apps", out);
        } catch (JSONException ignored) {
        }
        return res.toString();
    }

    @SuppressWarnings("deprecation")
    private static int category(String pkg, ApplicationInfo ai) {
        Integer k = KNOWN.get(pkg);
        if (k != null) return k;
        if ((ai.flags & ApplicationInfo.FLAG_IS_GAME) != 0) return 0;
        switch (ai.category) {
            case ApplicationInfo.CATEGORY_GAME:
                return 0;
            case ApplicationInfo.CATEGORY_SOCIAL:
            case ApplicationInfo.CATEGORY_IMAGE:
            case ApplicationInfo.CATEGORY_NEWS:
                return 1;
            case ApplicationInfo.CATEGORY_VIDEO:
                return 2;
            default:
                return 3;
        }
    }

    private static String icon(Drawable d) {
        int size = 96;
        Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        d.setBounds(0, 0, size, size);
        d.draw(c);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.PNG, 100, out);
        b.recycle();
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    // ---------- settings ----------

    /** Saves the page's choices: apps (with limits), mode, chip, warm, closeWarn. Other keys are ignored. */
    @JavascriptInterface
    public void save(String json) {
        try {
            JSONObject in = new JSONObject(json);
            JSONObject s = store.settings();
            for (String k : new String[]{"apps", "mode", "chip", "warm", "closeWarn"}) if (in.has(k)) s.put(k, in.get(k));
            store.saveSettings(s);
            reload();
        } catch (JSONException e) {
            Log.w(TAG, "save", e);
        }
    }

    /** The calibration from the app (pitch0, tilt0, blinkOpen, blinkBase, fNorm, minDistanceCm, neckDeg). */
    @JavascriptInterface
    public void setProfile(String json) {
        try {
            JSONObject p = new JSONObject(json);
            JSONObject s = store.settings();
            JSONObject old = s.optJSONObject("profile");
            if (old != null && old.toString().equals(p.toString())) return;
            s.put("profile", p);
            store.saveSettings(s);
            reload();
        } catch (JSONException e) {
            Log.w(TAG, "setProfile", e);
        }
    }

    private void reload() {
        if (GuardService.instance() == null) return;
        main.post(() -> activity.startService(new Intent(activity, GuardService.class).setAction(GuardService.ACTION_RELOAD)));
    }

    // ---------- start and stop ----------

    /** Starts the Guard. Returns {"ok":true}, or {"ok":false,"missing":[...]} naming what to set up first. */
    @JavascriptInterface
    public String start() {
        JSONObject o = new JSONObject();
        try {
            JSONObject p = permissions();
            JSONArray missing = new JSONArray();
            for (String k : new String[]{"camera", "usage", "overlay"}) if (!p.getBoolean(k)) missing.put(k);
            JSONArray watched = store.settings().optJSONArray("apps");
            if (watched == null || watched.length() == 0) missing.put("apps");
            TestLog.event("guard_start", "ok", missing.length() == 0, "missing", missing.toString());
            if (missing.length() > 0) return o.put("ok", false).put("missing", missing).toString();
            JSONObject s = store.settings();
            s.put("enabled", true);
            store.saveSettings(s);
            main.post(() -> startService(activity));
            return o.put("ok", true).toString();
        } catch (JSONException e) {
            return "{\"ok\":false}";
        }
    }

    static void startService(MainActivity a) {
        try {
            a.startForegroundService(new Intent(a, GuardService.class).setAction(GuardService.ACTION_START));
        } catch (RuntimeException e) {
            Log.w(TAG, "start", e);
        }
    }

    @JavascriptInterface
    public void stop() {
        TestLog.event("guard_stop", "from", "app");
        try {
            JSONObject s = store.settings();
            s.put("enabled", false);
            store.saveSettings(s);
        } catch (JSONException ignored) {
        }
        main.post(() -> {
            GuardService g = GuardService.instance();
            if (g != null) g.stop();
        });
    }

    /** For demos: the break card appears 10 seconds after a watched app is next on screen. */
    @JavascriptInterface
    public void demo() {
        if (GuardService.instance() == null) return;
        main.post(() -> activity.startService(new Intent(activity, GuardService.class).setAction(GuardService.ACTION_DEMO)));
    }

    /**
     * Starts the guided accuracy check over this screen, with the Guard on or off: off, the Guard runs only for the
     * check and stops after it. Returns {ok} or {ok:false, why: "camera" | "overlay"}.
     */
    @JavascriptInterface
    public String check() {
        String why = !granted(Manifest.permission.CAMERA) ? "camera" : !Overlay.allowed(activity) ? "overlay" : null;
        TestLog.event("check_tap", "ok", why == null, "why", why, "guardOn", GuardService.instance() != null);
        if (why == null) main.post(() -> {
            Intent i = new Intent(activity, GuardService.class).setAction(GuardService.ACTION_CHECK);
            try {
                if (GuardService.instance() == null) activity.startForegroundService(i);
                else activity.startService(i);
            } catch (RuntimeException e) {
                Log.w(TAG, "check", e);
            }
        });
        try {
            return new JSONObject().put("ok", why == null).put("why", why == null ? "" : why).toString();
        } catch (JSONException e) {
            return "{\"ok\":false}";
        }
    }

    /**
     * Starts (or stops) the game performance test: the Guard off, on and off again while the player plays a watched game.
     * Starts the Guard if it is off, and stops it after. Returns {ok} or {ok:false, why: "camera" | "overlay" | "apps"}.
     */
    @JavascriptInterface
    public String perf(boolean start) {
        JSONObject settings = store.settings();
        JSONArray watched = settings.optJSONArray("apps");
        String why = !start ? null : !granted(Manifest.permission.CAMERA) ? "camera" : !Overlay.allowed(activity) ? "overlay"
                : watched == null || watched.length() == 0 ? "apps" : null;
        TestLog.event("perf_tap", "start", start, "ok", why == null, "why", why, "guardOn", GuardService.instance() != null);
        if (why == null) main.post(() -> {
            Intent i = new Intent(activity, GuardService.class).setAction(start ? GuardService.ACTION_PERF : GuardService.ACTION_PERF_STOP);
            try {
                if (GuardService.instance() == null) {
                    if (start) activity.startForegroundService(i);
                } else {
                    activity.startService(i);
                }
            } catch (RuntimeException e) {
                Log.w(TAG, "perf", e);
            }
        });
        try {
            return new JSONObject().put("ok", why == null).put("why", why == null ? "" : why).toString();
        } catch (JSONException e) {
            return "{\"ok\":false}";
        }
    }

    /** Pauses for some minutes (0 = resume now). */
    @JavascriptInterface
    public void pause(int minutes) {
        if (GuardService.instance() == null) return;
        String action = minutes > 0 ? GuardService.ACTION_PAUSE : GuardService.ACTION_RESUME;
        main.post(() -> activity.startService(new Intent(activity, GuardService.class).setAction(action)));
    }

    /** Opens the screen (or asks the question) for one setup step: camera, notifications, usage, overlay, battery, app. */
    @JavascriptInterface
    @SuppressLint("BatteryLife")
    public void open(String what) {
        main.post(() -> {
            String pkg = activity.getPackageName();
            try {
                switch (what) {
                    case "camera":
                        activity.requestGuardPermission(Manifest.permission.CAMERA);
                        break;
                    case "notifications":
                        if (Build.VERSION.SDK_INT >= 33) activity.requestGuardPermission(Manifest.permission.POST_NOTIFICATIONS);
                        else activity.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg));
                        break;
                    case "usage":
                        activity.startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
                        break;
                    case "overlay":
                        activity.startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + pkg)));
                        break;
                    case "battery":
                        activity.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg)));
                        break;
                    default:
                        activity.openAppSettings();
                }
            } catch (ActivityNotFoundException | SecurityException e) {
                Log.w(TAG, "open " + what, e);
                activity.openAppSettings();
            }
        });
    }

    // ---------- report and learning ----------

    /** The last few days: the Guard's numbers per app, minutes from Android's usage records, and the models' state. */
    @JavascriptInterface
    public String report(int days) {
        GuardService s = GuardService.instance();
        if (s != null) s.flushNow();
        JSONObject o = new JSONObject();
        try {
            JSONObject settings = store.settings();
            JSONArray watched = settings.optJSONArray("apps");
            Set<String> pkgs = new HashSet<>();
            if (watched != null) for (int i = 0; i < watched.length(); i++) pkgs.add(watched.getJSONObject(i).optString("pkg"));
            boolean usage = ForegroundApp.allowed(activity);
            ForegroundApp fg = new ForegroundApp(activity);
            long now = System.currentTimeMillis();
            Calendar c = Calendar.getInstance();
            c.setTimeInMillis(ForegroundApp.startOfDay(now));
            JSONArray out = new JSONArray();
            int n = Math.max(1, Math.min(30, days));
            for (int i = 0; i < n; i++) {
                long start = c.getTimeInMillis();
                long end = i == 0 ? now : start + 86_400_000L;
                String name = GuardStore.day(start);
                JSONObject d = store.dayFile(name);
                d.put("date", name);
                if (usage && !pkgs.isEmpty()) {
                    JSONObject u = new JSONObject();
                    for (Map.Entry<String, Double> e : fg.minutesBetween(start, end, pkgs).entrySet())
                        u.put(e.getKey(), Math.round(e.getValue() * 10) / 10.0);
                    d.put("usage", u);
                }
                out.put(d);
                c.add(Calendar.DAY_OF_MONTH, -1);
            }
            o.put("days", out);
            o.put("apps", watched == null ? new JSONArray() : watched);
            o.put("profile", settings.optJSONObject("profile"));
            o.put("check", settings.optJSONObject("check"));
            o.put("perf", settings.optJSONObject("perf"));
            StrainNet net = s != null ? s.net() : null;
            o.put("model", modelInfo(net));
            NudgePolicy policy = s != null ? s.policy() : NudgePolicy.fromText(store.text("policy"));
            JSONArray beliefs = new JSONArray();
            for (int ctx = 0; ctx < NudgePolicy.CONTEXTS; ctx++) {
                JSONArray row = new JSONArray();
                for (int a = 0; a < NudgePolicy.ACTIONS; a++) row.put(Math.round(policy.belief(ctx, a) * 100) / 100.0);
                beliefs.put(row);
            }
            o.put("policy", new JSONObject().put("shown", policy.shown()).put("taken", policy.taken())
                    .put("actions", new JSONArray(NudgePolicy.NAMES)).put("beliefs", beliefs));
        } catch (JSONException | RuntimeException e) {
            Log.w(TAG, "report", e);
        }
        return o.toString();
    }

    /** A label for StrainNet from the page: "eye" (0-100) or "reaction" (reaction time / the player's best). */
    @JavascriptInterface
    public void label(String kind, double value) {
        main.post(() -> {
            GuardService s = GuardService.instance();
            if (s != null) s.label(kind, value);
            else {
                if (idleNet == null) idleNet = GuardService.loadNet(activity, store);
                GuardService.applyLabel(activity, store, idleNet, kind, value);
            }
        });
    }

    /** Stops the Guard and deletes everything it stored on this phone. */
    @JavascriptInterface
    public void wipe() {
        main.post(() -> {
            GuardService s = GuardService.instance();
            if (s != null) s.stop();
            main.postDelayed(() -> {
                store.wipe();
                TestLog.delete();
                idleNet = null;
            }, 300);
        });
    }

    // ---------- the field-test log ----------

    /** Turns the test log on or off (see TestLog). Turning it off keeps what was recorded until it is sent or deleted. */
    @JavascriptInterface
    public void testLog(boolean on) {
        try {
            JSONObject s = store.settings();
            s.put("testLog", on);
            store.saveSettings(s);
        } catch (JSONException e) {
            Log.w(TAG, "testLog", e);
        }
        if (!on) TestLog.event("log_off");
        TestLog.init(activity, on);
        if (on) {
            TestLog.event("log_on");
            TestLog.device(activity);
        }
        reload(); // the service logs its settings and shows or hides Mark in its notification
    }

    /** Saves the log to Download/Cooldown as one .jsonl.gz file and opens the share sheet to send it. */
    @JavascriptInterface
    public void testLogSend() {
        new Thread(() -> {
            byte[] bytes;
            try {
                TestLog.event("log_sent");
                bytes = TestLog.bundle();
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "testLogSend", e);
                main.post(() -> Toast.makeText(activity, R.string.save_failed, Toast.LENGTH_SHORT).show());
                return;
            }
            String model = (Build.MANUFACTURER + "-" + Build.MODEL).replaceAll("[^A-Za-z0-9._-]+", "-");
            String name = "cooldown-testlog-" + model + "-" + new SimpleDateFormat("yyyyMMdd-HHmm", Locale.US).format(new Date()) + ".jsonl.gz";
            main.post(() -> sendFile(bytes, name));
        }, "guard-testlog-send").start();
    }

    private void sendFile(byte[] bytes, String name) {
        String type = "application/gzip";
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver cr = activity.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, type);
            v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + File.separator + "Cooldown");
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            try (OutputStream out = uri == null ? null : cr.openOutputStream(uri)) {
                if (out == null) throw new IOException("No Downloads folder");
                out.write(bytes);
                Toast.makeText(activity, activity.getString(R.string.saved_to, "Download/Cooldown/" + name), Toast.LENGTH_LONG).show();
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "testLog save", e);
                if (uri != null) cr.delete(uri, null, null);
            }
        }
        try {
            Uri shared = SharedFiles.put(activity, name, bytes);
            Intent send = new Intent(Intent.ACTION_SEND).setType(type)
                    .putExtra(Intent.EXTRA_STREAM, shared)
                    .putExtra(Intent.EXTRA_SUBJECT, "Cooldown test log " + Build.MODEL)
                    .putExtra(Intent.EXTRA_TEXT, "Cooldown Guard test log from " + Build.MANUFACTURER + " " + Build.MODEL
                            + " (numbers only, no camera images).");
            send.setClipData(ClipData.newRawUri(name, shared));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(Intent.createChooser(send, "Send the test log"));
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "testLog share", e);
            Toast.makeText(activity, R.string.share_failed, Toast.LENGTH_SHORT).show();
        }
    }

    /** Deletes everything the test log has recorded. */
    @JavascriptInterface
    public void testLogDelete() {
        TestLog.delete();
    }

    /** Whether the Guard should come back on: it was on, and everything it needs is still allowed. */
    boolean shouldResume() {
        try {
            JSONObject p = permissions();
            return store.settings().optBoolean("enabled") && GuardService.instance() == null
                    && p.getBoolean("camera") && p.getBoolean("usage") && p.getBoolean("overlay");
        } catch (JSONException e) {
            return false;
        }
    }
}
