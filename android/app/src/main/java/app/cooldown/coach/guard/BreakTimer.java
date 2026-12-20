package app.cooldown.coach.guard;

/**
 * The eye break's countdown. It runs only while the eyes are off the screen: looking away, outside the watched app, or
 * with the screen off. It counts real time, not ticks, because Android may hold the Guard's loop while the screen is
 * off and the break should still end. Plain Java, so it is checked on a computer (ml/tests/GuardTest.java).
 */
public final class BreakTimer {
    /** Longest gap one step may add: a longer gap means the loop was held, and a minute away is plenty for a break. */
    static final long MAX_STEP_MS = 60_000;

    public final int seconds;
    private long awayMs, waitMs, outMs;

    public BreakTimer(int seconds) {
        this.seconds = seconds;
    }

    /**
     * Adds the time since the last step. eyesAway: the camera sees the eyes off the screen, or cannot see at all.
     * outside: the watched app is not in front or the screen is off, which counts as away whatever the camera says.
     */
    public void step(long dtMs, boolean eyesAway, boolean outside) {
        long dt = Math.max(0, Math.min(dtMs, MAX_STEP_MS));
        if (outside) {
            outMs += dt;
            awayMs += dt;
        } else if (eyesAway) {
            awayMs += dt;
        } else {
            waitMs += dt;
        }
    }

    /** Whole seconds still to go, rounded up, as the break screen shows them. */
    public int left() {
        long ms = Math.max(0, seconds * 1000L - awayMs);
        return (int) ((ms + 999) / 1000);
    }

    public boolean done() {
        return awayMs >= seconds * 1000L;
    }

    /** Seconds the timer waited while the eyes were on the screen. */
    public int waitSec() {
        return (int) (waitMs / 1000);
    }

    /** Seconds counted while outside the watched app or with the screen off. */
    public int outSec() {
        return (int) (outMs / 1000);
    }
}
