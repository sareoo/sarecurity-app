package uk.sarecurity.feed;

import android.app.Activity;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialException;

import org.json.JSONObject;

import java.util.Collections;
import java.util.concurrent.Executor;

/**
 * JS bridge exposed as window.SarecurityPasskey. WebView does not implement WebAuthn,
 * so this routes navigator.credentials-style create/get calls through Android Credential
 * Manager (Google Password Manager / device passkeys) using the standard WebAuthn JSON.
 */
public final class PasskeyBridge {
    private final WebView webView;
    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Executor mainExecutor = command -> main.post(command);

    public PasskeyBridge(WebView webView, Activity activity) {
        this.webView = webView;
        this.activity = activity;
    }

    private void emitResult(String id, boolean ok, String value) {
        String js = "window.__sfNativePasskeyResult && window.__sfNativePasskeyResult(" +
                JSONObject.quote(id) + "," + (ok ? "true" : "false") + "," + JSONObject.quote(value == null ? "" : value) + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private static String errorMessage(Throwable t) {
        if (t == null) return "Passkey failed";
        String msg = t.getMessage();
        if (msg == null || msg.trim().isEmpty()) msg = t.getClass().getSimpleName();
        return msg;
    }

    @JavascriptInterface
    public boolean isSupported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
    }

    @JavascriptInterface
    public void create(String id, String requestJson) {
        if (!isSupported()) { emitResult(id, false, "Passkeys on Android need Android 9 or later."); return; }
        try {
            CredentialManager manager = CredentialManager.create(activity);
            CreatePublicKeyCredentialRequest request = new CreatePublicKeyCredentialRequest(
                    requestJson, null, false, null, false, false);
            manager.createCredentialAsync(activity, request, null, mainExecutor,
                    new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                        @Override
                        public void onResult(@NonNull CreateCredentialResponse result) {
                            if (result instanceof CreatePublicKeyCredentialResponse) {
                                emitResult(id, true, ((CreatePublicKeyCredentialResponse) result).getRegistrationResponseJson());
                            } else {
                                emitResult(id, false, "Unexpected credential response type");
                            }
                        }

                        @Override
                        public void onError(@NonNull CreateCredentialException e) {
                            emitResult(id, false, errorMessage(e));
                        }
                    });
        } catch (Throwable t) {
            emitResult(id, false, errorMessage(t));
        }
    }

    @JavascriptInterface
    public void get(String id, String requestJson) {
        if (!isSupported()) { emitResult(id, false, "Passkeys on Android need Android 9 or later."); return; }
        try {
            CredentialManager manager = CredentialManager.create(activity);
            GetPublicKeyCredentialOption option = new GetPublicKeyCredentialOption(requestJson, null, Collections.emptySet());
            GetCredentialRequest request = new GetCredentialRequest(
                    Collections.singletonList(option), (String) null, false, null, false);
            manager.getCredentialAsync(activity, request, null, mainExecutor,
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(@NonNull GetCredentialResponse result) {
                            if (result.getCredential() instanceof PublicKeyCredential) {
                                emitResult(id, true, ((PublicKeyCredential) result.getCredential()).getAuthenticationResponseJson());
                            } else {
                                emitResult(id, false, "No passkey was selected");
                            }
                        }

                        @Override
                        public void onError(@NonNull GetCredentialException e) {
                            emitResult(id, false, errorMessage(e));
                        }
                    });
        } catch (Throwable t) {
            emitResult(id, false, errorMessage(t));
        }
    }
}
