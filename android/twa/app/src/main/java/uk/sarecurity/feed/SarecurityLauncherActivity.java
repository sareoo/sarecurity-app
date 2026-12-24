package uk.sarecurity.feed;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/**
 * Native WebView host for the Sarecurity web app.
 *
 * The previous Trusted Web Activity wrapper could not expose Android's on-device Gemini Nano.
 * Running the app in a WebView lets us inject the NanoBridge JS interface backed by ML Kit
 * GenAI Prompt API (AICore), while keeping cookies/local storage, file uploads, downloads,
 * external links, share intents and the existing icon picker / Android Auto services.
 */
public class SarecurityLauncherActivity extends Activity {
    private static final String PREFS = "sarecurity_native";
    private static final String KEY_ASKED = "notification_permission_asked";
    private static final int REQUEST_NOTIFICATIONS = 4101;
    private static final int REQUEST_FILE = 4102;

    private WebView webView;
    private FrameLayout root;
    private ValueCallback<Uri[]> filePathCallback;
    private String launchBase;
    private int barColor = 0xFF15171C;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        AppIcons.ensure(this);
        launchBase = getString(R.string.launch_url).replaceAll("/+$", "");
        requestNotificationPermissionOnce();

        // Draw edge-to-edge but pad the WebView out of the status/navigation bars and keyboard.
        // The root background fills the bars with the active theme's panel colour.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        root = new FrameLayout(this);
        root.setBackgroundColor(barColor);
        webView = new WebView(this);
        // Keep WebView on a hardware layer with a high-priority renderer so CSS slide
        // transitions stay smooth and do not drop/flash their composited layer.
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        try { webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false); } catch (Exception ignored) {}
        webView.setBackgroundColor(barColor);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout()
                    | WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        setContentView(root);
        applyBarColor(barColor);
        ViewCompat.requestApplyInsets(root);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setUserAgentString(s.getUserAgentString() + " SarecurityAndroid");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) s.setSafeBrowsingEnabled(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new NanoBridge(webView), "SarecurityNano");
        webView.addJavascriptInterface(new PasskeyBridge(webView, this), "SarecurityPasskey");
        webView.addJavascriptInterface(new AppBridge(this), "SarecurityApp");
        webView.addJavascriptInterface(new ThemeBridge(), "SarecurityTheme");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(Intent.createChooser(intent, "Choose file"), REQUEST_FILE);
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });
        webView.setDownloadListener(downloadListener());

        loadInitialIntent(getIntent());
    }

    private void applyBarColor(int color) {
        barColor = color;
        if (root != null) root.setBackgroundColor(color);
        try {
            getWindow().setStatusBarColor(color);
            getWindow().setNavigationBarColor(color);
            double lum = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) / 255.0;
            boolean light = lum > 0.62;
            WindowInsetsControllerCompat ctrl = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            ctrl.setAppearanceLightStatusBars(light);
            ctrl.setAppearanceLightNavigationBars(light);
        } catch (Exception ignored) {}
    }

    private final class ThemeBridge {
        @JavascriptInterface
        public void setColor(String hex) {
            try {
                final int color = Color.parseColor(String.valueOf(hex).trim());
                runOnUiThread(() -> applyBarColor(color));
            } catch (Exception ignored) {}
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        loadInitialIntent(intent);
    }

    private void requestNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            if (!prefs.getBoolean(KEY_ASKED, false)) {
                prefs.edit().putBoolean(KEY_ASKED, true).apply();
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQUEST_NOTIFICATIONS);
            }
        }
    }

    private String appHost() {
        try { return Uri.parse(launchBase).getHost(); } catch (Exception e) { return "feed.sarecurity.uk"; }
    }

    private boolean isAppUrl(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        String app = appHost() == null ? "" : appHost().toLowerCase();
        return "https".equals(scheme) && (host.equals(app) || host.endsWith(".sarecurity.uk"));
    }

    private boolean handleUrl(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        if ("sarecurity".equals(scheme)) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) {}
            return true;
        }
        if ("http".equals(scheme) || "https".equals(scheme)) {
            if (isAppUrl(uri)) return false;
            try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) {}
            return true;
        }
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) {}
        return true;
    }

    private String shareUrl(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null) text = "";
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject == null) subject = "";
        String url = "";
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("https?://[^\\s]+").matcher(text);
        if (m.find()) {
            url = m.group();
            if (text.trim().equals(url)) text = "";
        }
        try {
            return launchBase + "/share?url=" + URLEncoder.encode(url, StandardCharsets.UTF_8.name())
                    + "&title=" + URLEncoder.encode(subject, StandardCharsets.UTF_8.name())
                    + "&text=" + URLEncoder.encode(text, StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return launchBase + "/share";
        }
    }

    private void loadInitialIntent(Intent intent) {
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            Uri data = intent.getData();
            if (isAppUrl(data)) { webView.loadUrl(data.toString()); return; }
            if ("sarecurity".equalsIgnoreCase(data.getScheme())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, data)); } catch (Exception ignored) {}
            }
        }
        String share = shareUrl(intent);
        webView.loadUrl(share != null ? share : launchBase + "/");
    }

    private DownloadListener downloadListener() {
        return (url, userAgent, contentDisposition, mimetype, contentLength) -> {
            try {
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) req.addRequestHeader("cookie", cookies);
                if (userAgent != null) req.addRequestHeader("User-Agent", userAgent);
                if (mimetype != null) req.setMimeType(mimetype);
                String name = URLUtil.guessFileName(url, contentDisposition, mimetype);
                req.setTitle(name);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
                DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                if (dm != null) dm.enqueue(req);
            } catch (Exception ignored) {}
        };
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_FILE) {
            if (filePathCallback == null) { super.onActivityResult(requestCode, resultCode, data); return; }
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            if (results == null && resultCode == RESULT_OK && data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            webView.onPause();
            CookieManager.getInstance().flush();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("SarecurityNano");
            webView.removeJavascriptInterface("SarecurityPasskey");
            webView.removeJavascriptInterface("SarecurityApp");
            webView.removeJavascriptInterface("SarecurityTheme");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView == null) { super.onBackPressed(); return; }
        // Let the web app close an open palette/modal/sidebar first; if nothing handled it,
        // fall back to WebView history and then exit the app.
        webView.evaluateJavascript(
                "(function(){try{return !!(window.__sfHandleBack && window.__sfHandleBack());}catch(e){return false;}})()",
                value -> {
                    if ("true".equals(value)) return;
                    if (webView != null && webView.canGoBack()) webView.goBack();
                    else super.onBackPressed();
                });
    }
}
