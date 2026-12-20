package app.cooldown.coach.guard;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The Guard's files, encrypted with a key that never leaves the phone's keystore. Only numbers are stored:
 * settings, each day's totals per app, the nudge policy and StrainNet's personal correction. No pictures, ever.
 */
public final class GuardStore {
    private static final String TAG = "CooldownGuard";
    private static final String ALIAS = "cooldown_guard";
    private static final int KEEP_DAYS = 60;

    private final File dir;

    public GuardStore(Context context) {
        dir = new File(context.getFilesDir(), "guard");
        //noinspection ResultOfMethodCallIgnored
        new File(dir, "days").mkdirs();
    }

    public static String today() {
        return day(System.currentTimeMillis());
    }

    public static String day(long ms) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date(ms));
    }

    // ---------- named files ----------

    public synchronized JSONObject settings() {
        return json(read("settings"));
    }

    public synchronized void saveSettings(JSONObject s) {
        write("settings", s.toString());
    }

    public synchronized JSONObject dayFile(String day) {
        return json(read("days/" + day));
    }

    public synchronized void saveDay(String day, JSONObject d) {
        write("days/" + day, d.toString());
    }

    public synchronized String text(String name) {
        return read(name);
    }

    public synchronized void saveText(String name, String text) {
        write(name, text);
    }

    /** Deletes days older than two months. */
    public synchronized void prune() {
        String[] names = new File(dir, "days").list();
        if (names == null) return;
        String oldest = day(System.currentTimeMillis() - KEEP_DAYS * 86_400_000L);
        for (String n : names) {
            if (n.compareTo(oldest) < 0) //noinspection ResultOfMethodCallIgnored
                new File(dir, "days/" + n).delete();
        }
    }

    /** Deletes everything the Guard has stored. */
    public synchronized void wipe() {
        deleteTree(dir);
        //noinspection ResultOfMethodCallIgnored
        new File(dir, "days").mkdirs();
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private static JSONObject json(String text) {
        if (text == null) return new JSONObject();
        try {
            return new JSONObject(text);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    // ---------- encryption ----------

    private String read(String name) {
        File f = new File(dir, name);
        if (!f.exists()) return null;
        try {
            byte[] all = Files.readAllBytes(f.toPath());
            if (all.length < 13) return null;
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Arrays.copyOfRange(all, 0, 12)));
            return new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8);
        } catch (IOException | GeneralSecurityException e) {
            Log.w(TAG, "Could not read " + name, e);
            return null;
        }
    }

    private void write(String name, String text) {
        File f = new File(dir, name);
        File tmp = new File(dir, name + ".tmp");
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = c.getIV();
            byte[] body = c.doFinal(text.getBytes(StandardCharsets.UTF_8));
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(iv);
                out.write(body);
                out.getFD().sync();
            }
            if (!tmp.renameTo(f)) throw new IOException("rename failed");
        } catch (IOException | GeneralSecurityException e) {
            Log.w(TAG, "Could not save " + name, e);
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    private SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        KeyStore.Entry e = ks.getEntry(ALIAS, null);
        if (e instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) e).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return g.generateKey();
    }
}
