package app.cooldown.coach;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/**
 * Cooldown's only screen: a full-screen WebView that runs the Cooldown web app from inside the APK.
 * Every file is served from the APK's assets, so the app works with no internet and nothing leaves the phone.
 * This class handles what a browser would: camera and microphone permissions, rotation for the game,
 * the back button and full screen. NativeBridge adds voice, sharing, saving files, haptics and battery.
 */
public class MainActivity extends Activity {
    static final String TAG = "Cooldown";
    /** A reserved https address that never reaches the network: requests to it are answered from the APK. */
    static final String HOST = "appassets.androidplatform.net";
    static final String HOME = "https://" + HOST + "/index.html";
    static final int BACKGROUND = Color.rgb(0x0e, 0x1a, 0x24);
    private static final int REQUEST_MEDIA = 7;
    private static final int REQUEST_GUARD = 8;

    private FrameLayout root;
    private WebView web;
    private AssetServer assets;
    private NativeBridge bridge;
    private GuardBridge guard;
    private PermissionRequest pendingRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setBackgroundDrawable(new ColorDrawable(BACKGROUND));
        if (Build.VERSION.SDK_INT >= 28) {
            // Keep the page clear of punch-hole cameras and notches.
            getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
        }
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);

        assets = new AssetServer(getAssets());
        bridge = new NativeBridge(this);
        guard = new GuardBridge(this);
        root = new FrameLayout(this);
        root.setBackgroundColor(BACKGROUND);
        setContentView(root);
        createWebView();
        web.loadUrl(HOME + routeOf(getIntent()));
        hideSystemBars();
    }

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    private void createWebView() {
        web = new WebView(this);
        web.setBackgroundColor(BACKGROUND);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        // The layout is designed at the default text size; the phone's font scale would break the game HUD.
        s.setTextZoom(100);
        // Pages come from the APK, so there is nothing for Safe Browsing to look up.
        s.setSafeBrowsingEnabled(false);
        s.setUserAgentString(s.getUserAgentString() + " CooldownApp/" + BuildConfig.VERSION_NAME);

        bridge.attach(web);
        web.addJavascriptInterface(bridge, "CooldownNative");
        web.addJavascriptInterface(guard, "CooldownGuard");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.requestFocus();
    }

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if ("https".equals(url.getScheme()) && HOST.equals(url.getHost())) return assets.serve(url.getPath());
            return null; // only the optional AI coach's model download goes to the network
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (HOST.equals(url.getHost())) return false;
            openExternal(url); // links to sources and licences open in the phone's browser
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Android stopped the page's renderer (usually to free memory). Start again instead of crashing.
            Log.w(TAG, "WebView renderer gone, crashed=" + detail.didCrash());
            root.removeView(web);
            web.destroy();
            createWebView();
            web.loadUrl(HOME);
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            runOnUiThread(() -> handlePermission(request));
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (pendingRequest == request) pendingRequest = null;
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage m) {
            Log.println(m.messageLevel() == ConsoleMessage.MessageLevel.ERROR ? Log.ERROR : Log.DEBUG, TAG,
                    m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
            return true;
        }
    }

    // ---------- camera and microphone ----------

    private void handlePermission(PermissionRequest request) {
        Uri origin = request.getOrigin();
        if (origin == null || !HOST.equals(origin.getHost())) {
            request.deny();
            return;
        }
        List<String> missing = new ArrayList<>();
        for (String resource : request.getResources()) {
            String permission = androidPermission(resource);
            if (permission != null && !has(permission)) missing.add(permission);
        }
        if (missing.isEmpty()) {
            grantAllowed(request);
            return;
        }
        if (pendingRequest != null) pendingRequest.deny();
        pendingRequest = request;
        requestPermissions(missing.toArray(new String[0]), REQUEST_MEDIA);
    }

    private static String androidPermission(String resource) {
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        return null;
    }

    private boolean has(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private void grantAllowed(PermissionRequest request) {
        List<String> allowed = new ArrayList<>();
        for (String resource : request.getResources()) {
            String permission = androidPermission(resource);
            if (permission != null && has(permission)) allowed.add(resource);
        }
        if (allowed.isEmpty()) request.deny();
        else request.grant(allowed.toArray(new String[0]));
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQUEST_GUARD) {
            for (int i = 0; i < permissions.length; i++) {
                if (results[i] != PackageManager.PERMISSION_GRANTED && !shouldShowRequestPermissionRationale(permissions[i])) {
                    if (Manifest.permission.CAMERA.equals(permissions[i])) explainBlocked(permissions[i]);
                    else openAppSettings();
                }
            }
            guardChanged();
            return;
        }
        if (requestCode != REQUEST_MEDIA || pendingRequest == null) return;
        PermissionRequest request = pendingRequest;
        pendingRequest = null;
        grantAllowed(request);
        for (int i = 0; i < permissions.length; i++) {
            // "Don't ask again" was chosen earlier, so Android no longer shows its own dialog.
            if (results[i] != PackageManager.PERMISSION_GRANTED && !shouldShowRequestPermissionRationale(permissions[i])) {
                explainBlocked(permissions[i]);
                break;
            }
        }
    }

    private void explainBlocked(String permission) {
        boolean camera = Manifest.permission.CAMERA.equals(permission);
        new AlertDialog.Builder(this)
                .setTitle(camera ? R.string.camera_blocked_title : R.string.mic_blocked_title)
                .setMessage(camera ? R.string.camera_blocked_body : R.string.mic_blocked_body)
                .setPositiveButton(R.string.open_settings, (d, w) -> openAppSettings())
                .setNegativeButton(R.string.not_now, null)
                .show();
    }

    /** The Guard's setup asks for the camera or notifications from its own screen. */
    void requestGuardPermission(String permission) {
        if (has(permission)) guardChanged();
        else requestPermissions(new String[]{permission}, REQUEST_GUARD);
    }

    /** Tells the Guard screen to read its state again (after a permission answer or a trip to Settings). */
    void guardChanged() {
        if (web != null) web.evaluateJavascript("window.__guardChanged && window.__guardChanged()", null);
    }

    void openAppSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
        } catch (ActivityNotFoundException e) {
            Log.w(TAG, "No app settings screen", e);
        }
    }

    // ---------- screen ----------

    /** Called by the page: "landscape" for a match, "portrait" for everything else. */
    void setOrientation(String mode) {
        String m = mode == null ? "" : mode;
        if (m.startsWith("landscape")) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        else if (m.equals("any") || m.equals("natural")) setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        else setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    }

    void keepScreenOn(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    /** Full screen like a game: the status and navigation bars come back with a swipe from the edge. */
    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        hideSystemBars();
        // The WebView holds back camera and microphone requests until its page has focus. Without this, a camera
        // that restarts by itself (opening the app, coming back from the background) waits for the first touch.
        web.requestFocus();
    }

    // ---------- back button ----------

    /** The page decides first: close a dialog, end a match, or go back a screen. On Home, back leaves the app. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.__cooldownBack ? window.__cooldownBack() : 'route'", value -> {
            String answer = value == null ? "" : value.replace("\"", "");
            switch (answer) {
                case "handled":
                    break;
                case "hint":
                    Toast.makeText(this, R.string.back_during_break, Toast.LENGTH_SHORT).show();
                    break;
                case "route":
                    if (web.canGoBack()) web.goBack();
                    else web.evaluateJavascript("location.hash = '#/home'", null);
                    break;
                default:
                    finish();
            }
        });
    }

    // ---------- other apps ----------

    void openExternal(Uri url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_SHORT).show();
        }
    }

    // ---------- lifecycle ----------

    /**
     * The screen an intent asks for. The Guard's notification opens the Guard. The website's "Open Cooldown" link,
     * cooldown://connect/ABCD-2345, opens the account screen with the code filled in. Any app or page can send such a
     * link, so only a code's own characters pass, and nothing connects until the player taps Connect.
     */
    private static String routeOf(Intent intent) {
        if (intent == null) return "";
        if ("guard".equals(intent.getStringExtra("route"))) return "#/guard";
        if ("fit".equals(intent.getStringExtra("route"))) return "#/fit"; // a reminder was tapped
        Uri link = Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getData() : null;
        if (link == null || !"cooldown".equals(link.getScheme()) || !"connect".equals(link.getHost())) return "";
        String code = link.getLastPathSegment();
        return code != null && code.matches("[A-Z0-9]{4}-?[A-Z0-9]{4}") ? "#/account/" + code : "#/account";
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String route = routeOf(intent); // only fixed text and a code's letters and digits
        if (!route.isEmpty()) web.evaluateJavascript("location.hash = '" + route + "'", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        web.resumeTimers();
        hideSystemBars();
        // The Guard needs the app on screen to start (Android's rule for the camera). If Android stopped it,
        // opening Cooldown brings it back.
        if (guard.shouldResume()) GuardBridge.startService(this);
        guardChanged();
    }

    @Override
    protected void onPause() {
        // Like a phone browser with a hidden tab: the match clock and timers stop while Cooldown is in the background.
        web.onPause();
        web.pauseTimers();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        bridge.shutdown();
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
