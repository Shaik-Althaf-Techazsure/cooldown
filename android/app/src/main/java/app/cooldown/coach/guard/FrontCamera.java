package app.cooldown.coach.guard;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CameraMetadata;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.OutputConfiguration;
import android.hardware.camera2.params.SessionConfiguration;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.SystemClock;
import android.util.Log;
import android.util.Range;
import android.util.Size;
import android.util.SizeF;

import java.nio.ByteBuffer;
import java.util.Collections;

/**
 * The front camera at about 640 x 480, a few frames a second, delivered as RGB pixels in memory.
 * Frames are handed to the listener and then overwritten by the next one: nothing is saved or sent.
 * All calls and callbacks run on the handler's thread.
 */
public final class FrontCamera {
    private static final String TAG = "CooldownGuard";

    public interface Listener {
        /** One frame: RGB bytes (3 per pixel), its size, a time in milliseconds and the mean brightness 0-255. */
        void onFrame(ByteBuffer rgb, int width, int height, long timeMs, double luma);

        /** The camera closed by itself (another app took it, or an error). The Guard tries again later. */
        void onCameraLost(String why);
    }

    private final CameraManager manager;
    private final Context context;
    private final Handler handler;
    private final Listener listener;

    private String id;
    private int sensorOrientation = 270;
    private int width = 640, height = 480;
    private double focalPx = Double.NaN;
    private Range<Integer> fpsRange;
    private boolean facePriority;

    private CameraDevice device;
    private CameraCaptureSession session;
    private ImageReader reader;
    private boolean streaming, wantStream;
    private int fps = 10;
    private long lastFrame;

    private byte[] yArr, uArr, vArr, rgbArr;
    private ByteBuffer rgb;

    public FrontCamera(Context context, Handler handler, Listener listener) {
        this.context = context;
        this.manager = context.getSystemService(CameraManager.class);
        this.handler = handler;
        this.listener = listener;
    }

    /** Finds the front camera and its frame size. False if the phone has none. */
    public boolean select() {
        try {
            for (String cid : manager.getCameraIdList()) {
                CameraCharacteristics c = manager.getCameraCharacteristics(cid);
                Integer facing = c.get(CameraCharacteristics.LENS_FACING);
                if (facing == null || facing != CameraMetadata.LENS_FACING_FRONT) continue;
                StreamConfigurationMap map = c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map == null) continue;
                id = cid;
                Integer so = c.get(CameraCharacteristics.SENSOR_ORIENTATION);
                sensorOrientation = so == null ? 270 : so;
                Size best = pickSize(map.getOutputSizes(ImageFormat.YUV_420_888));
                width = best.getWidth();
                height = best.getHeight();
                focalPx = focalPixels(c, width, height);
                fpsRange = pickFps(c.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES));
                int[] scenes = c.get(CameraCharacteristics.CONTROL_AVAILABLE_SCENE_MODES);
                if (scenes != null) for (int s : scenes) if (s == CameraMetadata.CONTROL_SCENE_MODE_FACE_PRIORITY) facePriority = true;
                return true;
            }
        } catch (CameraAccessException | RuntimeException e) {
            Log.w(TAG, "No front camera", e);
        }
        return false;
    }

    /** The 4:3 size closest to 640 x 480 (the face model needs no more, and less is easier on the battery). */
    private static Size pickSize(Size[] sizes) {
        Size best = new Size(640, 480);
        if (sizes == null || sizes.length == 0) return best;
        double bestScore = Double.MAX_VALUE;
        for (Size s : sizes) {
            int lo = Math.min(s.getWidth(), s.getHeight()), hi = Math.max(s.getWidth(), s.getHeight());
            double aspect = Math.abs(hi / (double) lo - 4 / 3.0);
            double score = Math.abs(hi - 640) + (aspect > 0.02 ? 2000 : 0) + (hi < 480 ? 1000 : 0);
            if (score < bestScore) {
                bestScore = score;
                best = s;
            }
        }
        return best;
    }

    /** The lowest frame-rate range that still reaches 10 a second, so the sensor runs no faster than needed. */
    private static Range<Integer> pickFps(Range<Integer>[] ranges) {
        if (ranges == null) return null;
        Range<Integer> best = null;
        for (Range<Integer> r : ranges) {
            if (r.getUpper() < 10) continue;
            if (best == null || r.getUpper() < best.getUpper() || (r.getUpper().equals(best.getUpper()) && r.getLower() > best.getLower())) best = r;
        }
        return best;
    }

    /** The lens's focal length in pixels of our frames, from the camera's own data. NaN if the phone does not say. */
    private static double focalPixels(CameraCharacteristics c, int w, int h) {
        float[] fl = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        SizeF phys = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        Size pixels = c.get(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE);
        Rect active = c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
        if (fl == null || fl.length == 0 || phys == null || pixels == null || active == null || phys.getWidth() <= 0) return Double.NaN;
        double pxPerMm = pixels.getWidth() / phys.getWidth();
        double fActive = fl[0] * pxPerMm;
        double f = fActive * Math.max(w, h) / (double) Math.max(active.width(), active.height());
        double norm = f / Math.max(w, h);
        return norm > 0.4 && norm < 1.6 ? f : Double.NaN; // reject nonsense from odd drivers
    }

    /** The chosen camera and its settings, for the test log. */
    public org.json.JSONObject info() {
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            o.put("id", id).put("w", width).put("h", height).put("sensorDeg", sensorOrientation)
                    .put("focalPx", TestLog.clean(focalPx)).put("facePriority", facePriority);
            if (fpsRange != null) o.put("fpsRange", fpsRange.toString());
        } catch (org.json.JSONException ignored) {
        }
        return o;
    }

    public int width() {
        return width;
    }

    public int height() {
        return height;
    }

    public double focalPx() {
        return focalPx;
    }

    public int sensorOrientation() {
        return sensorOrientation;
    }

    public boolean isOpen() {
        return device != null;
    }

    /** How long the last frame took to turn into RGB, in nanoseconds. */
    public long convertNs() {
        return convertNs;
    }

    public boolean isStreaming() {
        return streaming;
    }

    public void setFps(int fps) {
        this.fps = Math.max(2, Math.min(30, fps));
    }

    // The Guard asks for the camera every second, and those asks can queue up behind a slow face-model load. An open
    // that is already on its way is not started again (a second open would knock out the first), and every open and
    // close bumps the generation, so a late answer about an earlier camera is ignored.
    private boolean opening;
    private int generation;
    private volatile long convertNs;

    /** Opens the camera and starts frames. Safe to call again while open or opening. */
    public void start() {
        wantStream = true;
        if (device == null) {
            if (!opening) open();
            return;
        }
        if (session != null && !streaming) repeat();
    }

    /** Stops frames but keeps the camera open, for a short pause in the duty cycle. */
    public void pause() {
        wantStream = false;
        if (session == null || !streaming) return;
        try {
            session.stopRepeating();
        } catch (CameraAccessException | IllegalStateException e) {
            Log.w(TAG, "stopRepeating", e);
        }
        streaming = false;
    }

    private void open() {
        if (id == null && !select()) {
            listener.onCameraLost("no front camera");
            return;
        }
        if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            listener.onCameraLost("camera permission");
            return;
        }
        try {
            if (reader != null) reader.close();
            reader = ImageReader.newInstance(width, height, ImageFormat.YUV_420_888, 2);
            reader.setOnImageAvailableListener(this::onImage, handler);
            final int gen = ++generation;
            opening = true;
            manager.openCamera(id, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice d) {
                    if (gen != generation) { // closed while it was opening
                        d.close();
                        return;
                    }
                    opening = false;
                    device = d;
                    createSession();
                }

                @Override
                public void onDisconnected(CameraDevice d) {
                    d.close();
                    if (gen == generation) lost("disconnected");
                }

                @Override
                public void onError(CameraDevice d, int error) {
                    d.close();
                    if (gen == generation) lost("error " + error);
                }
            }, handler);
        } catch (CameraAccessException | SecurityException | IllegalArgumentException e) {
            Log.w(TAG, "openCamera", e);
            lost("open failed");
        }
    }

    private void createSession() {
        if (device == null || reader == null) return;
        final int gen = generation;
        try {
            OutputConfiguration out = new OutputConfiguration(reader.getSurface());
            SessionConfiguration config = new SessionConfiguration(SessionConfiguration.SESSION_REGULAR,
                    Collections.singletonList(out), handler::post, new CameraCaptureSession.StateCallback() {
                @Override
                public void onConfigured(CameraCaptureSession s) {
                    if (device == null || gen != generation) {
                        s.close();
                        return;
                    }
                    session = s;
                    if (wantStream) repeat();
                }

                @Override
                public void onConfigureFailed(CameraCaptureSession s) {
                    if (gen == generation) lost("configure failed");
                }
            });
            device.createCaptureSession(config);
        } catch (CameraAccessException | IllegalStateException | IllegalArgumentException e) {
            Log.w(TAG, "createSession", e);
            lost("session failed");
        }
    }

    private void repeat() {
        if (device == null || session == null || reader == null) return;
        try {
            CaptureRequest.Builder b = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            b.addTarget(reader.getSurface());
            if (fpsRange != null) b.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange);
            if (facePriority) {
                // Exposure tuned for the face, so a bright game screen behind it does not leave the eyes dark.
                b.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_USE_SCENE_MODE);
                b.set(CaptureRequest.CONTROL_SCENE_MODE, CameraMetadata.CONTROL_SCENE_MODE_FACE_PRIORITY);
            }
            session.setRepeatingRequest(b.build(), null, handler);
            streaming = true;
        } catch (CameraAccessException | IllegalStateException e) {
            Log.w(TAG, "setRepeatingRequest", e);
            lost("repeat failed");
        }
    }

    private void onImage(ImageReader r) {
        Image img;
        try {
            img = r.acquireLatestImage();
        } catch (IllegalStateException e) {
            return;
        }
        if (img == null) return;
        try {
            long now = SystemClock.uptimeMillis();
            if (now - lastFrame < 1000 / fps - 5) return; // keep to the frame rate the Guard asked for
            lastFrame = now;
            long c0 = System.nanoTime();
            double luma = toRgb(img);
            convertNs = System.nanoTime() - c0;
            listener.onFrame(rgb, img.getWidth(), img.getHeight(), now, luma);
        } catch (RuntimeException e) {
            Log.w(TAG, "frame", e);
        } finally {
            img.close();
        }
    }

    /** YUV 4:2:0 to packed RGB (full-range BT.601, as camera frames use). Returns the mean brightness. */
    private double toRgb(Image img) {
        int w = img.getWidth(), h = img.getHeight();
        Image.Plane[] p = img.getPlanes();
        ByteBuffer yb = p[0].getBuffer(), ub = p[1].getBuffer(), vb = p[2].getBuffer();
        if (yArr == null || yArr.length < yb.remaining()) yArr = new byte[yb.remaining()];
        if (uArr == null || uArr.length < ub.remaining()) uArr = new byte[ub.remaining()];
        if (vArr == null || vArr.length < vb.remaining()) vArr = new byte[vb.remaining()];
        int yLen = yb.remaining(), uLen = ub.remaining(), vLen = vb.remaining();
        yb.get(yArr, 0, yLen);
        ub.get(uArr, 0, uLen);
        vb.get(vArr, 0, vLen);
        int yRow = p[0].getRowStride();
        int uvRow = p[1].getRowStride(), uvPix = p[1].getPixelStride();
        if (rgbArr == null || rgbArr.length != w * h * 3) {
            rgbArr = new byte[w * h * 3];
            rgb = ByteBuffer.allocateDirect(w * h * 3);
        }
        double luma = Yuv.toRgb(yArr, yRow, uArr, vArr, uLen, vLen, uvRow, uvPix, w, h, rgbArr);
        rgb.clear();
        rgb.put(rgbArr);
        rgb.rewind();
        return luma;
    }

    private void lost(String why) {
        close();
        listener.onCameraLost(why);
    }

    /** Closes the camera; the privacy dot goes off. */
    public void close() {
        generation++;
        opening = false;
        streaming = false;
        wantStream = false;
        if (session != null) {
            try {
                session.close();
            } catch (RuntimeException ignored) {
            }
            session = null;
        }
        if (device != null) {
            device.close();
            device = null;
        }
        if (reader != null) {
            reader.close();
            reader = null;
        }
    }
}
