package app.cooldown.coach.guard;

import android.content.Context;

import com.google.mediapipe.framework.image.ByteBufferImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.components.containers.Category;
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.core.Delegate;
import com.google.mediapipe.tasks.vision.core.ImageProcessingOptions;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker;
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarkerResult;

import java.nio.ByteBuffer;
import java.util.List;

/**
 * Reads a face from one camera frame with Google's MediaPipe face model (the same model the web app uses), and
 * turns it into the numbers the signal engine needs: blink, gaze, viewing distance and head pitch.
 * The maths matches js/vision.js, with one addition: the head angles are measured against the line of the
 * eyes, so they stay right whichever way the phone is turned.
 */
public final class FaceReader implements AutoCloseable {
    /** The face model, bundled in the APK with the web app. */
    public static final String MODEL = "www/vendor/face_landmarker.task";
    static final double IRIS_MM = 11.7;
    static final double DEFAULT_FNORM = 0.714;
    private static final double DEG = 180 / Math.PI;

    private final FaceLandmarker landmarker;
    private long lastT;

    /** Where the face model runs: "gpu" (the graphics chip, far less CPU and battery) or "cpu". */
    public final String delegate;
    /** Why the GPU could not be used, or null. */
    public final String gpuError;

    /** Extra readings for the Guard itself (not part of the signal engine's frame). */
    public double yaw = Double.NaN;
    public boolean lookingAway = true;

    /** Loads the face model on the GPU when tryGpu and the phone allows it, otherwise on the CPU. */
    public FaceReader(Context context, boolean tryGpu) {
        FaceLandmarker lm = null;
        String err = null;
        if (tryGpu) {
            try {
                lm = FaceLandmarker.createFromOptions(context, options(Delegate.GPU));
            } catch (RuntimeException | LinkageError e) {
                err = String.valueOf(e);
            }
        }
        delegate = lm != null ? "gpu" : "cpu";
        if (lm == null) lm = FaceLandmarker.createFromOptions(context, options(Delegate.CPU));
        landmarker = lm;
        gpuError = err;
    }

    private static FaceLandmarker.FaceLandmarkerOptions options(Delegate where) {
        BaseOptions base = BaseOptions.builder().setModelAssetPath(MODEL).setDelegate(where).build();
        return FaceLandmarker.FaceLandmarkerOptions.builder()
                .setBaseOptions(base)
                .setRunningMode(RunningMode.VIDEO)
                .setNumFaces(1)
                .setMinFaceDetectionConfidence(0.5f)
                .setMinFacePresenceConfidence(0.5f)
                .setMinTrackingConfidence(0.5f)
                .setOutputFaceBlendshapes(true)
                .setOutputFacialTransformationMatrixes(true)
                .build();
    }

    /**
     * Reads one frame into out. rotation turns the frame upright (degrees clockwise); focalPx is the lens's focal
     * length in this frame's pixels.
     */
    public void read(ByteBuffer rgb, int w, int h, int rotation, long timeMs, double focalPx, SignalEngine.Frame out) {
        long t = Math.max(timeMs, lastT + 1); // the video mode needs rising timestamps
        lastT = t;
        MPImage image = new ByteBufferImageBuilder(rgb, w, h, MPImage.IMAGE_FORMAT_RGB).build();
        ImageProcessingOptions opts = ImageProcessingOptions.builder().setRotationDegrees(rotation).build();
        FaceLandmarkerResult res = landmarker.detectForVideo(image, opts, t);
        out.t = timeMs;
        out.face = false;
        out.blink = out.gazeAway = out.distanceCm = out.pitch = Double.NaN;
        yaw = Double.NaN;
        lookingAway = true;
        if (res.faceLandmarks().isEmpty()) return;
        List<NormalizedLandmark> lm = res.faceLandmarks().get(0);
        out.face = true;

        if (res.faceBlendshapes().isPresent() && !res.faceBlendshapes().get().isEmpty()) {
            double bl = 0, br = 0, gaze = 0;
            for (Category c : res.faceBlendshapes().get().get(0)) {
                String n = c.categoryName();
                double s = c.score();
                if (n.equals("eyeBlinkLeft")) bl = s;
                else if (n.equals("eyeBlinkRight")) br = s;
                else if (n.startsWith("eyeLookOut") || n.startsWith("eyeLookIn") || n.startsWith("eyeLookUp")) gaze = Math.max(gaze, s);
            }
            out.blink = (bl + br) / 2;
            out.gazeAway = gaze;
        }

        // Are the landmarks measured in the upright frame or in the camera's own? The line between the outer eye
        // corners (33, 263) is level in the upright frame, so its direction tells, and gives the angle to undo.
        boolean turned = rotation % 180 != 0;
        double uw = turned ? h : w, uh = turned ? w : h;
        double ex = (lm.get(263).x() - lm.get(33).x()) * uw, ey = (lm.get(263).y() - lm.get(33).y()) * uh;
        double pxW = uw, pxH = uh;
        if (turned && Math.abs(ey) > Math.abs(ex)) {
            pxW = w;
            pxH = h;
            ex = (lm.get(263).x() - lm.get(33).x()) * pxW;
            ey = (lm.get(263).y() - lm.get(33).y()) * pxH;
        }
        double theta = Math.atan2(ey, ex);

        // Viewing distance from the iris, which is about 11.7 mm wide in nearly everyone.
        if (lm.size() > 477) {
            double iris = (dist(lm, 469, 471, pxW, pxH) + dist(lm, 474, 476, pxW, pxH)) / 2;
            double f = Double.isNaN(focalPx) ? DEFAULT_FNORM * Math.max(w, h) : focalPx;
            if (iris > 1) out.distanceCm = f * IRIS_MM / iris / 10;
        }

        // Head pose from the 4 x 4 transformation matrix: its third column is the way the face points.
        if (res.facialTransformationMatrixes().isPresent() && !res.facialTransformationMatrixes().get().isEmpty()) {
            float[] m = res.facialTransformationMatrixes().get().get(0);
            if (m.length >= 16) {
                boolean colMajor = Math.abs(m[12]) + Math.abs(m[13]) + Math.abs(m[14]) >= Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11]);
                double fx = colMajor ? m[8] : m[2], fy = colMajor ? m[9] : m[6], fz = colMajor ? m[10] : m[10];
                double n = Math.sqrt(fx * fx + fy * fy + fz * fz);
                if (n > 0) {
                    fx /= n;
                    fy /= n;
                    fz /= n;
                    // Undo the frame's turn (and the head's own roll): up is measured square to the eye line.
                    double c = Math.cos(theta), s = Math.sin(theta);
                    double fyUp = fx * s + fy * c, fxUp = fx * c - fy * s;
                    out.pitch = -Math.asin(Math.max(-1, Math.min(1, fyUp))) * DEG;
                    yaw = Math.atan2(fxUp, fz) * DEG;
                }
            }
        }
        lookingAway = (!Double.isNaN(yaw) && Math.abs(yaw) > 35) || (!Double.isNaN(out.gazeAway) && out.gazeAway > 0.65);
    }

    private static double dist(List<NormalizedLandmark> lm, int a, int b, double w, double h) {
        double dx = (lm.get(a).x() - lm.get(b).x()) * w, dy = (lm.get(a).y() - lm.get(b).y()) * h;
        return Math.sqrt(dx * dx + dy * dy);
    }

    @Override
    public void close() {
        landmarker.close();
    }
}
