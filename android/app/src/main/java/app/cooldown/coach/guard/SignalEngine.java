package app.cooldown.coach.guard;

/**
 * Turns face readings (about ten a second) into one row of signals a second, over a sliding 60-second window.
 * Plain Java with no Android classes, so it runs in unit tests on a computer. The blink rules match
 * js/engine.js, so the Guard and the in-app game measure the same way.
 */
public final class SignalEngine {

    /** Calibration from the app (the 15-second setup), plus the warning limits. */
    public static final class Profile {
        public double pitch0 = 0;          // head pitch when sitting upright, degrees
        public double tilt0 = 0;           // phone lean when held upright, degrees
        public double blinkOpen = 0.1;     // blink score with the eyes open
        public double blinkBase = 15;      // relaxed blinks a minute
        public double fNorm = 0;           // focal length as a share of the image's long side; 0 = use the camera's own
        public double minDistanceCm = 30;  // closer than this counts as too close
        public double neckDeg = 30;        // more bend than this counts as a high neck angle
    }

    /** One camera frame, already turned into numbers. NaN means "not measured in this frame". */
    public static final class Frame {
        public long t;                      // milliseconds
        public boolean face;
        public double blink = Double.NaN;   // 0 open .. 1 closed, both eyes averaged
        public double gazeAway = Double.NaN;
        public double distanceCm = Double.NaN;
        public double pitch = Double.NaN;   // positive when the head tips down
        public double tilt = Double.NaN;    // phone lean from the motion sensor
    }

    /** One row a second. NaN means "not enough data in the last minute". */
    public static final class Row {
        public long t;
        public int frames;                 // frames in the window; 0 = the camera was off
        public double faceSeen = Double.NaN;
        public double faceSec = 0;
        public double blinkPerMin = Double.NaN;
        public double partialPerMin = Double.NaN;
        public double closurePct = Double.NaN;
        public double distanceCm = Double.NaN;
        public double nearPct = Double.NaN;
        public double neckDeg = Double.NaN;
        public double neckHighPct = Double.NaN;
        public double minutesOn = 0;
    }

    /** Running totals for the day's report, drained by the Guard once a second. */
    public static final class Totals {
        public long frames, faceFrames, blinks, partials, nearFrames, distN, neckN, neckHigh;
        public double faceMs, closedMs, distSum, neckSum;

        public void add(Totals o) {
            frames += o.frames; faceFrames += o.faceFrames; blinks += o.blinks; partials += o.partials;
            nearFrames += o.nearFrames; distN += o.distN; neckN += o.neckN; neckHigh += o.neckHigh;
            faceMs += o.faceMs; closedMs += o.closedMs; distSum += o.distSum; neckSum += o.neckSum;
        }

        void clear() {
            frames = faceFrames = blinks = partials = nearFrames = distN = neckN = neckHigh = 0;
            faceMs = closedMs = distSum = neckSum = 0;
        }
    }

    private static final int WINDOW = 60; // seconds
    private static final long MAX_DT = 500;
    private static final long MAX_GAP = 1000;

    /** Per-second bucket of the sliding window. */
    private static final class Bucket {
        long second = Long.MIN_VALUE;
        int frames, faceFrames, blinks, partials, nearFrames, distN, neckN, neckHigh;
        double faceMs, closedMs, distSum, neckSum;

        void reset(long s) {
            second = s;
            frames = faceFrames = blinks = partials = nearFrames = distN = neckN = neckHigh = 0;
            faceMs = closedMs = distSum = neckSum = 0;
        }
    }

    private final Profile profile;
    private final Bucket[] ring = new Bucket[WINDOW];
    private final Totals totals = new Totals();
    private long lastT = Long.MIN_VALUE;

    // Blink state machine: OPEN, RISING (a partial blink may be starting), CLOSED.
    private static final int OPEN = 0, RISING = 1, CLOSED = 2;
    private int state = OPEN;
    private long excursionAt;
    // The blink score with the eyes open changes with the angle the camera sees the face from: a phone held low
    // or flat reads differently from the one calibration saw. So the thresholds sit above an open-eye level that
    // starts at the calibrated value and then follows the live score: down quickly, up slowly, never mid-blink.
    static final double OPEN_MAX = 0.5; // eyes that read above this for long are closing, not open
    private double openLevel;
    private double hi, lo, pHi, pLo;

    /** Told about each blink as it ends, full or part-way, on the thread that pushes frames. */
    public interface BlinkListener {
        void onBlink(long t, boolean full);
    }

    public BlinkListener blinkListener;

    public SignalEngine(Profile p) {
        this.profile = p;
        for (int i = 0; i < WINDOW; i++) ring[i] = new Bucket();
        openLevel = Math.max(0, Math.min(OPEN_MAX, p.blinkOpen));
        setThresholds();
    }

    private void setThresholds() {
        hi = Math.min(0.75, Math.max(0.3, openLevel + 0.25));
        lo = hi - 0.15;
        pHi = Math.max(0.2, openLevel + 0.12);
        pLo = pHi - 0.05;
    }

    /** The live open-eye blink score the thresholds follow. */
    public double openLevel() {
        return openLevel;
    }

    /** The score a blink has to reach. */
    public double blinkThreshold() {
        return hi;
    }

    private void followOpenLevel(double s, long t, long dt) {
        if (dt <= 0) return;
        double tau;
        if (s < openLevel) tau = 400;
        else if (state != CLOSED) tau = 6000;
        else if (t - excursionAt > 700) tau = 1500; // closed for longer than a blink: the open level may have risen
        else return;
        openLevel = Math.min(OPEN_MAX, openLevel + (s - openLevel) * (1 - Math.exp(-dt / tau)));
        setThresholds();
    }

    public Profile profile() {
        return profile;
    }

    /** Forward head bend: the phone's lean plus the head's tilt, both from the calibrated upright pose. */
    public static double neckAngle(double pitch, double tilt, Profile p) {
        if (Double.isNaN(pitch) && Double.isNaN(tilt)) return Double.NaN;
        double phone = Double.isNaN(tilt) ? 0 : tilt - p.tilt0;
        double head = Double.isNaN(pitch) ? 0 : pitch - p.pitch0;
        return Math.max(0, Math.min(90, phone + head));
    }

    private Bucket bucket(long t) {
        long s = Math.floorDiv(t, 1000);
        Bucket b = ring[(int) Math.floorMod(s, (long) WINDOW)];
        if (b.second != s) b.reset(s);
        return b;
    }

    public void push(Frame f) {
        long gap = lastT == Long.MIN_VALUE ? Long.MAX_VALUE : f.t - lastT;
        long dt = gap > MAX_GAP ? 0 : Math.max(0, Math.min(MAX_DT, gap));
        if (gap > MAX_GAP) state = OPEN; // the camera was off: start the blink count afresh
        lastT = f.t;
        Bucket b = bucket(f.t);
        b.frames++;
        totals.frames++;
        if (!f.face) {
            state = OPEN;
            return;
        }
        b.faceFrames++;
        b.faceMs += dt;
        totals.faceFrames++;
        totals.faceMs += dt;
        if (!Double.isNaN(f.blink)) blinkStep(f.blink, f.t, dt, b);
        if (!Double.isNaN(f.distanceCm)) {
            b.distSum += f.distanceCm;
            b.distN++;
            totals.distSum += f.distanceCm;
            totals.distN++;
            if (f.distanceCm < profile.minDistanceCm) {
                b.nearFrames++;
                totals.nearFrames++;
            }
        }
        double neck = neckAngle(f.pitch, f.tilt, profile);
        if (!Double.isNaN(neck)) {
            b.neckSum += neck;
            b.neckN++;
            totals.neckSum += neck;
            totals.neckN++;
            if (neck > profile.neckDeg) {
                b.neckHigh++;
                totals.neckHigh++;
            }
        }
    }

    /** Adds everything measured since the last call to into, then starts counting again. */
    public void drain(Totals into) {
        into.add(totals);
        totals.clear();
    }

    private void blinkStep(double s, long t, long dt, Bucket b) {
        switch (state) {
            case OPEN:
                if (s >= hi) {
                    state = CLOSED;
                    excursionAt = t;
                } else if (s >= pHi) {
                    state = RISING;
                    excursionAt = t;
                }
                break;
            case RISING:
                if (s >= hi) {
                    state = CLOSED;
                    excursionAt = t;
                } else if (s < pLo) {
                    state = OPEN;
                    if (t - excursionAt <= 700) {
                        b.partials++;
                        totals.partials++;
                        if (blinkListener != null) blinkListener.onBlink(t, false);
                    }
                }
                break;
            default: // CLOSED
                b.closedMs += dt;
                totals.closedMs += dt;
                if (s < lo) {
                    state = OPEN;
                    if (t - excursionAt <= 700) {
                        b.blinks++;
                        totals.blinks++;
                        if (blinkListener != null) blinkListener.onBlink(t, true);
                    }
                    // A longer closure is not a blink; it shows up in closurePct instead.
                }
        }
        followOpenLevel(s, t, dt);
    }

    /** The row for the minute ending at time now (milliseconds). */
    public Row row(long now, double minutesOn) {
        long s = Math.floorDiv(now, 1000);
        Row r = new Row();
        r.t = now;
        r.minutesOn = minutesOn;
        int faceFrames = 0, blinks = 0, partials = 0, near = 0, distN = 0, neckN = 0, neckHigh = 0;
        double faceMs = 0, closedMs = 0, distSum = 0, neckSum = 0;
        for (Bucket b : ring) {
            if (b.second == Long.MIN_VALUE || b.second > s || b.second <= s - WINDOW) continue;
            r.frames += b.frames;
            faceFrames += b.faceFrames;
            blinks += b.blinks;
            partials += b.partials;
            near += b.nearFrames;
            distN += b.distN;
            neckN += b.neckN;
            neckHigh += b.neckHigh;
            faceMs += b.faceMs;
            closedMs += b.closedMs;
            distSum += b.distSum;
            neckSum += b.neckSum;
        }
        r.faceSec = faceMs / 1000.0;
        if (r.frames > 0) r.faceSeen = faceFrames / (double) r.frames;
        if (r.faceSec >= 15) {
            r.blinkPerMin = blinks * 60.0 / r.faceSec;
            r.partialPerMin = partials * 60.0 / r.faceSec;
        }
        if (r.faceSec >= 5) r.closurePct = 100.0 * closedMs / faceMs;
        if (distN > 0) {
            r.distanceCm = distSum / distN;
            r.nearPct = 100.0 * near / distN;
        }
        if (neckN > 0) {
            r.neckDeg = neckSum / neckN;
            r.neckHighPct = 100.0 * neckHigh / neckN;
        }
        return r;
    }

    /** Clears the window, for a new session. Calibration stays. */
    public void reset() {
        for (Bucket b : ring) b.second = Long.MIN_VALUE;
        lastT = Long.MIN_VALUE;
        state = OPEN;
    }
}
