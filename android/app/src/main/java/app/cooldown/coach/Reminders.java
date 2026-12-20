package app.cooldown.coach;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.TimeZone;

/**
 * The posture coach's daily reminders. The page sends the whole list each time something changes (js/fit.js):
 * [{"id": "posture", "minute": 540, "title": "...", "texts": ["Monday's text", ... 7], "done": "2026-12-20"}].
 * Each one is an ordinary alarm, so Android may show it a few minutes late to save battery. Nothing runs in between.
 */
public final class Reminders extends BroadcastReceiver {
    private static final String TAG = "CooldownReminders";
    private static final String PREFS = "reminders";
    private static final String CHANNEL = "coach";
    private static final String ACTION = "app.cooldown.coach.REMIND";
    private static final int MOST = 12;
    private static final int FIRST_NOTE_ID = 400; // the Guard uses lower numbers

    /** Saves the list and sets its alarms, or clears them all for an empty list. */
    static void set(Context c, String json) throws JSONException {
        JSONArray all = new JSONArray(json);
        JSONArray keep = new JSONArray();
        for (int i = 0; i < Math.min(MOST, all.length()); i++) {
            JSONObject o = all.getJSONObject(i);
            int minute = o.getInt("minute");
            if (minute < 0 || minute > 1439 || o.getJSONArray("texts").length() != 7) continue;
            keep.put(o);
        }
        prefs(c).edit().putString("items", keep.toString()).apply();
        schedule(c, keep);
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONArray items(Context c) {
        try {
            return new JSONArray(prefs(c).getString("items", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static PendingIntent alarm(Context c, int slot) {
        Intent i = new Intent(c, Reminders.class).setAction(ACTION).putExtra("slot", slot);
        return PendingIntent.getBroadcast(c, slot, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static void schedule(Context c, JSONArray items) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        for (int slot = 0; slot < MOST; slot++) {
            JSONObject o = items.optJSONObject(slot);
            if (o == null) am.cancel(alarm(c, slot));
            else set(c, am, slot, o);
        }
    }

    private static void set(Context c, AlarmManager am, int slot, JSONObject o) {
        long at = ReminderTimes.next(System.currentTimeMillis(), o.optInt("minute"), TimeZone.getDefault());
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(c, slot));
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        JSONArray items = items(c);
        if (!ACTION.equals(intent.getAction())) { // the phone restarted, the app was updated, or its clock changed
            schedule(c, items);
            return;
        }
        int slot = intent.getIntExtra("slot", -1);
        JSONObject o = items.optJSONObject(slot);
        if (o == null) return; // turned off since
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am != null) set(c, am, slot, o); // tomorrow's
        long now = System.currentTimeMillis();
        if (ReminderTimes.day(now, TimeZone.getDefault()).equals(o.optString("done"))) return; // already done today
        JSONArray texts = o.optJSONArray("texts");
        String text = texts == null ? "" : texts.optString(ReminderTimes.weekday(now, TimeZone.getDefault()));
        if (!text.isEmpty()) show(c, FIRST_NOTE_ID + ("nudge".equals(o.optString("id")) ? MOST : slot), o.optString("title"), text);
    }

    private static void show(Context c, int id, String title, String text) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || !nm.areNotificationsEnabled()) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, c.getString(R.string.reminders), NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class).putExtra("route", "fit")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            nm.notify(id, new Notification.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_guard).setContentTitle(title).setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setContentIntent(PendingIntent.getActivity(c, FIRST_NOTE_ID, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
                    .setAutoCancel(true).build());
        } catch (RuntimeException e) {
            Log.w(TAG, "show", e);
        }
    }
}
