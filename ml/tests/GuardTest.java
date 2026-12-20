import app.cooldown.coach.ReminderTimes;
import app.cooldown.coach.guard.AccuracyCheck;
import app.cooldown.coach.guard.BreakTimer;
import app.cooldown.coach.guard.NudgePolicy;
import app.cooldown.coach.guard.PerfTest;
import app.cooldown.coach.guard.SignalEngine;
import app.cooldown.coach.guard.StrainNet;
import app.cooldown.coach.guard.Yuv;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Random;
import java.util.TimeZone;

/**
 * Checks the Guard's plain-Java parts on a computer, with no phone: the signal engine, StrainNet (against the
 * Python that trained it) and the nudge policy. Run with: sh ml/tests/run.sh
 */
public class GuardTest {
    static int passed, failed;

    static void check(boolean ok, String what) {
        if (ok) passed++;
        else failed++;
        System.out.println((ok ? "  ok   " : "  FAIL ") + what);
    }

    static void reminderTimes() {
        TimeZone ist = TimeZone.getTimeZone("Asia/Kolkata");
        long day = 86_400_000L;
        long evening = 1_797_779_400_000L; // Sunday 20 December 2026, 20:40 in India
        check("2026-12-20".equals(ReminderTimes.day(evening, ist)) && ReminderTimes.weekday(evening, ist) == 6, "reminders: the day and weekday in India");
        check(ReminderTimes.next(evening, 21 * 60, ist) == evening + 20 * 60_000, "reminders: later today");
        check(ReminderTimes.next(evening, 9 * 60, ist) == evening + 20 * 60_000 + 12 * 3_600_000L, "reminders: tomorrow morning when today's has passed");
        check(ReminderTimes.next(evening, 20 * 60 + 40, ist) == evening + day, "reminders: one that has just rung is next due tomorrow");
        TimeZone london = TimeZone.getTimeZone("Europe/London");
        long before = 1_806_170_400_000L; // Saturday 27 March 2027, 18:00, the night the clocks go forward
        check(ReminderTimes.next(before, 9 * 60, london) - before == 14 * 3_600_000L, "reminders: still 9:00 after the clocks change");
    }

    public static void main(String[] args) throws Exception {
        Path root = Path.of(args.length > 0 ? args[0] : ".");
        signalEngine();
        reminderTimes();
        strainNet(root);
        nudgePolicy();
        yuv();
        breakTimer();
        accuracyCheck();
        perfTest();
        System.out.println(passed + " passed, " + failed + " failed");
        if (failed > 0) System.exit(1);
    }

    // ---------- signal engine ----------

    static SignalEngine.Frame frame(long t, double blink, double dist, double pitch) {
        SignalEngine.Frame f = new SignalEngine.Frame();
        f.t = t;
        f.face = true;
        f.blink = blink;
        f.distanceCm = dist;
        f.pitch = pitch;
        f.tilt = 0;
        return f;
    }

    static void signalEngine() {
        System.out.println("Signal engine");
        SignalEngine.Profile p = new SignalEngine.Profile();
        SignalEngine e = new SignalEngine(p);
        // 60 seconds at 10 frames a second: a full blink every 6 s (10 a minute) and a partial blink every 12 s.
        for (int i = 0; i < 600; i++) {
            long t = i * 100L;
            int phase = i % 60;
            double blink = 0.05;
            if (phase == 10 || phase == 11) blink = 0.8;      // 200 ms closed: a blink
            if ((i % 120) == 40 || (i % 120) == 41) blink = 0.28; // half closed: a partial blink
            e.push(frame(t, blink, 25, 40));
        }
        SignalEngine.Row r = e.row(60_000, 1);
        check(Math.abs(r.blinkPerMin - 10) < 0.6, "blink rate 10 a minute (got " + r.blinkPerMin + ")");
        check(Math.abs(r.partialPerMin - 5) < 0.6, "partial blinks 5 a minute (got " + r.partialPerMin + ")");
        check(Math.abs(r.distanceCm - 25) < 1e-9 && r.nearPct > 99, "distance 25 cm, all of it too close");
        check(Math.abs(r.neckDeg - 40) < 1e-9 && r.neckHighPct > 99, "neck angle 40 degrees, all of it high");
        check(r.closurePct > 2 && r.closurePct < 6, "eye closure about 3% (got " + r.closurePct + ")");
        SignalEngine.Totals tot = new SignalEngine.Totals();
        e.drain(tot);
        check(tot.blinks == 10 && tot.partials == 5 && tot.frames == 600, "day totals: 10 blinks, 5 partial, 600 frames");
        e.drain(tot);
        check(tot.blinks == 10, "draining twice does not count twice");
        // A long closure is not a blink.
        SignalEngine e2 = new SignalEngine(p);
        for (int i = 0; i < 200; i++) e2.push(frame(i * 100L, i >= 50 && i < 70 ? 0.9 : 0.05, 40, 0));
        SignalEngine.Totals t2 = new SignalEngine.Totals();
        e2.drain(t2);
        check(t2.blinks == 0 && t2.closedMs >= 1900, "a 2-second closure counts as closed time, not a blink");
        check(Double.isNaN(e2.row(10_000, 0).blinkPerMin), "no blink rate before 15 seconds of face");
        // The open-eye level follows the live score, so blinks still count when the camera sees the eyes from
        // another angle than calibration did (as in the Pixel 9a field test).
        SignalEngine.Profile cal = new SignalEngine.Profile();
        cal.blinkOpen = 0.32;
        SignalEngine lowOpen = new SignalEngine(cal);
        for (int i = 0; i < 600; i++) lowOpen.push(frame(i * 100L, i % 60 == 10 || i % 60 == 11 ? 0.45 : 0.06, 40, 0));
        SignalEngine.Totals lt = new SignalEngine.Totals();
        lowOpen.drain(lt);
        check(lt.blinks == 10, "shallow blinks count when the eyes read more open than at calibration (got " + lt.blinks + ")");
        check(lowOpen.openLevel() < 0.1 && lowOpen.blinkThreshold() < 0.4, "the open-eye level came down to the live one");
        SignalEngine highOpen = new SignalEngine(new SignalEngine.Profile());
        for (int i = 0; i < 600; i++) highOpen.push(frame(i * 100L, i % 60 == 10 || i % 60 == 11 ? 0.95 : 0.42, 40, 0));
        SignalEngine.Totals ht = new SignalEngine.Totals();
        highOpen.drain(ht);
        check(ht.blinks >= 9, "blinks count when the open eyes read higher than at calibration (got " + ht.blinks + ")");
        check(SignalEngine.neckAngle(Double.NaN, Double.NaN, p) != SignalEngine.neckAngle(Double.NaN, Double.NaN, p),
                "no neck angle without pitch or tilt");
    }

    // ---------- StrainNet ----------

    static void strainNet(Path root) throws Exception {
        System.out.println("StrainNet");
        String weights = Files.readString(root.resolve("android/app/src/main/assets/guard/strainnet_v0.txt"), StandardCharsets.UTF_8);
        StrainNet net = StrainNet.parse(weights);
        check(net.parameterCount() == 4324, "4,324 weights (got " + net.parameterCount() + ")");

        List<String> lines = Files.readAllLines(root.resolve("ml/tests/strainnet_parity.txt"));
        double b0 = 15;
        int cat = 0, hour = 0, expects = 0;
        double worst = 0;
        for (String line : lines) {
            String[] s = line.trim().split("\\s+");
            switch (s[0]) {
                case "context":
                    b0 = Double.parseDouble(s[1]);
                    cat = Integer.parseInt(s[2]);
                    hour = Integer.parseInt(s[3]);
                    break;
                case "row": {
                    SignalEngine.Row r = new SignalEngine.Row();
                    double[] v = new double[8];
                    for (int i = 0; i < 8; i++) v[i] = s[2 + i].equals("nan") ? Double.NaN : Double.parseDouble(s[2 + i]);
                    r.blinkPerMin = v[0];
                    r.partialPerMin = v[1];
                    r.closurePct = v[2];
                    r.distanceCm = v[3];
                    r.nearPct = v[4];
                    r.neckDeg = v[5];
                    r.neckHighPct = v[6];
                    r.faceSeen = v[7];
                    net.update(StrainNet.signals(r, b0, 30), 1.0);
                    break;
                }
                case "expect": {
                    int t = Integer.parseInt(s[1]);
                    double[] out = net.predict(t / 60.0, hour, cat);
                    for (int q = 0; q < 4; q++) worst = Math.max(worst, Math.abs(out[q] - Double.parseDouble(s[2 + q])));
                    expects++;
                    break;
                }
                default:
            }
        }
        check(expects >= 5 && worst < 1e-3, "matches the Python model at " + expects + " checkpoints (largest gap " + worst + ")");

        double[] before = net.predict(10, hour, cat);
        double[] h = net.hidden();
        net.learn(h, StrainNet.EYE, 90);
        double[] after = net.predict(10, hour, cat);
        check(after[StrainNet.EYE] > before[StrainNet.EYE] + 1 && after[StrainNet.EYE] < 90,
                "one high eye check-in moves the eye score part of the way (" + Math.round(before[0]) + " to " + Math.round(after[0]) + ")");
        check(Math.abs(after[StrainNet.NECK] - before[StrainNet.NECK]) < 1e-9, "and leaves the neck score alone");
        String personal = net.personalText();
        StrainNet copy = StrainNet.parse(weights);
        copy.loadPersonal(personal);
        check(copy.personalLabels() == 1, "the personal correction saves and loads");
    }

    // ---------- nudge policy ----------

    static void nudgePolicy() {
        System.out.println("Nudge policy");
        int ctx = NudgePolicy.context(true, 55, false, false);
        check(NudgePolicy.isGame(ctx) && !NudgePolicy.allowed(ctx, NudgePolicy.CARD), "no full card mid-game at medium strain");
        check(NudgePolicy.allowed(NudgePolicy.context(true, 80, false, false), NudgePolicy.CARD), "a card is allowed at high strain");
        // A simulated person who takes breaks after a vibration 70% of the time and after a chip 20% of the time.
        double[] like = {0.7, 0.2, 0.1, 0.3};
        NudgePolicy policy = new NudgePolicy();
        Random rnd = new Random(42);
        int lateVibrate = 0, late = 0;
        for (int i = 0; i < 300; i++) {
            int a = policy.choose(ctx, rnd);
            policy.reward(ctx, a, rnd.nextDouble() < like[a]);
            if (i >= 200) {
                late++;
                if (a == NudgePolicy.VIBRATE) lateVibrate++;
            }
        }
        check(lateVibrate > late * 0.75, "learns this person's favourite nudge (" + lateVibrate + " of the last " + late + ")");
        NudgePolicy back = NudgePolicy.fromText(policy.toText());
        check(back.shown() == 300 && Math.abs(back.belief(ctx, 0) - policy.belief(ctx, 0)) < 1e-3, "saves and loads");
        check(NudgePolicy.fromText("garbage").shown() == 0, "a damaged file starts fresh");
    }

    // ---------- camera frame conversion ----------

    /** The per-pixel conversion the Guard used before, kept as the reference. */
    static double yuvReference(byte[] ya, int yRow, byte[] ua, byte[] va, int uLen, int vLen, int uvRow, int uvPix,
                               int w, int h, byte[] out) {
        long sum = 0;
        int o = 0;
        for (int y = 0; y < h; y++) {
            int yo = y * yRow, uvo = (y >> 1) * uvRow;
            for (int x = 0; x < w; x++) {
                int l = ya[yo + x] & 0xff;
                int ci = uvo + (x >> 1) * uvPix;
                int u = (ci < uLen ? ua[ci] & 0xff : 128) - 128;
                int v = (ci < vLen ? va[ci] & 0xff : 128) - 128;
                int r = l + ((91881 * v) >> 16);
                int g = l - ((22554 * u + 46802 * v) >> 16);
                int b = l + ((116130 * u) >> 16);
                out[o++] = (byte) (r < 0 ? 0 : Math.min(r, 255));
                out[o++] = (byte) (g < 0 ? 0 : Math.min(g, 255));
                out[o++] = (byte) (b < 0 ? 0 : Math.min(b, 255));
                sum += l;
            }
        }
        return sum / (double) (w * h);
    }

    // ---------- break timer ----------

    // ---------- accuracy check ----------

    /** Runs one capture step with a frame every 100 ms. Neck steps take the bend as face pitch, with the phone upright. */
    static long capture(AccuracyCheck c, long t, double dist, double neck, boolean face) {
        c.ready(t);
        long end = t + AccuracyCheck.captureMs(c.step());
        for (; t < end; t += 100) c.frame(face, dist, neck, 0, Double.NaN, t);
        c.finishIfDue(t);
        return t;
    }

    static void accuracyCheck() {
        System.out.println("Accuracy check");
        AccuracyCheck c = new AccuracyCheck();
        long t = 0;
        c.ready(t);
        check(c.step() == AccuracyCheck.DIST_FAR, "the intro moves on to 30 cm");
        // This phone reads 26 cm at a true 30 and 17.5 at a true 20: it reads about 13% short.
        t = capture(c, t, 26, Double.NaN, true);
        check(c.step() == AccuracyCheck.DIST_NEAR && Math.abs(c.far - 26) < 1e-9, "30 cm step: median 26 cm");
        check(Double.isNaN(c.scale()), "no scale from the 30 cm hold alone: the 20 cm hold has to agree first");
        t = capture(c, t, 17.5, Double.NaN, true);
        check(c.distanceConsistent() && Math.abs(c.ratio() - 26 / 17.5) < 1e-9, "26 and 17.5 agree (ratio 1.49, want 1.5)");
        check(Math.abs(c.scale() - 30 / 26.0) < 1e-9, "scale = 30 / 26");
        check(Math.abs(c.nearErrorRaw() + 2.5) < 1e-9, "20 cm before correction: 2.5 cm short");
        check(Math.abs(c.nearErrorCorrected() - (17.5 * 30 / 26 - 20)) < 1e-9 && Math.abs(c.nearErrorCorrected()) < 0.3,
                "20 cm after correction: " + String.format("%.2f", c.nearErrorCorrected()) + " cm off");
        check(c.step() == AccuracyCheck.BLINKS, "then blinks");

        // Blinks: 10 buzzes 2.5 s apart. Answered with a full blink 400 ms later, except buzz 3 (only part-way) and
        // buzz 7 (missed); one extra blink of the player's own between buzzes.
        c.ready(t);
        long start = t;
        for (int i = 0; i < AccuracyCheck.CUES; i++) {
            long cue = start + 1500 + i * AccuracyCheck.CUE_GAP_MS;
            c.cue(cue);
            // the eye-closure score in the window: high for a real blink, 0.3 for the part-way one, low for the miss
            c.frame(true, Double.NaN, Double.NaN, Double.NaN, i == 7 ? 0.12 : i == 3 ? 0.3 : 0.8, cue + 300);
            if (i == 3) c.blink(cue + 450, false);
            else if (i != 7) c.blink(cue + 400, true);
        }
        c.blink(start + 1500 + 7 * AccuracyCheck.CUE_GAP_MS + 2400, true); // the player's own, 2.4 s after buzz 7
        c.blink(start + 100, true); // before any buzz
        t = start + AccuracyCheck.captureMs(AccuracyCheck.BLINKS);
        check(!c.finishIfDue(t - 1), "the blink step runs its full time");
        check(c.finishIfDue(t) && c.step() == AccuracyCheck.NECK_UP, "then neck");
        check(c.cues() == 10 && c.blinkHits() == 8, "8 of 10 buzzes answered by a full blink (" + c.blinkHits() + ")");
        check(c.partialHits() == 1, "1 answered only part-way");
        check(c.extraBlinks() == 2, "2 full blinks answered no buzz (" + c.extraBlinks() + ")");
        check(c.fullDelays()[0] == 400 && c.fullDelays()[7] == -1, "delays: 400 ms to answer buzz 1, none for buzz 8");
        check(Math.abs(c.cuePeaks()[7] - 0.12) < 1e-9 && Math.abs(c.cuePeaks()[0] - 0.8) < 1e-9,
                "the missed buzz's eyes stayed open (0.12): no blink, not a blink the counter lost");

        // A blink 50 ms after a buzz is too quick to be an answer to it.
        AccuracyCheck q = new AccuracyCheck();
        q.ready(0);
        q.skip();
        q.skip();
        q.ready(0);
        q.cue(1000);
        q.blink(1050, true);
        check(q.blinkHits() == 0, "a blink 50 ms after the buzz is not an answer");

        // Neck: the bend against the world is face pitch plus phone lean. Level head, phone upright: 4. Looking down at a
        // phone leant back 50 degrees, face pitched -12 to the camera: 38.
        c.ready(t);
        for (long e = t + AccuracyCheck.captureMs(AccuracyCheck.NECK_UP); t < e; t += 100) c.frame(true, Double.NaN, 4, 0, Double.NaN, t);
        c.finishIfDue(t);
        c.ready(t);
        for (long e = t + AccuracyCheck.captureMs(AccuracyCheck.NECK_DOWN); t < e; t += 100) c.frame(true, Double.NaN, -12, 50, Double.NaN, t);
        c.finishIfDue(t);
        check(c.step() == AccuracyCheck.DONE && Math.abs(c.neckDown - 38) < 1e-9, "looking down: -12 + 50 = 38 degrees");
        check(c.neckResponds() && Math.abs(c.neckDrop() - 34) < 1e-9 && Math.abs(c.neckZero() - 4) < 1e-9,
                "it reads 34 more than level, and level (4) becomes the zero");
        check(Math.abs(c.tiltDown - 50) < 1e-9 && Math.abs(c.pitchDown + 12) < 1e-9, "pitch and lean kept for the log");

        // The check on 17 Dec: 23.58 cm at "30" and 20.2 at "20". 30 cm must read 1.5 times 20 cm, whatever the lens,
        // so one hold was off: no scale, rather than a wrong one (the first build set 1.27 and made 20 cm 5.7 cm worse).
        AccuracyCheck r = new AccuracyCheck();
        r.ready(0);
        long tr = capture(r, 0, 23.58, Double.NaN, true);
        capture(r, tr, 20.2, Double.NaN, true);
        check(!r.distanceConsistent() && Double.isNaN(r.scale()), "23.6 and 20.2 do not agree (ratio "
                + String.format("%.2f", r.ratio()) + "): no correction");
        check(!AccuracyCheck.consistent(23.58, 20.2) && AccuracyCheck.consistent(29, 19.5) && !AccuracyCheck.consistent(30, Double.NaN),
                "the agreement test on its own");

        // Neck holds that barely differ set no zero.
        AccuracyCheck nk = new AccuracyCheck();
        nk.ready(0);
        for (int i = 0; i < 3; i++) nk.skip();
        long tk = capture(nk, 0, Double.NaN, 0, true);
        capture(nk, tk, Double.NaN, 5, true);
        check(!nk.neckResponds() && Double.isNaN(nk.neckZero()), "0 then 5 degrees: too little, so no zero is set");

        // A hold that moves is asked again.
        AccuracyCheck mv = new AccuracyCheck();
        mv.ready(0);
        mv.ready(0);
        for (int i = 0; i < 50; i++) mv.frame(true, 22 + i * 0.3, Double.NaN, Double.NaN, Double.NaN, i * 100L);
        mv.finishIfDue(AccuracyCheck.captureMs(AccuracyCheck.DIST_FAR));
        check(mv.step() == AccuracyCheck.DIST_FAR && "moved".equals(mv.lastFail) && Double.isNaN(mv.far),
                "22 to 37 cm in one hold: asked again, as moved");

        // No face: the step is asked again, not filled with nothing.
        AccuracyCheck n = new AccuracyCheck();
        n.ready(0);
        long tn = capture(n, 0, 30, Double.NaN, false);
        check(n.step() == AccuracyCheck.DIST_FAR && n.retries == 1 && Double.isNaN(n.far) && "face".equals(n.lastFail),
                "no face: 30 cm asked again");
        capture(n, tn, 31, Double.NaN, true);
        check(n.step() == AccuracyCheck.DIST_NEAR && Math.abs(n.far - 31) < 1e-9, "second try takes it");

        // A wild reading (held at 60 cm, or another face) sets no scale.
        AccuracyCheck w = new AccuracyCheck();
        w.ready(0);
        long tw = capture(w, 0, 60, Double.NaN, true);
        capture(w, tw, 40, Double.NaN, true);
        check(w.distanceConsistent() && Double.isNaN(w.scale()), "60 at 30 cm agrees with 40 at 20 but is too far off to correct");
        // A median ignores a few wild frames.
        AccuracyCheck m = new AccuracyCheck();
        m.ready(0);
        m.ready(0);
        for (int i = 0; i < 50; i++) m.frame(true, i < 5 ? 80 : 29, Double.NaN, Double.NaN, Double.NaN, i * 100L);
        m.finishIfDue(AccuracyCheck.captureMs(AccuracyCheck.DIST_FAR));
        check(Math.abs(m.far - 29) < 1e-9, "5 wild frames in 50 do not move the median");

        // A blink step tried without a face, then skipped, leaves no buzzes behind.
        AccuracyCheck b = new AccuracyCheck();
        b.ready(0);
        b.skip();
        b.skip();
        b.ready(0);
        b.cue(1500);
        b.cue(4000);
        check(!b.finishIfDue(AccuracyCheck.captureMs(AccuracyCheck.BLINKS)) && b.retries == 1, "no face in the blink step: asked again");
        b.skip();
        check(b.step() == AccuracyCheck.NECK_UP && b.cues() == 0, "skipped after that: no buzzes counted, so no '0 of 10'");

        // Skipping every step ends with nothing set.
        AccuracyCheck s = new AccuracyCheck();
        s.ready(0);
        for (int i = 0; i < 5; i++) s.skip();
        check(s.step() == AccuracyCheck.DONE && Double.isNaN(s.scale()) && s.cues() == 0 && !s.neckResponds(), "skipping all sets nothing");
    }

    static void perfTest() {
        System.out.println("Game performance test");
        PerfTest p = new PerfTest(0, 5000);
        check(p.totalMs() == 780_000, "13 minutes in all");
        check(p.phase(0) == PerfTest.WARMUP && p.phase(59_999) == PerfTest.WARMUP && p.phase(60_000) == PerfTest.OFF1,
                "1 minute of warm-up, then off");
        check(p.phase(240_000) == PerfTest.ON && p.phase(600_000) == PerfTest.OFF2 && p.phase(780_000) == PerfTest.DONE,
                "off 3 min, on 6, off 3, done");
        check(p.phaseLeftMs(250_000) == 350_000 && p.leftMs(250_000) == 530_000, "time left in the phase and in all");
        // A game drawing 700 mA (Pixel: microamps, negative while discharging), 760 with the Guard on; the phone warms
        // by 0.01 degrees a second throughout, and the game's draw rises 1 mA a minute with it.
        for (long t = 2000; t < 780_000; t += 2000) {
            int ph = p.phase(t - 1);
            double drift = t / 60_000.0;
            boolean on = ph == PerfTest.ON;
            double ua = -(700 + drift + (on ? 60 : 0) + ((t / 2000) % 2 == 0 ? 25 : -25)) * 1000;
            p.add(t, ph, true, false, ua, 4000, on ? 9.5 : 0.4, 30 + t / 100_000.0, on ? 1 : 0, 0.4);
        }
        PerfTest.Stats on = p.stats(1), off = p.stats(0);
        check(on.n > 150 && off.n > 150 && on.n + off.n < 360, "about 6 min of samples each way, warm-up and settling left out ("
                + off.n + " off, " + on.n + " on)");
        check(Math.abs(p.extraMa() - 60) < 1, "the Guard's 60 mA comes out, the warming phone's drift cancels: "
                + String.format("%.2f", p.extraMa()) + " mA");
        check(Math.abs(p.extraPct() - 100 * p.extraMa() / off.ma) < 1e-9 && Math.abs(p.extraBatteryPerHourPct() - 1.2) < 0.03,
                "60 mA of a 5000 mAh battery is 1.2% an hour");
        check(Math.abs(off.mw - off.ma * 4) < 1e-6, "power = current x voltage");
        check(Math.abs(on.cpu - 9.5) < 1e-9 && on.thermalMax == 1, "CPU and heat status per phase");
        check(p.batteryValid() && !Double.isNaN(p.extraMaSe()), "unplugged, long enough: battery figures valid");
        // Samples straddling a phase change, in the first 10 s of a phase, or with no game on screen, do not count.
        PerfTest q = new PerfTest(0, 5000);
        check(!q.add(65_000, PerfTest.OFF1, true, false, -700_000, 4000, 1, 30, 0, 0.4), "first 10 s of a phase: left out");
        check(!q.add(241_000, PerfTest.OFF1, true, false, -700_000, 4000, 1, 30, 0, 0.4), "straddles off to on: left out");
        check(!q.add(300_000, PerfTest.ON, false, false, -700_000, 4000, 1, 30, 0, 0.4), "no game on screen: left out");
        check(!q.add(30_000, PerfTest.WARMUP, true, false, -700_000, 4000, 1, 30, 0, 0.4), "warm-up: left out");
        check(q.add(300_000, PerfTest.ON, true, false, -700_000, 4000, 1, 30, 0, 0.4) && q.count(1) == 1, "in the on phase: counted");
        check(!q.batteryValid(), "a few samples are not enough");
        // Plugged in: the charger feeds the phone, so the battery current means nothing.
        PerfTest u = new PerfTest(0, 5000);
        for (long t = 2000; t < 780_000; t += 2000) u.add(t, u.phase(t - 1), true, true, 3900, 4400, 1, 30, 0, 0.3);
        check(u.anyPlugged() && !u.batteryValid() && Double.isNaN(u.stats(1).ma) && !Double.isNaN(u.stats(1).cpu),
                "plugged in: no battery figures, CPU and heat still measured");
        // A phone that reports milliamps.
        PerfTest m = new PerfTest(0, Double.NaN);
        for (long t = 2000; t < 780_000; t += 2000) m.add(t, m.phase(t - 1), true, false, m.phase(t - 1) == PerfTest.ON ? 800 : 700, 4000, 1, 30, 0, 0.3);
        check(Math.abs(m.extraMa() - 100) < 1e-9 && Double.isNaN(m.extraBatteryPerHourPct()), "milliamps too; no capacity, no % per hour");
    }

    static void breakTimer() {
        System.out.println("Break timer");
        BreakTimer b = new BreakTimer(20);
        for (int i = 0; i < 10; i++) b.step(1000, false, false);
        check(b.left() == 20 && b.waitSec() == 10 && !b.done(), "eyes on the screen: the timer waits (" + b.left() + " left)");
        for (int i = 0; i < 19; i++) b.step(1000, true, false);
        check(b.left() == 1 && !b.done(), "looking away for 19 s leaves 1 s");
        b.step(1000, true, false);
        check(b.done() && b.left() == 0, "20 s looking away ends it");

        // The test on 17 Dec: 16 s counted, then the player left the app and the timer froze at 4.
        b = new BreakTimer(20);
        for (int i = 0; i < 16; i++) b.step(1000, true, false);
        for (int i = 0; i < 4; i++) b.step(1000, false, true);
        check(b.done() && b.outSec() == 4, "time outside the watched app counts, so it ends outside (" + b.outSec() + " s out)");

        b = new BreakTimer(20);
        b.step(1000, false, false);
        b.step(1000, false, true);
        check(b.left() == 19 && b.waitSec() == 1, "outside counts even when the camera last saw the eyes on the screen");

        b = new BreakTimer(20);
        b.step(45_000, false, true);
        check(b.done(), "the screen off with the loop held for 45 s: one long step ends it");
        b = new BreakTimer(20);
        b.step(-5000, true, false);
        b.step(10 * 60_000, true, false);
        check(b.done() && b.left() == 0, "a clock going back adds nothing; a huge gap is capped and still ends it");

        b = new BreakTimer(20);
        b.step(400, true, false);
        check(b.left() == 20, "partial seconds round up on screen (" + b.left() + ")");
        b.step(700, true, false);
        check(b.left() == 19, "and count once they add up (" + b.left() + ")");
    }

    static void yuv() {
        System.out.println("Camera frame conversion");
        Random rnd = new Random(7);
        int[][] sizes = {{640, 480}, {7, 5}, {1, 1}, {640, 479}};
        for (int[] s : sizes) {
            for (int uvPix = 1; uvPix <= 2; uvPix++) {
                int w = s[0], h = s[1], yRow = w + 3, uvRow = (w + 1) / 2 * uvPix + 5;
                byte[] ya = new byte[yRow * h], ua = new byte[uvRow * ((h + 1) / 2)], va = new byte[ua.length];
                rnd.nextBytes(ya);
                rnd.nextBytes(ua);
                rnd.nextBytes(va);
                int uLen = ua.length - (uvPix == 2 ? 1 : 0); // an interleaved U plane can stop one byte short
                byte[] a = new byte[w * h * 3], b = new byte[w * h * 3];
                double la = yuvReference(ya, yRow, ua, va, uLen, va.length, uvRow, uvPix, w, h, a);
                double lb = Yuv.toRgb(ya, yRow, ua, va, uLen, va.length, uvRow, uvPix, w, h, b);
                check(java.util.Arrays.equals(a, b) && la == lb,
                        "fast conversion matches the reference, " + w + " x " + h + ", chroma stride " + uvPix);
            }
        }
        // Speed, for the record (a computer, not a phone).
        int w = 640, h = 480;
        byte[] ya = new byte[w * h], ua = new byte[w * h / 2], va = new byte[w * h / 2], out = new byte[w * h * 3];
        rnd.nextBytes(ya);
        rnd.nextBytes(ua);
        rnd.nextBytes(va);
        for (int i = 0; i < 50; i++) {
            yuvReference(ya, w, ua, va, ua.length, va.length, w, 2, w, h, out);
            Yuv.toRgb(ya, w, ua, va, ua.length, va.length, w, 2, w, h, out);
        }
        long t0 = System.nanoTime();
        for (int i = 0; i < 200; i++) yuvReference(ya, w, ua, va, ua.length, va.length, w, 2, w, h, out);
        long t1 = System.nanoTime();
        for (int i = 0; i < 200; i++) Yuv.toRgb(ya, w, ua, va, ua.length, va.length, w, 2, w, h, out);
        long t2 = System.nanoTime();
        System.out.printf("  640 x 480: reference %.2f ms, fast %.2f ms a frame%n", (t1 - t0) / 200e6, (t2 - t1) / 200e6);
    }
}
