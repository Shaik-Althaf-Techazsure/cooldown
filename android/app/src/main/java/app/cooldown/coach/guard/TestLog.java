package app.cooldown.coach.guard;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
import android.util.Log;
import android.view.Display;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.zip.GZIPOutputStream;

/**
 * The field-test log. When the player turns it on (Guard tab → Test log), the Guard writes down what it did and what
 * it measured, one JSON object per line, so a test on a real phone can be checked afterwards (ml/fieldlog/analyze.py).
 * Numbers and events only: no camera images, no sound, and no app names except the apps the player chose to watch.
 * The files stay in the app's private storage (7 days, 40 MB at most) until the player sends or deletes them.
 */
public final class TestLog {
    private static final String TAG = "CooldownGuard";
    private static final String DIR = "testlog";
    private static final int KEEP_DAYS = 7;
    private static final long MAX_BYTES = 40L << 20;
    private static final long FLUSH_MS = 5000;
    /** Bump when the meaning of a field changes, so the analyser can tell old logs apart. */
    public static final int FORMAT = 1;

    private static final Object lock = new Object();
    private static final Object fileLock = new Object();
    private static final StringBuilder buf = new StringBuilder();
    private static File dir;
    private static volatile boolean on;
    private static Handler writer;
    private static boolean crashHandler;

    private TestLog() {
    }

    /** Turns the log on or off. Safe to call again with the same value. */
    public static void init(Context c, boolean enabled) {
        synchronized (lock) {
            if (dir == null) dir = new File(c.getApplicationContext().getFilesDir(), DIR);
            if (writer == null) {
                HandlerThread t = new HandlerThread("guard-testlog");
                t.start();
                writer = new Handler(t.getLooper());
            }
            if (enabled == on) return;
            on = enabled;
        }
        if (enabled) {
            catchCrashes();
            writer.post(TestLog::prune);
            writer.postDelayed(TestLog::flushLoop, FLUSH_MS);
        } else {
            writer.post(TestLog::flush);
        }
    }

    public static boolean enabled() {
        return on;
    }

    /** Records one event: its type, then key/value pairs. NaN becomes null; decimals keep two places. */
    public static void event(String type, Object... kv) {
        if (!on) return;
        JSONObject o = new JSONObject();
        try {
            o.put("t", System.currentTimeMillis()).put("ev", type);
            for (int i = 0; i + 1 < kv.length; i += 2) o.put(String.valueOf(kv[i]), clean(kv[i + 1]));
        } catch (JSONException e) {
            return;
        }
        line(o.toString());
    }

    /** Records an object built by the caller; the time and type are added in front. */
    public static void record(String type, JSONObject fields) {
        if (!on) return;
        try {
            JSONObject o = new JSONObject().put("t", System.currentTimeMillis()).put("ev", type);
            for (java.util.Iterator<String> it = fields.keys(); it.hasNext(); ) {
                String k = it.next();
                o.put(k, clean(fields.opt(k)));
            }
            line(o.toString());
        } catch (JSONException ignored) {
        }
    }

    /** A number fit for JSON: NaN and infinity become null, doubles are rounded to two decimals. */
    public static Object clean(Object v) {
        if (v == null) return JSONObject.NULL;
        if (v instanceof Double || v instanceof Float) {
            double d = ((Number) v).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) return JSONObject.NULL;
            return Math.round(d * 100) / 100.0;
        }
        return v;
    }

    private static void line(String s) {
        synchronized (lock) {
            if (!on) return;
            buf.append(s).append('\n');
            if (buf.length() > 256_000 && writer != null) writer.post(TestLog::flush);
        }
    }

    private static void flushLoop() {
        flush();
        if (on) writer.postDelayed(TestLog::flushLoop, FLUSH_MS);
    }

    /** Writes what is waiting to today's file. Safe from any thread. */
    public static void flush() {
        String text;
        synchronized (lock) {
            if (buf.length() == 0 || dir == null) return;
            text = buf.toString();
            buf.setLength(0);
        }
        synchronized (fileLock) {
            try {
                if (!dir.exists() && !dir.mkdirs()) return;
                if (size() > MAX_BYTES) return; // full: the analyser sees the gap and the size
                File f = new File(dir, "log-" + day(System.currentTimeMillis()) + ".jsonl");
                try (Writer w = new OutputStreamWriter(new FileOutputStream(f, true), StandardCharsets.UTF_8)) {
                    w.write(text);
                }
            } catch (IOException e) {
                Log.w(TAG, "testlog", e);
            }
        }
    }

    private static String day(long t) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(t));
    }

    private static File[] files() {
        File[] f = dir == null ? null : dir.listFiles((d, n) -> n.startsWith("log-") && n.endsWith(".jsonl"));
        if (f == null) return new File[0];
        Arrays.sort(f, (a, b) -> a.getName().compareTo(b.getName()));
        return f;
    }

    /** Bytes on disk. */
    public static long size() {
        long n = 0;
        for (File f : files()) n += f.length();
        return n;
    }

    /** How many days the log covers. */
    public static int days() {
        return files().length;
    }

    private static void prune() {
        synchronized (fileLock) {
            String oldest = day(System.currentTimeMillis() - KEEP_DAYS * 86_400_000L);
            for (File f : files()) {
                String d = f.getName().substring(4, 14);
                if (d.compareTo(oldest) < 0 && !f.delete()) Log.w(TAG, "testlog prune " + f.getName());
            }
        }
    }

    /** Deletes the whole log, and anything still waiting to be written. */
    public static void delete() {
        synchronized (lock) {
            buf.setLength(0);
        }
        synchronized (fileLock) {
            for (File f : files()) if (!f.delete()) Log.w(TAG, "testlog delete " + f.getName());
            File seen = dir == null ? null : new File(dir, "exit-seen");
            if (seen != null && seen.exists() && !seen.delete()) Log.w(TAG, "testlog delete exit-seen");
        }
    }

    /** Every day's lines, oldest first, in one gzip file for sending. */
    public static byte[] bundle() throws IOException {
        flush();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        synchronized (fileLock) {
            try (GZIPOutputStream gz = new GZIPOutputStream(out)) {
                byte[] b = new byte[65536];
                for (File f : files()) {
                    try (InputStream in = new FileInputStream(f)) {
                        for (int n; (n = in.read(b)) > 0; ) gz.write(b, 0, n);
                    }
                }
            }
        }
        return out.toByteArray();
    }

    // ---------- what the phone is ----------

    /** The phone, the app build and the screen: logged when the Guard starts. */
    public static void device(Context c) {
        if (!on) return;
        try {
            JSONObject o = new JSONObject()
                    .put("format", FORMAT)
                    .put("maker", Build.MANUFACTURER).put("brand", Build.BRAND).put("model", Build.MODEL)
                    .put("device", Build.DEVICE).put("sdk", Build.VERSION.SDK_INT).put("release", Build.VERSION.RELEASE)
                    .put("incremental", Build.VERSION.INCREMENTAL)
                    .put("tzMin", TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60_000);
            if (Build.VERSION.SDK_INT >= 31) o.put("soc", Build.SOC_MANUFACTURER + " " + Build.SOC_MODEL);
            PackageManager pm = c.getPackageManager();
            PackageInfo pi = pm.getPackageInfo(c.getPackageName(), 0);
            o.put("app", pi.versionName).put("appCode", pi.getLongVersionCode())
                    .put("installed", pi.lastUpdateTime)
                    .put("debug", (c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
            ActivityManager am = c.getSystemService(ActivityManager.class);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                o.put("ramMb", mi.totalMem >> 20).put("lowRamDevice", am.isLowRamDevice());
            }
            DisplayManager dm = c.getSystemService(DisplayManager.class);
            Display d = dm == null ? null : dm.getDisplay(Display.DEFAULT_DISPLAY);
            if (d != null) {
                float max = d.getRefreshRate();
                for (Display.Mode m : d.getSupportedModes()) max = Math.max(max, m.getRefreshRate());
                o.put("hz", Math.round(d.getRefreshRate())).put("hzMax", Math.round(max))
                        .put("screen", d.getMode().getPhysicalWidth() + "x" + d.getMode().getPhysicalHeight());
            }
            PowerManager power = c.getSystemService(PowerManager.class);
            if (power != null) o.put("batteryOptimised", !power.isIgnoringBatteryOptimizations(c.getPackageName()))
                    .put("powerSave", power.isPowerSaveMode());
            record("device", o);
        } catch (PackageManager.NameNotFoundException | JSONException | RuntimeException e) {
            event("device", "error", String.valueOf(e));
        }
    }

    /**
     * Why the app's process ended the last few times (Android 11 and later). Shows whether the phone killed the Guard
     * to save battery or memory, whether it crashed, or whether the player stopped it.
     */
    public static void exitReasons(Context c) {
        if (!on || Build.VERSION.SDK_INT < 30 || dir == null) return;
        try {
            ActivityManager am = c.getSystemService(ActivityManager.class);
            if (am == null) return;
            File seen = new File(dir, "exit-seen");
            long last = readLong(seen), newest = last;
            List<ApplicationExitInfo> list = am.getHistoricalProcessExitReasons(c.getPackageName(), 0, 10);
            for (int i = list.size() - 1; i >= 0; i--) { // oldest first
                ApplicationExitInfo x = list.get(i);
                if (x.getTimestamp() <= last) continue;
                event("exit", "at", x.getTimestamp(), "reason", reasonName(x.getReason()), "code", x.getReason(),
                        "status", x.getStatus(), "importance", x.getImportance(), "desc", x.getDescription(),
                        "pssKb", x.getPss(), "rssKb", x.getRss(), "process", x.getProcessName());
                newest = Math.max(newest, x.getTimestamp());
            }
            if (newest > last) {
                if (!dir.exists() && !dir.mkdirs()) return;
                try (Writer w = new OutputStreamWriter(new FileOutputStream(seen), StandardCharsets.UTF_8)) {
                    w.write(Long.toString(newest));
                }
            }
        } catch (IOException | RuntimeException e) {
            event("exit", "error", String.valueOf(e));
        }
    }

    private static long readLong(File f) {
        if (!f.exists()) return 0;
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[32];
            int n = in.read(b);
            return n <= 0 ? 0 : Long.parseLong(new String(b, 0, n, StandardCharsets.UTF_8).trim());
        } catch (IOException | NumberFormatException e) {
            return 0;
        }
    }

    /** ApplicationExitInfo reasons by number, so newer ones need no newer SDK. */
    static String reasonName(int r) {
        switch (r) {
            case 1: return "exit_self";
            case 2: return "signaled";
            case 3: return "low_memory";
            case 4: return "crash";
            case 5: return "crash_native";
            case 6: return "anr";
            case 7: return "initialization_failure";
            case 8: return "permission_change";
            case 9: return "excessive_resource_usage";
            case 10: return "user_requested";
            case 11: return "user_stopped";
            case 12: return "dependency_died";
            case 13: return "other";
            case 14: return "freezer";
            case 15: return "package_state_change";
            case 16: return "package_updated";
            default: return "unknown";
        }
    }

    // ---------- crashes ----------

    private static void catchCrashes() {
        synchronized (lock) {
            if (crashHandler) return;
            crashHandler = true;
        }
        Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                if (on) {
                    event("crash", "thread", t.getName(), "error", String.valueOf(e), "stack", stack(e));
                    flush();
                }
            } catch (Throwable ignored) {
                // The app is going down anyway; never hide the real crash.
            }
            if (previous != null) previous.uncaughtException(t, e);
        });
    }

    /** A stack trace as text, cut to 6,000 characters. */
    public static String stack(Throwable e) {
        StringWriter sw = new StringWriter();
        e.printStackTrace(new PrintWriter(sw));
        String s = sw.toString();
        return s.length() > 6000 ? s.substring(0, 6000) : s;
    }
}
