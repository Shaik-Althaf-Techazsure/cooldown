package app.cooldown.coach.guard;

import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * What the Guard shows over the watched app: a small chip at the top (touches pass through it), a card that asks
 * for a break, the break itself with its countdown, and a warm filter for late at night.
 * Every method must run on the main thread.
 */
public final class Overlay {
    private static final String TAG = "CooldownGuard";
    static final int INK = Color.rgb(0x0e, 0x1a, 0x24);
    static final int CARD = Color.rgb(0x16, 0x29, 0x3a);
    static final int LINE = Color.rgb(0x2a, 0x45, 0x58);
    static final int TEXT = Color.rgb(0xee, 0xf3, 0xf5);
    static final int SOFT = Color.rgb(0xb7, 0xc8, 0xd0);
    public static final int COOL = Color.rgb(0x3c, 0xcf, 0xe0);
    public static final int HOT = Color.rgb(0xff, 0x7a, 0x50);
    public static final int AMBER = Color.rgb(0xff, 0xc1, 0x4d);
    public static final int GOOD = Color.rgb(0x5d, 0xd3, 0x9e);

    private final Context ctx;
    private final WindowManager wm;
    private final Handler main = new Handler(Looper.getMainLooper());

    private TextView chip;
    private long alertUntil;
    private View card;
    private View warm;
    private View breakView;
    private TextView breakCount, breakHint;
    private View checkView;
    private TextView checkTitle, checkBody, checkBig;
    private Button checkPrimary, checkSkip;

    public Overlay(Context ctx) {
        this.ctx = ctx;
        this.wm = ctx.getSystemService(WindowManager.class);
    }

    public static boolean allowed(Context c) {
        return Settings.canDrawOverlays(c);
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, ctx.getResources().getDisplayMetrics()));
    }

    @android.annotation.SuppressLint({"DiscouragedApi", "InternalInsetResource"})
    private int statusBar() {
        int id = ctx.getResources().getIdentifier("status_bar_height", "dimen", "android");
        return id > 0 ? ctx.getResources().getDimensionPixelSize(id) : dp(28);
    }

    private WindowManager.LayoutParams params(boolean touchable, boolean full) {
        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
        if (!touchable) flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        if (full) flags |= WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
        int size = full ? ViewGroup.LayoutParams.MATCH_PARENT : ViewGroup.LayoutParams.WRAP_CONTENT;
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(size, size,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, flags, PixelFormat.TRANSLUCENT);
        p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        return p;
    }

    private boolean add(View v, WindowManager.LayoutParams p) {
        if (!allowed(ctx)) return false;
        try {
            wm.addView(v, p);
            return true;
        } catch (RuntimeException e) {
            Log.w(TAG, "overlay", e);
            return false;
        }
    }

    private void remove(View v) {
        if (v == null) return;
        try {
            wm.removeViewImmediate(v);
        } catch (RuntimeException ignored) {
        }
    }

    private static GradientDrawable round(int fill, int stroke, float radius, int strokePx) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(radius);
        if (stroke != 0) g.setStroke(strokePx, stroke);
        return g;
    }

    // ---------- chip ----------

    private boolean liveOn;

    /** The always-on chip: a dot in the strain colour and a few words. Waits while an alert is showing. */
    public void live(String text, int dot) {
        liveOn = true;
        if (System.currentTimeMillis() < alertUntil) return;
        setChip(text, dot);
    }

    /** Turns the always-on chip off; an alert that is showing stays until it ends. */
    public void liveOff() {
        liveOn = false;
        if (System.currentTimeMillis() >= alertUntil) hideChip();
    }

    /** A chip message that stays for ms milliseconds, over the live chip. */
    public void alert(String text, int dot, long ms) {
        alertUntil = System.currentTimeMillis() + ms;
        setChip(text, dot);
        main.postDelayed(() -> {
            if (!liveOn && System.currentTimeMillis() >= alertUntil) hideChip();
        }, ms + 50);
    }

    private void setChip(String text, int dot) {
        SpannableString s = new SpannableString("●  " + text);
        s.setSpan(new ForegroundColorSpan(dot), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (chip == null) {
            chip = new TextView(ctx);
            chip.setTextColor(TEXT);
            chip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            chip.setTypeface(Typeface.DEFAULT_BOLD);
            chip.setPadding(dp(14), dp(7), dp(16), dp(7));
            chip.setBackground(round(INK, LINE, dp(20), dp(1)));
            chip.setMaxWidth(dp(340));
            WindowManager.LayoutParams p = params(false, false);
            p.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            p.y = statusBar() + dp(6); // below the status bar and the punch-hole camera
            // Android lets touches pass through another app's window only if it is at most 80% opaque, counting
            // the warm filter under it too: 1 - (1 - 0.7)(1 - 0.3) = 0.79.
            p.alpha = 0.7f;
            if (!add(chip, p)) {
                chip = null;
                return;
            }
        }
        chip.setText(s);
    }

    public void hideChip() {
        remove(chip);
        chip = null;
        alertUntil = 0;
    }

    // ---------- card ----------

    /** A card over the app that asks for a decision. Buttons with a null label are left out. */
    public void card(String title, String body, String primary, Runnable onPrimary, String secondary, Runnable onSecondary,
                     String tertiary, Runnable onTertiary) {
        hideCard();
        FrameLayout shade = new FrameLayout(ctx);
        shade.setBackgroundColor(Color.argb(200, 0x0e, 0x1a, 0x24));
        LinearLayout box = new LinearLayout(ctx);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22), dp(22), dp(22), dp(16));
        box.setBackground(round(CARD, LINE, dp(20), dp(1)));
        box.addView(text(title, 20, TEXT, true));
        TextView b = text(body, 15, SOFT, false);
        b.setPadding(0, dp(8), 0, dp(16));
        box.addView(b);
        if (primary != null) box.addView(button(primary, true, onPrimary));
        if (secondary != null) box.addView(button(secondary, false, onSecondary));
        if (tertiary != null) box.addView(button(tertiary, false, onTertiary));
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(Math.min(dp(360), ctx.getResources().getDisplayMetrics().widthPixels - dp(32)),
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        shade.addView(box, lp);
        if (add(shade, params(true, true))) card = shade;
    }

    public boolean cardShowing() {
        return card != null;
    }

    public void hideCard() {
        remove(card);
        card = null;
    }

    private TextView text(String s, int sp, int color, boolean bold) {
        TextView t = new TextView(ctx);
        t.setText(s);
        t.setTextColor(color);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(0, 1.15f);
        return t;
    }

    private Button button(String label, boolean primary, Runnable action) {
        Button btn = new Button(ctx);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setTextColor(primary ? INK : COOL);
        btn.setBackground(primary ? round(COOL, 0, dp(12), 0) : round(Color.TRANSPARENT, LINE, dp(12), dp(1)));
        btn.setStateListAnimator(null);
        btn.setOnClickListener(v -> {
            if (action != null) action.run();
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48));
        lp.topMargin = dp(8);
        btn.setLayoutParams(lp);
        return btn;
    }

    // ---------- break ----------

    public void showBreak(int seconds, Runnable onSkip) {
        hideCard();
        hideBreak();
        LinearLayout col = new LinearLayout(ctx);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER);
        col.setBackgroundColor(Color.argb(245, 0x0e, 0x1a, 0x24));
        col.setPadding(dp(32), dp(32), dp(32), dp(32));
        TextView title = text("Look at something far away", 22, TEXT, true);
        title.setGravity(Gravity.CENTER);
        breakCount = text(String.valueOf(seconds), 84, COOL, true);
        breakCount.setGravity(Gravity.CENTER);
        breakHint = text("Across the room or out of a window. The timer runs while your eyes are off the screen, and the phone"
                + " buzzes when it is done.", 15, SOFT, false);
        breakHint.setGravity(Gravity.CENTER);
        TextView skip = text("Skip", 15, SOFT, false);
        skip.setGravity(Gravity.CENTER);
        skip.setPadding(dp(24), dp(28), dp(24), dp(12));
        skip.setOnClickListener(v -> {
            if (onSkip != null) onSkip.run();
        });
        col.addView(title);
        col.addView(breakCount);
        col.addView(breakHint);
        col.addView(skip);
        if (add(col, params(true, true))) breakView = col;
    }

    public void breakTick(int left, boolean eyesAway) {
        if (breakView == null) return;
        breakCount.setText(String.valueOf(Math.max(0, left)));
        breakCount.setTextColor(eyesAway ? COOL : AMBER);
        breakHint.setText(eyesAway ? "Good. Keep looking far away. You will feel a buzz when it is done."
                : "Look away from the screen to keep the timer running.");
    }

    public void breakDone() {
        if (breakView == null) return;
        breakCount.setText("✓");
        breakCount.setTextColor(GOOD);
        breakHint.setText("Done. Your eyes thank you.");
        main.postDelayed(this::hideBreak, 1500);
    }

    public boolean breakShowing() {
        return breakView != null;
    }

    public void hideBreak() {
        remove(breakView);
        breakView = null;
    }

    // ---------- warm filter ----------

    public void warm(boolean on) {
        if (on == (warm != null)) return;
        if (!on) {
            remove(warm);
            warm = null;
            return;
        }
        View v = new View(ctx);
        v.setBackgroundColor(Color.argb(150, 0xff, 0x8f, 0x2e));
        WindowManager.LayoutParams p = params(false, true);
        p.alpha = 0.3f; // about 18% amber over the screen; low enough that touches still pass through
        if (add(v, p)) warm = v;
    }

    public void hideAll() {
        liveOn = false;
        hideChip();
        hideCard();
        hideBreak();
        hideCheck();
        warm(false);
    }

    // ---------- the accuracy check ----------

    /** One step of the accuracy check, full screen. onSkip may be null (no Skip button). */
    public void showCheck(String title, String body, String big, String primary, Runnable onPrimary, Runnable onSkip,
                          Runnable onCancel) {
        if (checkView == null) buildCheck();
        if (checkView == null) return;
        checkTitle.setText(title);
        checkBody.setText(body);
        checkBig.setText(big);
        checkBig.setTextColor(SOFT);
        checkBig.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        checkPrimary.setText(primary);
        checkPrimary.setVisibility(View.VISIBLE);
        checkPrimary.setOnClickListener(v -> onPrimary.run());
        checkSkip.setVisibility(onSkip == null ? View.GONE : View.VISIBLE);
        checkSkip.setText("Skip this step");
        checkSkip.setOnClickListener(v -> {
            if (onSkip != null) onSkip.run();
        });
        cancelAction = onCancel;
    }

    /** The step is measuring: hide the buttons and show a count. */
    public void checkCapturing(String body, String big) {
        if (checkView == null) return;
        checkBody.setText(body);
        checkPrimary.setVisibility(View.GONE);
        checkSkip.setVisibility(View.GONE);
        checkBig.setTextColor(COOL);
        checkBig.setTextSize(TypedValue.COMPLEX_UNIT_SP, 72);
        checkBig.setText(big);
    }

    public void checkBig(String s) {
        if (checkView != null) checkBig.setText(s);
    }

    public void showCheckResult(String summary, Runnable onDone) {
        if (checkView == null) buildCheck();
        if (checkView == null) return;
        checkTitle.setText("Check done");
        checkBig.setText("✓");
        checkBig.setTextColor(GOOD);
        checkBig.setTextSize(TypedValue.COMPLEX_UNIT_SP, 56);
        checkBody.setText(summary);
        checkPrimary.setText("Done");
        checkPrimary.setVisibility(View.VISIBLE);
        checkPrimary.setOnClickListener(v -> onDone.run());
        checkSkip.setVisibility(View.GONE);
        cancelAction = onDone; // Cancel on the result closes it the same way as Done
    }

    public void hideCheck() {
        remove(checkView);
        checkView = null;
        cancelAction = null;
    }

    private Runnable cancelAction;

    private void buildCheck() {
        LinearLayout col = new LinearLayout(ctx);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setBackgroundColor(INK);
        col.setPadding(dp(28), statusBar() + dp(36), dp(28), dp(28));
        TextView cancel = text("Cancel", 15, SOFT, false);
        cancel.setPadding(dp(8), dp(4), dp(8), dp(16));
        cancel.setOnClickListener(v -> {
            if (cancelAction != null) cancelAction.run();
            else hideCheck();
        });
        LinearLayout.LayoutParams right = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        right.gravity = Gravity.END;
        cancel.setLayoutParams(right);
        checkTitle = text("", 26, TEXT, true);
        checkTitle.setGravity(Gravity.CENTER);
        checkBig = text("", 22, SOFT, true);
        checkBig.setGravity(Gravity.CENTER);
        checkBig.setPadding(0, dp(18), 0, dp(18));
        checkBody = text("", 17, SOFT, false);
        checkBody.setGravity(Gravity.CENTER);
        checkPrimary = button("Ready", true, null);
        checkSkip = button("Skip this step", false, null);
        LinearLayout.LayoutParams grow = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1);
        View spacer = new View(ctx);
        spacer.setLayoutParams(grow);
        col.addView(cancel);
        col.addView(checkTitle);
        col.addView(checkBig);
        col.addView(checkBody);
        col.addView(spacer);
        col.addView(checkPrimary);
        col.addView(checkSkip);
        if (add(col, params(true, true))) checkView = col;
    }
}
