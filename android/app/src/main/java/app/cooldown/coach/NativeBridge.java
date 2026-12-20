package app.cooldown.coach;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native features for the page, as window.CooldownNative. Android's WebView has no voice, share sheet, file
 * downloads or wake lock of its own, so web/native/bridge.js routes those browser APIs here.
 * Methods run on a WebView background thread; anything touching the screen is posted to the main thread.
 */
final class NativeBridge {
    private final MainActivity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private TextToSpeech tts;
    private boolean ttsReady;
    private String[] pendingSpeech; // text, language tag, rate, utterance id: said once the voice engine is ready
    private final ExecutorService net = Executors.newFixedThreadPool(2); // a slow AI answer does not hold up the rest

    NativeBridge(MainActivity activity) {
        this.activity = activity;
    }

    void attach(WebView web) {
        this.web = web;
    }

    @JavascriptInterface
    public String appVersion() {
        return BuildConfig.VERSION_NAME;
    }

    // ---------- screen ----------

    @JavascriptInterface
    public void setOrientation(String mode) {
        main.post(() -> activity.setOrientation(mode));
    }

    @JavascriptInterface
    public void keepScreenOn(boolean on) {
        main.post(() -> activity.keepScreenOn(on));
    }

    @JavascriptInterface
    public void openAppSettings() {
        main.post(activity::openAppSettings);
    }

    // ---------- battery and haptics ----------

    /** {"level": 0-100, "charging": true|false}, read from the sticky battery broadcast (needs no permission). */
    @JavascriptInterface
    public String battery() {
        JSONObject o = new JSONObject();
        try {
            Intent b = activity.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int level = b == null ? -1 : b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = b == null ? -1 : b.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
            int status = b == null ? -1 : b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            o.put("level", level >= 0 && scale > 0 ? Math.round(level * 100f / scale) : 100);
            o.put("charging", status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
        } catch (JSONException e) {
            Log.w(MainActivity.TAG, "battery", e);
        }
        return o.toString();
    }

    /** Takes the web Vibration API's pattern: [on, off, on, ...] in milliseconds. */
    @JavascriptInterface
    public void vibrate(String patternJson) {
        try {
            JSONArray a = new JSONArray(patternJson);
            Vibrator v = activity.getSystemService(Vibrator.class);
            if (v == null || !v.hasVibrator()) return;
            if (a.length() == 0 || (a.length() == 1 && a.getLong(0) <= 0)) {
                v.cancel();
                return;
            }
            long[] timings = new long[a.length() + 1]; // Android's pattern starts with a pause
            for (int i = 0; i < a.length(); i++) timings[i + 1] = Math.max(0, Math.min(5000, a.getLong(i)));
            v.vibrate(VibrationEffect.createWaveform(timings, -1));
        } catch (JSONException | RuntimeException e) {
            Log.w(MainActivity.TAG, "vibrate", e);
        }
    }

    // ---------- voice ----------

    @JavascriptInterface
    public void speak(String text, String lang, float rate, String id) {
        main.post(() -> {
            if (tts == null) startVoice();
            if (!ttsReady) {
                pendingSpeech = new String[]{text, lang, String.valueOf(rate), id};
                return;
            }
            say(text, lang, rate, id);
        });
    }

    @JavascriptInterface
    public void stopSpeaking() {
        main.post(() -> {
            pendingSpeech = null;
            if (tts != null) tts.stop();
        });
    }

    private void startVoice() {
        tts = new TextToSpeech(activity, status -> main.post(() -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            String[] p = pendingSpeech;
            pendingSpeech = null;
            if (p == null) return;
            if (ttsReady) say(p[0], p[1], Float.parseFloat(p[2]), p[3]);
            else {
                ttsEvent(p[3], "error");
                Toast.makeText(activity, R.string.no_voice, Toast.LENGTH_LONG).show();
            }
        }));
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String id) {
                ttsEvent(id, "start");
            }

            @Override
            public void onDone(String id) {
                ttsEvent(id, "end");
            }

            @Override
            public void onStop(String id, boolean interrupted) {
                ttsEvent(id, "end");
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onError(String id) {
                ttsEvent(id, "error");
            }
        });
    }

    /** Hindi uses a Hindi voice if the phone has one; English and Hinglish use Indian English, then any English. */
    private void say(String text, String lang, float rate, String id) {
        Locale wanted = Locale.forLanguageTag(lang == null || lang.isEmpty() ? "en-IN" : lang);
        Locale[] tries = {wanted, new Locale(wanted.getLanguage()), new Locale("en", "IN"), Locale.ENGLISH};
        for (Locale l : tries) {
            if (tts.isLanguageAvailable(l) >= TextToSpeech.LANG_AVAILABLE) {
                tts.setLanguage(l);
                break;
            }
        }
        tts.setSpeechRate(rate > 0 ? rate : 1f);
        Bundle params = new Bundle();
        params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, id);
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, id);
    }

    private void ttsEvent(String id, String type) {
        main.post(() -> {
            if (web != null) web.evaluateJavascript("window.__cooldownTtsEvent && window.__cooldownTtsEvent("
                    + JSONObject.quote(id) + "," + JSONObject.quote(type) + ")", null);
        });
    }

    // ---------- Cooldown Care (the doctor-sharing server) ----------

    /**
     * One request to a Cooldown Care server, for the account, check-up and posture coach screens. The page is served from
     * a secure origin that may not call a plain-HTTP demo server, so the request goes from here. Only Cooldown Care API
     * paths are allowed, over HTTPS, or plain HTTP to this phone itself (a laptop server reached through adb reverse).
     * The answer comes back through window.__cooldownHttp(id, status, body); status 0 means no connection.
     */
    @JavascriptInterface
    public void careRequest(String id, String method, String url, String token, String body) {
        boolean ok = careUrlAllowed(url) && method.matches("GET|POST|PATCH|DELETE");
        request("window.__cooldownHttp", id, ok, method, url, token, body);
    }

    /**
     * Asks an AI service for a posture plan with the player's own key, which the page keeps encrypted. The service does
     * not let web pages call it, so the request goes from here: HTTPS only, and only to the Anthropic Messages path.
     * The answer comes back through window.__cooldownAiDone(id, status, body).
     */
    @JavascriptInterface
    public void aiRequest(String id, String url, String key, String body) {
        request("window.__cooldownAiDone", id, aiUrlAllowed(url), "POST", url, key, body);
    }

    private void request(String callback, String id, boolean allowed, String method, String url, String token, String body) {
        net.execute(() -> {
            int status = 0;
            String text = "";
            HttpURLConnection c = null;
            try {
                if (!allowed) throw new IOException("Address not allowed");
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(false); // a redirect would carry the token or key to another address
                c.setConnectTimeout(8000);
                c.setReadTimeout(125000); // an AI can think for a while, and a free host can take a minute to wake up
                c.setRequestMethod(method);
                c.setRequestProperty("Accept", "application/json");
                c.setRequestProperty("User-Agent", "api-client/1.0");
                if (token != null && !token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
                if (url.endsWith("/v1/messages")) c.setRequestProperty("anthropic-version", "2023-06-01");
                if (body != null && !body.isEmpty()) {
                    byte[] b = body.getBytes(StandardCharsets.UTF_8);
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    c.setFixedLengthStreamingMode(b.length);
                    try (OutputStream o = c.getOutputStream()) { o.write(b); }
                }
                status = c.getResponseCode();
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                if (in != null) {
                    try (InputStream i = in) {
                        ByteArrayOutputStream buf = new ByteArrayOutputStream();
                        byte[] chunk = new byte[8192];
                        int n;
                        while ((n = i.read(chunk)) > 0 && buf.size() < 1_000_000) buf.write(chunk, 0, n);
                        text = buf.toString("UTF-8");
                    }
                }
            } catch (Exception e) {
                status = 0;
                text = ""; // the page says it in its own words
                Log.w("CooldownCare", "request failed: " + e.getClass().getSimpleName());
            } finally {
                if (c != null) c.disconnect();
            }
            final String js = callback + " && " + callback + "(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + ")";
            main.post(() -> { if (web != null) web.evaluateJavascript(js, null); });
        });
    }

    static boolean aiUrlAllowed(String url) {
        Uri u = Uri.parse(String.valueOf(url));
        String path = u.getPath();
        return "https".equals(u.getScheme()) && u.getHost() != null && u.getUserInfo() == null && u.getQuery() == null
                && path != null && path.endsWith("/v1/messages") && !path.contains("..");
    }

    // ---------- reminders ----------

    /** Replaces the posture coach's daily reminders (see Reminders). An empty list turns them all off. */
    @JavascriptInterface
    public void setReminders(String json) {
        try {
            Reminders.set(activity.getApplicationContext(), json);
        } catch (JSONException | RuntimeException e) {
            Log.w(MainActivity.TAG, "setReminders", e);
        }
    }

    static boolean careUrlAllowed(String url) {
        Uri u;
        try {
            u = Uri.parse(url);
        } catch (Exception e) {
            return false;
        }
        String host = u.getHost();
        String path = u.getPath();
        if (host == null || path == null || !path.startsWith("/api/v1/") || path.contains("..") || u.getUserInfo() != null) return false;
        if ("https".equals(u.getScheme())) return true;
        return "http".equals(u.getScheme()) && (host.equals("localhost") || host.equals("127.0.0.1") || host.equals("10.0.2.2"));
    }

    // ---------- share and save ----------

    /** Opens Android's share sheet with text and, optionally, one file (base64). */
    @JavascriptInterface
    public void share(String title, String text, String base64, String mime, String name) {
        main.post(() -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                if (base64 != null && !base64.isEmpty()) {
                    Uri uri = SharedFiles.put(activity, name, Base64.decode(base64, Base64.DEFAULT));
                    send.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.setClipData(ClipData.newRawUri(name, uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else {
                    send.setType("text/plain");
                }
                if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
                if (title != null && !title.isEmpty()) send.putExtra(Intent.EXTRA_TITLE, title);
                activity.startActivity(Intent.createChooser(send, title));
            } catch (IOException | RuntimeException e) {
                Log.w(MainActivity.TAG, "share", e);
                Toast.makeText(activity, R.string.share_failed, Toast.LENGTH_SHORT).show();
            }
        });
    }

    /** Saves a file (base64) to Download/Cooldown. Before Android 10 it opens the share sheet instead. */
    @JavascriptInterface
    public void saveFile(String base64, String mime, String name) {
        main.post(() -> {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
            if (Build.VERSION.SDK_INT < 29) {
                share(name, "", base64, type, name);
                return;
            }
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
                Log.w(MainActivity.TAG, "saveFile", e);
                if (uri != null) cr.delete(uri, null, null);
                Toast.makeText(activity, R.string.save_failed, Toast.LENGTH_SHORT).show();
            }
        });
    }

    void shutdown() {
        main.removeCallbacksAndMessages(null);
        if (tts != null) tts.shutdown();
        tts = null;
    }
}
