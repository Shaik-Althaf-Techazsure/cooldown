package app.cooldown.coach;

import java.util.Calendar;
import java.util.TimeZone;

/** When a daily reminder is next due, in plain Java so ml/tests can check it. */
public final class ReminderTimes {
    private ReminderTimes() {}

    /** The next time the clock in this zone shows minuteOfDay, at least a minute from now. */
    public static long next(long now, int minuteOfDay, TimeZone zone) {
        Calendar c = Calendar.getInstance(zone);
        c.setTimeInMillis(now);
        c.set(Calendar.HOUR_OF_DAY, minuteOfDay / 60);
        c.set(Calendar.MINUTE, minuteOfDay % 60);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        if (c.getTimeInMillis() < now + 60_000) c.add(Calendar.DAY_OF_MONTH, 1); // a calendar day, so clock changes are right
        return c.getTimeInMillis();
    }

    /** 0 for Monday to 6 for Sunday, as the app's week plan counts. */
    public static int weekday(long at, TimeZone zone) {
        Calendar c = Calendar.getInstance(zone);
        c.setTimeInMillis(at);
        return (c.get(Calendar.DAY_OF_WEEK) + 5) % 7;
    }

    /** yyyy-MM-dd in this zone, to compare with the day the app says something was done. */
    public static String day(long at, TimeZone zone) {
        Calendar c = Calendar.getInstance(zone);
        c.setTimeInMillis(at);
        return String.format(java.util.Locale.ROOT, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }
}
