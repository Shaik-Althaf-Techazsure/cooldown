package app.cooldown.coach.guard;

import java.util.Locale;
import java.util.Random;

/**
 * The nudge policy: decides how to nudge, learning from what this person actually does.
 *
 * It is a contextual bandit with Thompson sampling. The context is the kind of app (game or not), how strained the
 * person is (low, medium, high), whether it is late at night, and whether the app's time limit has passed. For each
 * context and each way of nudging it keeps a Beta belief about "will this person take a break after this nudge".
 * To choose, it draws one guess from each belief and takes the best; a taken break strengthens that choice and an
 * ignored nudge weakens it. Old evidence fades, so the policy follows people as their habits change.
 * Plain Java with no Android classes, so it runs in unit tests and in ml/nudge's simulation.
 */
public final class NudgePolicy {
    public static final int VIBRATE = 0, CHIP = 1, CARD = 2, CHIP_VIBRATE = 3;
    public static final int ACTIONS = 4;
    public static final String[] NAMES = {"vibrate", "chip", "card", "chip+vibrate"};
    public static final int CONTEXTS = 24;
    private static final double MAX_EVIDENCE = 40; // older evidence fades past this many nudges per choice

    private final double[][] a = new double[CONTEXTS][ACTIONS];
    private final double[][] b = new double[CONTEXTS][ACTIONS];
    private int shown, taken;

    public NudgePolicy() {
        for (int c = 0; c < CONTEXTS; c++) {
            boolean game = isGame(c);
            for (int k = 0; k < ACTIONS; k++) {
                a[c][k] = 2;
                b[c][k] = 2;
            }
            if (game) {
                a[c][CARD] = 1; // a full card in the middle of a match is the least welcome
                b[c][CARD] = 3;
            } else {
                a[c][VIBRATE] = 1;
                b[c][VIBRATE] = 2;
            }
        }
    }

    /** The context's number, 0-23. */
    public static int context(boolean game, double strain, boolean night, boolean overLimit) {
        int band = strain < 40 ? 0 : strain < 70 ? 1 : 2;
        return ((game ? 1 : 0) * 3 + band) * 4 + (night ? 2 : 0) + (overLimit ? 1 : 0);
    }

    public static boolean isGame(int ctx) {
        return ctx >= 12;
    }

    /** In a game, the full card appears only past the time limit or at high strain. */
    public static boolean allowed(int ctx, int action) {
        if (action == CARD && isGame(ctx)) {
            boolean overLimit = (ctx & 1) == 1;
            int band = (ctx / 4) % 3;
            return overLimit || band == 2;
        }
        return true;
    }

    public int choose(int ctx, Random rnd) {
        int best = CHIP;
        double bestDraw = -1;
        for (int k = 0; k < ACTIONS; k++) {
            if (!allowed(ctx, k)) continue;
            double d = beta(a[ctx][k], b[ctx][k], rnd);
            if (d > bestDraw) {
                bestDraw = d;
                best = k;
            }
        }
        return best;
    }

    public void reward(int ctx, int action, boolean breakTaken) {
        if (breakTaken) a[ctx][action] += 1;
        else b[ctx][action] += 1;
        double n = a[ctx][action] + b[ctx][action];
        if (n > MAX_EVIDENCE) {
            double f = MAX_EVIDENCE / n;
            a[ctx][action] = Math.max(1, a[ctx][action] * f);
            b[ctx][action] = Math.max(1, b[ctx][action] * f);
        }
        shown++;
        if (breakTaken) taken++;
    }

    /** The policy's current belief that this nudge leads to a break, 0-1. */
    public double belief(int ctx, int action) {
        return a[ctx][action] / (a[ctx][action] + b[ctx][action]);
    }

    public int shown() {
        return shown;
    }

    public int taken() {
        return taken;
    }

    // Beta(x, y) as Gamma(x) / (Gamma(x) + Gamma(y)). Both are at least 1 here.
    static double beta(double x, double y, Random rnd) {
        double g1 = gamma(x, rnd), g2 = gamma(y, rnd);
        return g1 / (g1 + g2);
    }

    // Marsaglia and Tsang's method, for shape >= 1.
    static double gamma(double shape, Random rnd) {
        double d = shape - 1.0 / 3, c = 1 / Math.sqrt(9 * d);
        while (true) {
            double z, v;
            do {
                z = rnd.nextGaussian();
                v = 1 + c * z;
            } while (v <= 0);
            v = v * v * v;
            double u = rnd.nextDouble();
            if (u < 1 - 0.0331 * z * z * z * z) return d * v;
            if (Math.log(u) < 0.5 * z * z + d * (1 - v + Math.log(v))) return d * v;
        }
    }

    public String toText() {
        StringBuilder sb = new StringBuilder("nudge 1\nstats ").append(shown).append(' ').append(taken).append('\n');
        for (int c = 0; c < CONTEXTS; c++) {
            sb.append("c").append(c);
            for (int k = 0; k < ACTIONS; k++) sb.append(String.format(Locale.ROOT, " %.3f %.3f", a[c][k], b[c][k]));
            sb.append('\n');
        }
        return sb.toString();
    }

    public static NudgePolicy fromText(String text) {
        NudgePolicy p = new NudgePolicy();
        if (text == null) return p;
        try {
            for (String line : text.split("\n")) {
                String[] s = line.trim().split("\\s+");
                if (s[0].equals("stats") && s.length == 3) {
                    p.shown = Integer.parseInt(s[1]);
                    p.taken = Integer.parseInt(s[2]);
                } else if (s[0].startsWith("c") && s.length == 1 + 2 * ACTIONS) {
                    int c = Integer.parseInt(s[0].substring(1));
                    if (c < 0 || c >= CONTEXTS) continue;
                    for (int k = 0; k < ACTIONS; k++) {
                        p.a[c][k] = Math.max(1, Double.parseDouble(s[1 + 2 * k]));
                        p.b[c][k] = Math.max(1, Double.parseDouble(s[2 + 2 * k]));
                    }
                }
            }
        } catch (RuntimeException e) {
            return new NudgePolicy();
        }
        return p;
    }
}
