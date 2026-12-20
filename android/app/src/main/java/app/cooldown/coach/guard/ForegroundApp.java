package app.cooldown.coach.guard;

import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.os.Build;
import android.os.Process;

import java.util.Calendar;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/**
 * Which app is on screen, and how long each watched app has been open today, from Android's usage events.
 * Needs the "Usage access" setting, which the player turns on once.
 */
public final class ForegroundApp {
    private final UsageStatsManager usm;
    private String current;
    private long lastQuery;

    public ForegroundApp(Context context) {
        this.usm = context.getSystemService(UsageStatsManager.class);
    }

    @SuppressWarnings("deprecation")
    public static boolean allowed(Context context) {
        AppOpsManager ops = context.getSystemService(AppOpsManager.class);
        int mode = Build.VERSION.SDK_INT >= 29
                ? ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName())
                : ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName());
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    private static boolean opened(int type) {
        return type == UsageEvents.Event.ACTIVITY_RESUMED; // same value as the older MOVE_TO_FOREGROUND
    }

    private static boolean closed(int type) {
        return type == UsageEvents.Event.ACTIVITY_PAUSED || type == UsageEvents.Event.ACTIVITY_STOPPED;
    }

    /** The package on screen now, or null if unknown. Call about once a second. */
    public String poll() {
        long now = System.currentTimeMillis();
        long from = lastQuery == 0 ? now - 10 * 60_000 : lastQuery - 2_000;
        lastQuery = now;
        if (usm == null) return current;
        UsageEvents events = usm.queryEvents(from, now);
        UsageEvents.Event e = new UsageEvents.Event();
        long newest = 0;
        while (events.hasNextEvent()) {
            events.getNextEvent(e);
            if (e.getTimeStamp() < newest) continue;
            if (opened(e.getEventType())) {
                current = e.getPackageName();
                newest = e.getTimeStamp();
            } else if (closed(e.getEventType()) && e.getPackageName().equals(current)) {
                // Paused with nothing resumed after it yet: keep it until the next app opens, as the screen still shows it.
                newest = e.getTimeStamp();
            }
        }
        return current;
    }

    public static long startOfDay(long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    /** Minutes on screen since midnight for each package in pkgs (all packages if pkgs is null). */
    public Map<String, Double> minutesToday(Set<String> pkgs) {
        long now = System.currentTimeMillis();
        return minutesBetween(startOfDay(now), now, pkgs);
    }

    public Map<String, Double> minutesBetween(long from, long to, Set<String> pkgs) {
        Map<String, Double> out = new HashMap<>();
        if (usm == null) return out;
        Map<String, Long> openSince = new HashMap<>();
        UsageEvents events = usm.queryEvents(from, to);
        UsageEvents.Event e = new UsageEvents.Event();
        String last = null;
        while (events.hasNextEvent()) {
            events.getNextEvent(e);
            String p = e.getPackageName();
            int type = e.getEventType();
            if (opened(type)) {
                // A newly resumed app closes the one before it, even if its pause came late or not at all.
                if (last != null && !last.equals(p)) add(out, openSince, last, e.getTimeStamp(), pkgs);
                if (!openSince.containsKey(p)) openSince.put(p, e.getTimeStamp());
                last = p;
            } else if (closed(type)) {
                add(out, openSince, p, e.getTimeStamp(), pkgs);
                if (p.equals(last)) last = null;
            } else if (type == UsageEvents.Event.SCREEN_NON_INTERACTIVE || type == UsageEvents.Event.DEVICE_SHUTDOWN) {
                for (String q : openSince.keySet().toArray(new String[0])) add(out, openSince, q, e.getTimeStamp(), pkgs);
                last = null;
            }
        }
        for (String q : openSince.keySet().toArray(new String[0])) add(out, openSince, q, to, pkgs);
        return out;
    }

    private static void add(Map<String, Double> out, Map<String, Long> openSince, String p, long t, Set<String> pkgs) {
        Long s = openSince.remove(p);
        if (s == null || t <= s || (pkgs != null && !pkgs.contains(p))) return;
        Double v = out.get(p);
        out.put(p, (v == null ? 0 : v) + (t - s) / 60_000.0);
    }
}
