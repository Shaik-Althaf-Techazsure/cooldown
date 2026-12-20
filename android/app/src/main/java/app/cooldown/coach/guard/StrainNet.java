package app.cooldown.coach.guard;

import java.util.Locale;

/**
 * StrainNet: Cooldown's own strain model. Each second it takes the Guard's signals, keeps three moving averages
 * of each (30 seconds, 2 minutes, 10 minutes), and predicts eye load, neck load and fatigue (0-100) and the
 * minutes left before a break is needed (0-60).
 *
 * The network is small (32 inputs, two hidden layers of 64 and 32, 4 outputs), so this class runs it by hand,
 * with no ML library. Its weights come from ml/strainnet/train.py. The last layer also keeps a personal
 * correction that learns from this person's own labels (eye check-ins and reaction tests) on the phone.
 * Plain Java with no Android classes: ml/tests checks it against the Python version.
 */
public final class StrainNet {
    public static final int EYE = 0, NECK = 1, FATIGUE = 2, MINUTES = 3;
    public static final int SIGNALS = 8;
    public static final double[] TAUS = {30, 120, 600};
    public static final int CATEGORIES = 4; // game, social, video, other

    public final String version;
    private final int nIn, nH1, nH2, nOut;
    private final double[] init, mu, sd, w1, b1, w2, b2, w3, b3;
    private final double[] dw3, db3; // personal correction to the last layer
    private int labels;

    private final double[][] ema = new double[SIGNALS][TAUS.length];
    private final boolean[] seen = new boolean[SIGNALS];
    private final double[] x, a1, a2, out;

    private StrainNet(String version, int nIn, int nH1, int nH2, int nOut, double[] init, double[] mu, double[] sd,
                      double[] w1, double[] b1, double[] w2, double[] b2, double[] w3, double[] b3) {
        this.version = version;
        this.nIn = nIn;
        this.nH1 = nH1;
        this.nH2 = nH2;
        this.nOut = nOut;
        this.init = init;
        this.mu = mu;
        this.sd = sd;
        this.w1 = w1;
        this.b1 = b1;
        this.w2 = w2;
        this.b2 = b2;
        this.w3 = w3;
        this.b3 = b3;
        dw3 = new double[w3.length];
        db3 = new double[b3.length];
        x = new double[nIn];
        a1 = new double[nH1];
        a2 = new double[nH2];
        out = new double[nOut];
    }

    /** Reads the weights file written by ml/strainnet/train.py: one named row of numbers per line. */
    public static StrainNet parse(String text) {
        java.util.Map<String, double[]> rows = new java.util.HashMap<>();
        String version = "?";
        for (String line : text.split("\n")) {
            line = line.trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] p = line.split("\\s+");
            if (p[0].equals("strainnet")) {
                version = p.length > 1 ? p[1] : "?";
                continue;
            }
            double[] v = new double[p.length - 1];
            for (int i = 1; i < p.length; i++) v[i - 1] = Double.parseDouble(p[i]);
            rows.put(p[0], v);
        }
        double[] shape = need(rows, "shape");
        int nIn = (int) shape[0], nH1 = (int) shape[1], nH2 = (int) shape[2], nOut = (int) shape[3];
        if (nIn != SIGNALS * TAUS.length + 4 + CATEGORIES || nOut != 4) throw new IllegalArgumentException("Unexpected StrainNet shape");
        StrainNet n = new StrainNet(version, nIn, nH1, nH2, nOut, need(rows, "init"), need(rows, "mu"), need(rows, "sd"),
                need(rows, "W1"), need(rows, "b1"), need(rows, "W2"), need(rows, "b2"), need(rows, "W3"), need(rows, "b3"));
        if (n.w1.length != nH1 * nIn || n.w2.length != nH2 * nH1 || n.w3.length != nOut * nH2) throw new IllegalArgumentException("Bad StrainNet weights");
        return n;
    }

    private static double[] need(java.util.Map<String, double[]> rows, String key) {
        double[] v = rows.get(key);
        if (v == null) throw new IllegalArgumentException("StrainNet weights miss " + key);
        return v;
    }

    public int parameterCount() {
        return w1.length + b1.length + w2.length + b2.length + w3.length + b3.length;
    }

    public int personalLabels() {
        return labels;
    }

    /** Starts a new session: the moving averages begin again from the next readings. */
    public void reset() {
        java.util.Arrays.fill(seen, false);
    }

    private static double clip(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    /** The eight signals, scaled to the person: NaN where the row has no reading. */
    public static double[] signals(SignalEngine.Row r, double blinkBase, double minDistanceCm) {
        double base = blinkBase > 1 ? blinkBase : 15;
        double minD = minDistanceCm > 1 ? minDistanceCm : 30;
        return new double[]{
                Double.isNaN(r.blinkPerMin) ? Double.NaN : clip(r.blinkPerMin / base, 0, 3),
                Double.isNaN(r.partialPerMin) ? Double.NaN : clip(r.partialPerMin / 10, 0, 3),
                Double.isNaN(r.closurePct) ? Double.NaN : clip(r.closurePct / 100, 0, 1),
                Double.isNaN(r.distanceCm) ? Double.NaN : clip(r.distanceCm / minD, 0, 3),
                Double.isNaN(r.nearPct) ? Double.NaN : clip(r.nearPct / 100, 0, 1),
                Double.isNaN(r.neckDeg) ? Double.NaN : clip(r.neckDeg / 90, 0, 1),
                Double.isNaN(r.neckHighPct) ? Double.NaN : clip(r.neckHighPct / 100, 0, 1),
                Double.isNaN(r.faceSeen) ? Double.NaN : clip(r.faceSeen, 0, 1),
        };
    }

    /** Moves the averages on by dtSec seconds with the latest signals. */
    public void update(double[] sig, double dtSec) {
        for (int i = 0; i < SIGNALS; i++) {
            double v = sig[i];
            if (Double.isNaN(v)) continue;
            if (!seen[i]) {
                for (int j = 0; j < TAUS.length; j++) ema[i][j] = v;
                seen[i] = true;
                continue;
            }
            for (int j = 0; j < TAUS.length; j++) {
                double a = 1 - Math.exp(-dtSec / TAUS[j]);
                ema[i][j] += a * (v - ema[i][j]);
            }
        }
    }

    /** Predictions for now: {eye, neck, fatigue (0-100), minutes until a break (0-60)}. */
    public double[] predict(double minutesOn, int hour, int category) {
        int k = 0;
        for (int i = 0; i < SIGNALS; i++) {
            for (int j = 0; j < TAUS.length; j++) x[k++] = seen[i] ? ema[i][j] : init[i];
        }
        double m = Math.max(0, minutesOn);
        x[k++] = clip(m / 60, 0, 3);
        x[k++] = Math.log1p(m) / Math.log(181);
        x[k++] = Math.sin(2 * Math.PI * hour / 24.0);
        x[k++] = Math.cos(2 * Math.PI * hour / 24.0);
        for (int c = 0; c < CATEGORIES; c++) x[k++] = c == category ? 1 : 0;
        for (int i = 0; i < nIn; i++) x[i] = (x[i] - mu[i]) / (sd[i] > 1e-6 ? sd[i] : 1);
        for (int h = 0; h < nH1; h++) {
            double s = b1[h];
            for (int i = 0, o = h * nIn; i < nIn; i++) s += w1[o + i] * x[i];
            a1[h] = Math.tanh(s);
        }
        for (int h = 0; h < nH2; h++) {
            double s = b2[h];
            for (int i = 0, o = h * nH1; i < nH1; i++) s += w2[o + i] * a1[i];
            a2[h] = Math.tanh(s);
        }
        for (int q = 0; q < nOut; q++) out[q] = sigmoid(logit(a2, q)) * scale(q);
        return out.clone();
    }

    /** The last hidden layer from the latest prediction, kept with a label so the model can learn from it later. */
    public double[] hidden() {
        return a2.clone();
    }

    private double logit(double[] h, int q) {
        double s = b3[q] + db3[q];
        for (int j = 0, o = q * nH2; j < nH2; j++) s += (w3[o + j] + dw3[o + j]) * h[j];
        return s;
    }

    private static double sigmoid(double z) {
        return 1 / (1 + Math.exp(-z));
    }

    private static double scale(int q) {
        return q == MINUTES ? 60 : 100;
    }

    /** Learns from one label with the phone's settings: a few small steps, so one check-in nudges rather than flips. */
    public void learn(double[] hidden, int q, double target) {
        learn(hidden, q, target, 10, 0.3);
    }

    /**
     * Learns from one of this person's labels: the hidden layer saved when the label's session ended, which output
     * it is about, and the target value. Only the personal correction changes; the shared weights stay as trained.
     */
    public void learn(double[] hidden, int q, double target, int steps, double rate) {
        if (hidden == null || hidden.length != nH2 || q < 0 || q >= nOut) return;
        double y = clip(target / scale(q), 0, 1);
        double decay = 0.01; // pulls the correction back towards the shared model
        for (int s = 0; s < steps; s++) {
            double p = sigmoid(logit(hidden, q));
            double g = (p - y) * p * (1 - p);
            for (int j = 0, o = q * nH2; j < nH2; j++) dw3[o + j] -= rate * (g * hidden[j] + decay * dw3[o + j]);
            db3[q] -= rate * (g + decay * db3[q]);
        }
        labels++;
    }

    /** The personal correction as text, for the encrypted store. */
    public String personalText() {
        StringBuilder sb = new StringBuilder("labels ").append(labels).append('\n').append("dW3");
        for (double v : dw3) sb.append(' ').append(String.format(Locale.ROOT, "%.6g", v));
        sb.append('\n').append("db3");
        for (double v : db3) sb.append(' ').append(String.format(Locale.ROOT, "%.6g", v));
        return sb.append('\n').toString();
    }

    public void loadPersonal(String text) {
        if (text == null) return;
        for (String line : text.split("\n")) {
            String[] p = line.trim().split("\\s+");
            if (p.length < 2) continue;
            double[] dst = p[0].equals("dW3") ? dw3 : p[0].equals("db3") ? db3 : null;
            if (p[0].equals("labels")) labels = Integer.parseInt(p[1]);
            if (dst == null || p.length - 1 != dst.length) continue;
            for (int i = 1; i < p.length; i++) dst[i - 1] = Double.parseDouble(p[i]);
        }
    }

    public void forgetPersonal() {
        java.util.Arrays.fill(dw3, 0);
        java.util.Arrays.fill(db3, 0);
        labels = 0;
    }
}
