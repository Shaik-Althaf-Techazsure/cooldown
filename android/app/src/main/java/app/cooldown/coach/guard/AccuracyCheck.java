package app.cooldown.coach.guard;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The accuracy check: about two minutes in which the player holds the phone at two known distances, blinks on ten
 * buzzes and holds two neck postures. It measures how far off the Guard is for this face and this phone, and sets the
 * corrections. The Guard runs the steps and feeds it frames; this class only keeps the numbers and does the sums, so it
 * is checked on a computer (ml/tests/GuardTest.java). Plain Java, no Android.
 *
 * Ground truth: a ruler or a sheet of A4 paper (29.7 x 21 cm) for distance, the buzz times for blinks, and "head level,
 * phone upright at eye level" for a neck bend of 0. Each distance hold checks the other: 30 cm must read 1.5 times 20 cm
 * whatever the lens, so a hold that was off shows up and sets no correction.
 */
public final class AccuracyCheck {
    public static final int INTRO = 0, DIST_FAR = 1, DIST_NEAR = 2, BLINKS = 3, NECK_UP = 4, NECK_DOWN = 5, DONE = 6;
    public static final double FAR_CM = 30, NEAR_CM = 20;
    public static final int CUES = 10;
    public static final long CUE_GAP_MS = 2500;
    /** A blink counts for a buzz when it ends this long after it: reaction (about 0.3 s) plus the blink itself. */
    public static final long HIT_FROM_MS = 100, HIT_TO_MS = 2000;
    /** Fewer face frames than this in a capture and the step is asked again. */
    public static final int MIN_FACE_FRAMES = 12;
    /** A scale outside this range means a bad capture (wrong distance, another face), not a real correction. */
    public static final double SCALE_MIN = 0.6, SCALE_MAX = 1.6;
    /** The far reading over the near one must be within this share of 30/20 for the holds to be trusted. */
    public static final double RATIO_TOL = 0.15;
    /** A capture that moved more than this is asked again: the middle half of distance readings spread over 10% of
     *  the median, or of neck readings over 8 degrees. The middle half, so a few stray frames do not count. */
    public static final double MOVED_DIST = 0.10, MOVED_DEG = 8;
    /** Looking down must read at least this many degrees more than eye level. */
    public static final double NECK_MIN_DEG = 15;

    private int step = INTRO;
    private boolean capturing;
    private long captureStart;
    private int frames, faceFrames;
    private final List<Double> values = new ArrayList<>(), pitches = new ArrayList<>(), tilts = new ArrayList<>();
    private final long[] cueAt = new long[CUES];
    private final double[] cuePeak = new double[CUES];
    private int cues;
    private final List<Long> fullAt = new ArrayList<>(), partialAt = new ArrayList<>();

    /** Medians of the captures; NaN until that step is done. Distances are as measured before any correction.
     *  Neck values are the head's bend against the world (face pitch to the camera plus the phone's lean), before
     *  any zero is taken off. */
    public double far = Double.NaN, near = Double.NaN, neckUp = Double.NaN, neckDown = Double.NaN;
    /** Medians of face pitch and phone lean in each neck hold, for the log. */
    public double pitchUp = Double.NaN, tiltUp = Double.NaN, pitchDown = Double.NaN, tiltDown = Double.NaN;
    public int retries;
    /** Why the last capture was asked again: "face" (not seen for long enough) or "moved". */
    public String lastFail = "";
    /** Count, 10th, 50th and 90th percentile of the last capture's readings, for the log. */
    public double[] lastStats = {0, Double.NaN, Double.NaN, Double.NaN};

    public synchronized int step() {
        return step;
    }

    public synchronized boolean capturing() {
        return capturing;
    }

    /** How long the step's capture runs, in ms. */
    public static long captureMs(int step) {
        switch (step) {
            case DIST_FAR:
            case DIST_NEAR:
                return 5000;
            case BLINKS:
                return CUES * CUE_GAP_MS + 1500;
            case NECK_UP:
            case NECK_DOWN:
                return 4000;
            default:
                return 0;
        }
    }

    /** Moves on from the intro, or starts capturing the current step. */
    public synchronized void ready(long now) {
        if (step == INTRO) {
            step = DIST_FAR;
            return;
        }
        if (step == DONE || capturing) return;
        capturing = true;
        captureStart = now;
        frames = faceFrames = 0;
        lastStats = new double[]{0, Double.NaN, Double.NaN, Double.NaN};
        values.clear();
        pitches.clear();
        tilts.clear();
        if (step == BLINKS) {
            cues = 0;
            fullAt.clear();
            partialAt.clear();
            Arrays.fill(cuePeak, Double.NaN);
        }
    }

    public synchronized long captureLeftMs(long now) {
        return capturing ? Math.max(0, captureStart + captureMs(step) - now) : 0;
    }

    /**
     * One camera frame. distanceCm is the uncorrected reading; pitch is the face's pitch to the camera and tilt the
     * phone's lean, in degrees; blink the eye-closure score (0 open .. 1 closed); t the frame's time. NaN when not
     * measured.
     */
    public synchronized void frame(boolean face, double distanceCm, double pitch, double tilt, double blink, long t) {
        if (!capturing) return;
        frames++;
        if (!face) return;
        faceFrames++;
        if (step == DIST_FAR || step == DIST_NEAR) {
            if (ok(distanceCm)) values.add(distanceCm);
        } else if (step == NECK_UP || step == NECK_DOWN) {
            if (ok(pitch)) {
                double lean = ok(tilt) ? tilt : 0;
                values.add(pitch + lean);
                pitches.add(pitch);
                if (ok(tilt)) tilts.add(tilt);
            }
        } else if (step == BLINKS && ok(blink)) {
            for (int i = 0; i < cues; i++) {
                long d = t - cueAt[i];
                if (d >= HIT_FROM_MS && d <= HIT_TO_MS && !(blink <= cuePeak[i])) cuePeak[i] = blink;
            }
        }
    }

    /** A buzz went off at time t. */
    public synchronized void cue(long t) {
        if (capturing && step == BLINKS && cues < CUES) {
            cuePeak[cues] = Double.NaN;
            cueAt[cues++] = t;
        }
    }

    /** The blink counter saw a blink end at time t: full, or only part-way. */
    public synchronized void blink(long t, boolean full) {
        if (!capturing || step != BLINKS) return;
        if (full) fullAt.add(t);
        else partialAt.add(t);
        faceFrames++; // a blink needs the face, so the step is not asked again for lack of one
    }

    /**
     * Ends the capture once its time is up. Returns true when the step finished and moved on, false when it is still
     * running or has to be asked again (see lastFail and retries).
     */
    public synchronized boolean finishIfDue(long now) {
        if (!capturing || now - captureStart < captureMs(step)) return false;
        capturing = false;
        if (step == BLINKS) {
            if (faceFrames == 0 && cues > 0) {
                retries++;
                lastFail = "face";
                return false;
            }
            step = NECK_UP;
            return true;
        }
        List<Double> s = new ArrayList<>(values);
        Collections.sort(s);
        lastStats = new double[]{s.size(), pct(s, 10), pct(s, 50), pct(s, 90)};
        if (s.size() < MIN_FACE_FRAMES) {
            retries++;
            lastFail = "face";
            return false;
        }
        double m = lastStats[2], spread = pct(s, 75) - pct(s, 25);
        boolean dist = step == DIST_FAR || step == DIST_NEAR;
        if (dist ? spread > MOVED_DIST * m : spread > MOVED_DEG) {
            retries++;
            lastFail = "moved";
            return false;
        }
        switch (step) {
            case DIST_FAR:
                far = m;
                step = DIST_NEAR;
                break;
            case DIST_NEAR:
                near = m;
                step = BLINKS;
                break;
            case NECK_UP:
                neckUp = m;
                pitchUp = median(pitches);
                tiltUp = median(tilts);
                step = NECK_DOWN;
                break;
            case NECK_DOWN:
                neckDown = m;
                pitchDown = median(pitches);
                tiltDown = median(tilts);
                step = DONE;
                break;
            default:
        }
        return true;
    }

    /** Skips the current step, for a player without a ruler, say. */
    public synchronized void skip() {
        capturing = false;
        if (step == BLINKS) {
            // A failed try leaves its buzzes behind; a skipped step must not count as 0 blinks caught.
            cues = 0;
            fullAt.clear();
            partialAt.clear();
        }
        if (step < DONE) step++;
    }

    // ---------- results ----------

    /** The far reading over the near one: 1.5 when both holds were right, whatever the lens. */
    public synchronized double ratio() {
        return far / near;
    }

    /** True when the two distance holds agree with each other, so they can be trusted. */
    public synchronized boolean distanceConsistent() {
        return consistent(far, near);
    }

    public static boolean consistent(double far, double near) {
        if (!ok(far) || !ok(near) || near <= 0) return false;
        double r = far / near, want = FAR_CM / NEAR_CM;
        return Math.abs(r - want) <= RATIO_TOL * want;
    }

    /**
     * The factor that turns this phone's reading into true distance for this face: set at 30 cm, and only when the
     * 20 cm hold agrees with it. NaN if it could not be set.
     */
    public synchronized double scale() {
        if (!distanceConsistent() || far <= 0) return Double.NaN;
        double s = FAR_CM / far;
        return s >= SCALE_MIN && s <= SCALE_MAX ? s : Double.NaN;
    }

    /** Error at 30 cm with the phone's lens alone, in cm (reading minus truth). */
    public synchronized double farErrorRaw() {
        return far - FAR_CM;
    }

    /** Error at 20 cm with the lens alone, and after the correction set at 30 cm: the after figure is the honest test. */
    public synchronized double nearErrorRaw() {
        return near - NEAR_CM;
    }

    public synchronized double nearErrorCorrected() {
        double s = scale();
        return Double.isNaN(s) || Double.isNaN(near) ? Double.NaN : near * s - NEAR_CM;
    }

    /** Buzzes answered by a full blink. */
    public synchronized int blinkHits() {
        int n = 0;
        for (int i = 0; i < cues; i++) if (firstAfter(cueAt[i], fullAt) >= 0) n++;
        return n;
    }

    /** Buzzes answered only by a part-way blink. */
    public synchronized int partialHits() {
        int n = 0;
        for (int i = 0; i < cues; i++) if (firstAfter(cueAt[i], fullAt) < 0 && firstAfter(cueAt[i], partialAt) >= 0) n++;
        return n;
    }

    /** Full blinks that answered no buzz: the player's own blinks, or false ones. */
    public synchronized int extraBlinks() {
        int n = 0;
        for (long b : fullAt) {
            boolean answered = false;
            for (int i = 0; i < cues && !answered; i++) answered = b - cueAt[i] >= HIT_FROM_MS && b - cueAt[i] <= HIT_TO_MS;
            if (!answered) n++;
        }
        return n;
    }

    public synchronized int cues() {
        return cues;
    }

    /** For each buzz, ms to the end of the first full blink after it, or -1: shows how quickly people answer. */
    public synchronized long[] fullDelays() {
        long[] d = new long[cues];
        for (int i = 0; i < cues; i++) d[i] = firstAfter(cueAt[i], fullAt);
        return d;
    }

    /** For each buzz, the highest eye-closure score in its window: for a missed buzz, it tells a blink the counter
     *  did not count (high) from no blink at all (low). */
    public synchronized double[] cuePeaks() {
        return Arrays.copyOf(cuePeak, cues);
    }

    /** Degrees more that looking down read than eye level. */
    public synchronized double neckDrop() {
        return neckDown - neckUp;
    }

    /** True when looking down read clearly more than eye level, as it should. */
    public synchronized boolean neckResponds() {
        return ok(neckUp) && ok(neckDown) && neckDown - neckUp >= NECK_MIN_DEG;
    }

    /** The reading of a level head, to take off every neck reading; NaN unless the posture steps were good. */
    public synchronized double neckZero() {
        return neckResponds() ? neckUp : Double.NaN;
    }

    private long firstAfter(long cue, List<Long> blinks) {
        long best = -1;
        for (long b : blinks) {
            long d = b - cue;
            if (d >= HIT_FROM_MS && d <= HIT_TO_MS && (best < 0 || d < best)) best = d;
        }
        return best;
    }

    private static boolean ok(double x) {
        return !Double.isNaN(x) && !Double.isInfinite(x);
    }

    static double median(List<Double> xs) {
        List<Double> s = new ArrayList<>(xs);
        Collections.sort(s);
        return pct(s, 50);
    }

    /** Percentile of a sorted list, by linear interpolation. */
    static double pct(List<Double> sorted, double p) {
        int n = sorted.size();
        if (n == 0) return Double.NaN;
        double i = (n - 1) * p / 100.0;
        int lo = (int) Math.floor(i), hi = (int) Math.ceil(i);
        return sorted.get(lo) + (sorted.get(hi) - sorted.get(lo)) * (i - lo);
    }
}
