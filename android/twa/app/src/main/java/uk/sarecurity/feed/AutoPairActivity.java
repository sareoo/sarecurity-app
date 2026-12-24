package uk.sarecurity.feed;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputFilter;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Pairs the Android app with the signed-in web account for Android Auto. Opened from the
 * "Open Sarecurity app to finish" link in Settings -> General -> Android Auto, or from the
 * launcher shortcut "Connect Android Auto" where the pairing code can be typed in.
 */
public class AutoPairActivity extends Activity {
    private static final String PREFS = "sarecurity_auto";

    private EditText codeInput;
    private Button connectButton;
    private TextView status;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(buildView());
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private android.view.View buildView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#15171C"));
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(32), dp(24), dp(24));
        scroll.addView(box);

        TextView title = new TextView(this);
        title.setText(R.string.pair_title);
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(title);

        TextView help = new TextView(this);
        help.setText(R.string.pair_help);
        help.setTextColor(Color.parseColor("#B8BEC9"));
        help.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        help.setPadding(0, dp(10), 0, dp(18));
        box.addView(help);

        codeInput = new EditText(this);
        codeInput.setHint(R.string.pair_code_hint);
        codeInput.setSingleLine(true);
        codeInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        codeInput.setFilters(new InputFilter[]{new InputFilter.AllCaps(), new InputFilter.LengthFilter(12)});
        codeInput.setTextColor(Color.WHITE);
        codeInput.setHintTextColor(Color.parseColor("#7C8494"));
        codeInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        box.addView(codeInput);

        connectButton = new Button(this);
        connectButton.setText(R.string.pair_connect);
        connectButton.setOnClickListener(v -> submit());
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        btnLp.topMargin = dp(16);
        box.addView(connectButton, btnLp);

        status = new TextView(this);
        status.setTextColor(Color.parseColor("#B8BEC9"));
        status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        status.setGravity(Gravity.START);
        status.setPadding(0, dp(14), 0, 0);
        box.addView(status);
        return scroll;
    }

    private void handleIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (!"sarecurity".equalsIgnoreCase(data.getScheme()) || !"pair".equalsIgnoreCase(data.getHost())) return;
        String code = data.getQueryParameter("code");
        if (code != null && !code.trim().isEmpty()) {
            codeInput.setText(code.trim().toUpperCase(Locale.ROOT));
            submit();
        }
    }

    private void submit() {
        String code = codeInput.getText().toString().trim();
        if (code.isEmpty()) {
            status.setText(R.string.pair_enter_code);
            return;
        }
        connectButton.setEnabled(false);
        codeInput.setEnabled(false);
        status.setText(R.string.pair_working);
        final String serverBase = getString(R.string.launch_url).replaceAll("/+$", "");
        final String deviceName = (android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL).trim();
        new Thread(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("code", code);
                body.put("deviceName", deviceName);
                JSONObject res = postJson(serverBase + "/api/auto/pair", body);
                String token = res.getString("token");
                String server = res.optString("server", serverBase);
                if (server.endsWith("/")) server = server.substring(0, server.length() - 1);
                String appName = res.optString("appName", "Sarecurity");
                SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
                prefs.edit()
                        .putString("token", token)
                        .putString("server", server)
                        .putString("appName", appName)
                        .putString("pairedAt", new java.util.Date().toString())
                        .apply();
                runOnUiThread(() -> {
                    Toast.makeText(this, getString(R.string.pair_success, appName), Toast.LENGTH_LONG).show();
                    setResult(RESULT_OK);
                    finish();
                });
            } catch (Exception e) {
                final String msg = e.getMessage() == null ? getString(R.string.pair_failed) : e.getMessage();
                runOnUiThread(() -> {
                    connectButton.setEnabled(true);
                    codeInput.setEnabled(true);
                    status.setText(msg);
                });
            }
        }, "sarecurity-auto-pair").start();
    }

    private JSONObject postJson(String url, JSONObject body) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        conn.setRequestProperty("Accept", "application/json");
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream os = conn.getOutputStream()) { os.write(bytes); }
        int code = conn.getResponseCode();
        InputStream is = code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream();
        StringBuilder sb = new StringBuilder();
        if (is != null) {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
        }
        conn.disconnect();
        JSONObject json = sb.length() == 0 ? new JSONObject() : new JSONObject(sb.toString());
        if (code < 200 || code >= 300) {
            throw new IllegalStateException(json.optString("error", "Pairing failed (HTTP " + code + ")"));
        }
        return json;
    }
}
