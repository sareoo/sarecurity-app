package uk.sarecurity.feed;

import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.annotation.NonNull;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.genai.common.DownloadCallback;
import com.google.mlkit.genai.common.FeatureStatus;
import com.google.mlkit.genai.common.GenAiException;
import com.google.mlkit.genai.prompt.GenerateContentRequest;
import com.google.mlkit.genai.prompt.GenerateContentResponse;
import com.google.mlkit.genai.prompt.Generation;
import com.google.mlkit.genai.prompt.TextPart;
import com.google.mlkit.genai.prompt.java.GenerativeModelFutures;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;

/**
 * JS bridge exposed to the Sarecurity web app as window.SarecurityNano.
 * Uses ML Kit GenAI Prompt API (Gemini Nano via Android AICore) inside the native WebView.
 * The web page calls checkStatus(id), download(id) and generate(id, system, user);
 * results come back through window.__sfNativeNanoResult / __sfNativeNanoProgress.
 */
public final class NanoBridge {
    private final WebView webView;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Executor mainExecutor = command -> main.post(command);
    private GenerativeModelFutures model;

    public NanoBridge(WebView webView) {
        this.webView = webView;
    }

    private synchronized GenerativeModelFutures model() {
        if (model == null) model = GenerativeModelFutures.from(Generation.INSTANCE.getClient());
        return model;
    }

    private static String statusName(int status) {
        if (status == FeatureStatus.AVAILABLE) return "available";
        if (status == FeatureStatus.DOWNLOADABLE) return "downloadable";
        if (status == FeatureStatus.DOWNLOADING) return "downloading";
        return "unavailable";
    }

    private static String errorMessage(Throwable t) {
        if (t == null) return "Gemini Nano failed";
        Throwable cause = t;
        if (t instanceof ExecutionException && t.getCause() != null) cause = t.getCause();
        String msg = cause.getMessage();
        if ((msg == null || msg.trim().isEmpty()) && t.getMessage() != null) msg = t.getMessage();
        if (msg == null || msg.trim().isEmpty()) msg = cause.getClass().getSimpleName();
        return msg;
    }

    private void emitResult(String id, boolean ok, String value) {
        String js = "window.__sfNativeNanoResult && window.__sfNativeNanoResult(" +
                JSONObject.quote(id) + "," + (ok ? "true" : "false") + "," + JSONObject.quote(value == null ? "" : value) + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private void emitProgress(long bytes) {
        String js = "window.__sfNativeNanoProgress && window.__sfNativeNanoProgress(" + bytes + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    @JavascriptInterface
    public void checkStatus(String id) {
        try {
            ListenableFuture<Integer> future = model().checkStatus();
            future.addListener(() -> {
                try {
                    emitResult(id, true, statusName(future.get()));
                } catch (Throwable t) {
                    emitResult(id, false, errorMessage(t));
                }
            }, mainExecutor);
        } catch (Throwable t) {
            emitResult(id, false, errorMessage(t));
        }
    }

    @JavascriptInterface
    public void download(String id) {
        try {
            ListenableFuture<Void> future = model().download(new DownloadCallback() {
                @Override
                public void onDownloadStarted(long bytesToDownload) {
                    emitProgress(0);
                }

                @Override
                public void onDownloadProgress(long totalBytesDownloaded) {
                    emitProgress(totalBytesDownloaded);
                }

                @Override
                public void onDownloadCompleted() {
                    // Completion is reported by the future listener below.
                }

                @Override
                public void onDownloadFailed(@NonNull GenAiException e) {
                    emitResult(id, false, e.getMessage() == null ? "Gemini Nano download failed" : e.getMessage());
                }
            });
            future.addListener(() -> {
                try {
                    future.get();
                    emitResult(id, true, "available");
                } catch (Throwable t) {
                    emitResult(id, false, errorMessage(t));
                }
            }, mainExecutor);
        } catch (Throwable t) {
            emitResult(id, false, errorMessage(t));
        }
    }

    @JavascriptInterface
    public void generate(String id, String system, String user) {
        try {
            String prompt = user == null ? "" : user;
            if (system != null && !system.trim().isEmpty()) {
                prompt = system.trim() + "\n\n" + prompt;
            }
            GenerateContentRequest request = new GenerateContentRequest.Builder(new TextPart(prompt)).build();
            ListenableFuture<GenerateContentResponse> future = model().generateContent(request);
            future.addListener(() -> {
                try {
                    GenerateContentResponse response = future.get();
                    List<com.google.mlkit.genai.prompt.Candidate> candidates = response.getCandidates();
                    String text = (candidates == null || candidates.isEmpty()) ? "" : candidates.get(0).getText();
                    emitResult(id, true, text == null ? "" : text);
                } catch (Throwable t) {
                    emitResult(id, false, errorMessage(t));
                }
            }, mainExecutor);
        } catch (Throwable t) {
            emitResult(id, false, errorMessage(t));
        }
    }
}
