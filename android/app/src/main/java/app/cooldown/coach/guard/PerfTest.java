package app.cooldown.coach.guard;

import java.util.ArrayList;
import java.util.List;

/**
 * The game performance test: what the Guard costs a game, measured on the phone it runs on, while the player plays.
 *
 * <p>The Guard is off for 3 minutes, on for 6, then off for 3 again. Phones warm up through a game, and a warm phone draws
 * more current and may slow down. With an off phase either side of the on phase, a steady drift lands equally on both, so it
 * does not count for or against the Guard. Before that, one minute of warm-up (loading, menus) that counts for nothing.
 * The first 10 seconds of each phase are left out too: the camera and face model starting or stopping.
 *
 * <p>Every 2 seconds the Guard notes the battery current and voltage, the battery temperature, Android's thermal status and
 * headroom, and Cooldown's own CPU time. Only samples taken with a watched game on screen count. With the phone plugged in,
 * the current is the charger's business, so battery figures are not used: run the test unplugged for those. Frame rate is
 * not something an app can read for another app; the computer-side recorder (ml/perf/fps.py) measures it over USB.
 *
 * <p>No Android types here, so the tests run on a plain JVM.
 */
public final class PerfTest {
    public static final int WARMUP = 0, OFF1 = 1, ON = 2, OFF2 = 3, DONE = 4;
    public static final String[] NAMES = {"warmup", "off1", "on", "off2", "done"};
    public static final long[] LENGTHS = {60_000, 180_000, 360_000, 180_000};
    public static final long SAMPLE_MS = 2000, SETTLE_MS = 10_000;
    /** Samples per block for the error estimate: 30 seconds. A game's draw swings with what is on screen, so samples
     *  2 seconds apart are not independent; block means are closer to it. */
    static final int BLOCK = 15;

    public final long start;
    private final long[] lengths;
    /** Battery capacity in mAh, for "% of the battery per hour"; NaN if the phone does not say. */
    public final double capacityMah;

    /** One sample. current is raw from Android: microamps on most phones, milliamps on some, either sign. */
    static final class Sample {
        int phase;
        boolean game, plugged;
        double current, voltageMv, cpuPct, tempC, headroom;
        int thermal;
    }

    private final List<Sample> samples = new ArrayList<>();

    public PerfTest(long start, double capacityMah) {
        this(start, LENGTHS, capacityMah);
    }

    PerfTest(long start, long[] lengths, double capacityMah) {
        this.start = start;
        this.lengths = lengths.clone();
        this.capacityMah = capacityMah;
    }

    public long totalMs() {
        long t = 0;
        for (long l : lengths) t += l;
        return t;
    }

    public int phase(long now) {
        long t = now - start;
        for (int i = 0; i < lengths.length; i++) {
            if (t < lengths[i]) return i;
            t -= lengths[i];
        }
        return DONE;
    }

    /** Time into the current phase. */
    public long phaseElapsedMs(long now) {
        long t = now - start;
        for (long l : lengths) {
            if (t < l) return t;
            t -= l;
        }
        return t;
    }

    public long phaseLeftMs(long now) {
        int p = phase(now);
        return p >= lengths.length ? 0 : lengths[p] - phaseElapsedMs(now);
    }

    public long leftMs(long now) {
        return Math.max(0, start + totalMs() - now);
    }

    /** Off and on, as compared: warm-up and done are neither. */
    public static int group(int phase) {
        return phase == ON ? 1 : phase == OFF1 || phase == OFF2 ? 0 : -1;
    }

    /** Adds a sample taken at now, covering the time since the last one. Returns whether it counts. */
    public boolean add(long now, int phaseOfInterval, boolean game, boolean plugged, double current, double voltageMv,
                       double cpuPct, double tempC, int thermal, double headroom) {
        int phase = phase(now);
        // A sample whose 2 seconds straddle a phase change, or fall in the first seconds of a phase, is left out.
        if (phase != phaseOfInterval || group(phase) < 0 || phaseElapsedMs(now) < SETTLE_MS || !game) return false;
        Sample s = new Sample();
        s.phase = phase;
        s.game = true;
        s.plugged = plugged;
        s.current = current;
        s.voltageMv = voltageMv;
        s.cpuPct = cpuPct;
        s.tempC = tempC;
        s.thermal = thermal;
        s.headroom = headroom;
        samples.add(s);
        return true;
    }

    public int count(int group) {
        int n = 0;
        for (Sample s : samples) if (group(s.phase) == group) n++;
        return n;
    }

    /** Whether the phone reports microamps: decided once, from all samples, as no phone draws 20 A. */
    boolean micro() {
        double max = 0;
        for (Sample s : samples) max = Math.max(max, Math.abs(s.current));
        return max > 20_000;
    }

    public boolean anyPlugged() {
        for (Sample s : samples) if (s.plugged) return true;
        return false;
    }

    /** The figures for one group (0 off, 1 on). */
    public static final class Stats {
        public int n;
        public double ma = Double.NaN, maSe = Double.NaN, mw = Double.NaN, cpu = Double.NaN, temp = Double.NaN,
                tempEnd = Double.NaN, headroomMax = Double.NaN;
        public int thermalMax;
    }

    public Stats stats(int group) {
        boolean micro = micro();
        Stats st = new Stats();
        List<Double> ma = new ArrayList<>();
        double cpu = 0, temp = 0, mw = 0;
        int nBatt = 0;
        for (Sample s : samples) {
            if (group(s.phase) != group) continue;
            st.n++;
            cpu += s.cpuPct;
            temp += s.tempC;
            st.tempEnd = s.tempC;
            st.thermalMax = Math.max(st.thermalMax, s.thermal);
            if (!Double.isNaN(s.headroom)) st.headroomMax = Double.isNaN(st.headroomMax) ? s.headroom : Math.max(st.headroomMax, s.headroom);
            if (s.plugged || s.current == 0) continue;
            double m = Math.abs(s.current) / (micro ? 1000.0 : 1.0);
            ma.add(m);
            mw += m * s.voltageMv / 1000.0;
            nBatt++;
        }
        if (st.n == 0) return st;
        st.cpu = cpu / st.n;
        st.temp = temp / st.n;
        if (nBatt > 0) {
            double sum = 0;
            for (double m : ma) sum += m;
            st.ma = sum / nBatt;
            st.mw = mw / nBatt;
            st.maSe = blockSe(ma);
        }
        return st;
    }

    /** Standard error of the mean from 30-second block means; NaN with fewer than 2 blocks. */
    static double blockSe(List<Double> xs) {
        int blocks = xs.size() / BLOCK;
        if (blocks < 2) return Double.NaN;
        double[] means = new double[blocks];
        double all = 0;
        for (int b = 0; b < blocks; b++) {
            double s = 0;
            for (int i = 0; i < BLOCK; i++) s += xs.get(b * BLOCK + i);
            means[b] = s / BLOCK;
            all += means[b];
        }
        all /= blocks;
        double v = 0;
        for (double m : means) v += (m - all) * (m - all);
        return Math.sqrt(v / (blocks - 1) / blocks);
    }

    /** The extra battery current with the Guard on, in mA; NaN without both. */
    public double extraMa() {
        return stats(1).ma - stats(0).ma;
    }

    /** Its uncertainty: one standard error of the difference. */
    public double extraMaSe() {
        Stats on = stats(1), off = stats(0);
        return Math.sqrt(on.maSe * on.maSe + off.maSe * off.maSe);
    }

    /** The extra as a share of the game's own draw, in %. */
    public double extraPct() {
        return 100 * extraMa() / stats(0).ma;
    }

    /** The extra as a share of a full battery per hour of play, in %. */
    public double extraBatteryPerHourPct() {
        return capacityMah > 0 ? 100 * extraMa() / capacityMah : Double.NaN;
    }

    /** Whether the battery figures can be trusted: unplugged, and at least 2 minutes of play in each. */
    public boolean batteryValid() {
        Stats on = stats(1), off = stats(0);
        return !anyPlugged() && !Double.isNaN(on.ma) && !Double.isNaN(off.ma) && on.n >= 60 && off.n >= 60;
    }
}
