package uk.sarecurity.feed;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.LibraryResult;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionError;

import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;
import com.google.common.util.concurrent.SettableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Android Auto media library: browse Sarecurity's latest, unread, alert, saved and starred
 * articles in the car and have them read aloud by the phone's text-to-speech engine.
 *
 * The app pairs once from Settings -> General -> Android Auto (or the launcher shortcut) and
 * stores a device token; all content comes from the read-only /api/auto endpoints.
 */
public class AutoMediaService extends MediaLibraryService {
    private static final String TAG = "SarecurityAuto";
    private static final String PREFS = "sarecurity_auto";
    private static final String ROOT_ID = "root";
    private static final String ARTICLE_PREFIX = "article:";

    private ExoPlayer player;
    private MediaLibraryService.MediaLibrarySession mediaSession;
    private TextToSpeech tts;
    private boolean ttsReady;
    private boolean ttsFailed;
    private final List<Runnable> ttsWaiters = new ArrayList<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final Map<String, TtsRequest> ttsRequests = new ConcurrentHashMap<>();
    private final Set<String> markedRead = ConcurrentHashMap.newKeySet();

    private static final class TtsRequest {
        final SettableFuture<File> future = SettableFuture.create();
        final File file;
        TtsRequest(File file) { this.file = file; }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        DefaultMediaNotificationProvider provider = new DefaultMediaNotificationProvider.Builder(this)
                .setChannelId("sarecurity_playback")
                .setChannelName(R.string.playback_channel_name)
                .build();
        provider.setSmallIcon(AppIcons.notificationIconRes(this));
        setMediaNotificationProvider(provider);

        player = new ExoPlayer.Builder(this).build();
        player.setHandleAudioBecomingNoisy(true);
        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (!isPlaying) return;
                MediaItem item = player.getCurrentMediaItem();
                if (item == null || item.mediaId == null || !item.mediaId.startsWith(ARTICLE_PREFIX)) return;
                String articleId = item.mediaId.substring(ARTICLE_PREFIX.length());
                if (markedRead.add(articleId)) markRead(articleId);
            }
        });

        Intent launch = new Intent(this, SarecurityLauncherActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openApp = PendingIntent.getActivity(this, 0, launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        mediaSession = new MediaLibraryService.MediaLibrarySession.Builder(this, player, new LibraryCallback())
                .setSessionActivity(openApp)
                .build();
        initTts();
    }

    @Nullable
    @Override
    public MediaLibraryService.MediaLibrarySession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public void onDestroy() {
        if (mediaSession != null) mediaSession.release();
        if (player != null) player.release();
        if (tts != null) {
            try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
        }
        io.shutdownNow();
        super.onDestroy();
    }

    // ---- Text to speech ---------------------------------------------------------

    private void initTts() {
        tts = new TextToSpeech(this, status -> main.post(() -> {
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true;
                try {
                    int r = tts.setLanguage(Locale.getDefault());
                    if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                        r = tts.setLanguage(Locale.UK);
                        if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                            tts.setLanguage(Locale.US);
                        }
                    }
                    tts.setSpeechRate(1.0f);
                } catch (Exception ignored) {}
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String utteranceId) {}
                    @Override public void onDone(String utteranceId) { completeTts(utteranceId, null); }
                    @Override public void onError(String utteranceId) {
                        completeTts(utteranceId, new IllegalStateException("Text-to-speech failed"));
                    }
                    @Override public void onError(String utteranceId, int errorCode) {
                        completeTts(utteranceId, new IllegalStateException("Text-to-speech failed (" + errorCode + ")"));
                    }
                });
            } else {
                ttsFailed = true;
            }
            List<Runnable> waiters = new ArrayList<>(ttsWaiters);
            ttsWaiters.clear();
            for (Runnable r : waiters) r.run();
        }));
    }

    private void withTts(Runnable action) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post(() -> withTts(action));
            return;
        }
        if (ttsReady || ttsFailed) action.run();
        else ttsWaiters.add(action);
    }

    private void completeTts(String utteranceId, @Nullable Exception error) {
        TtsRequest req = ttsRequests.remove(utteranceId);
        if (req == null) return;
        if (error != null) {
            req.future.setException(error);
            return;
        }
        if (!req.file.exists() || req.file.length() < 44) {
            req.future.setException(new IllegalStateException("Text-to-speech produced no audio"));
            return;
        }
        req.future.set(req.file);
    }

    private File ttsFile(String articleId, String text) {
        File dir = new File(getCacheDir(), "auto_tts");
        if (!dir.exists()) dir.mkdirs();
        String safe = articleId.replaceAll("[^A-Za-z0-9_.-]", "_");
        String hash = Integer.toHexString(text.hashCode());
        return new File(dir, safe + "_" + hash + ".wav");
    }

    private void synthesize(String articleId, String text, File file, SettableFuture<MediaItem> out, MediaItem base) {
        withTts(() -> {
            if (!ttsReady) {
                out.setException(new IllegalStateException("Text-to-speech is not available on this phone"));
                return;
            }
            try {
                int max = TextToSpeech.getMaxSpeechInputLength();
                String speak = text.length() > max - 50 ? text.substring(0, Math.max(0, max - 50)) : text;
                if (file.exists()) file.delete();
                String utteranceId = "auto_" + System.nanoTime();
                TtsRequest req = new TtsRequest(file);
                ttsRequests.put(utteranceId, req);
                req.future.addListener(() -> {
                    try {
                        File f = req.future.get();
                        out.set(base.buildUpon().setUri(Uri.fromFile(f)).build());
                    } catch (Exception e) {
                        out.setException(e);
                    }
                }, MoreExecutors.directExecutor());
                int r = tts.synthesizeToFile(speak, new Bundle(), file, utteranceId);
                if (r != TextToSpeech.SUCCESS) {
                    ttsRequests.remove(utteranceId);
                    out.setException(new IllegalStateException("Text-to-speech could not start"));
                    return;
                }
                main.postDelayed(() -> {
                    TtsRequest pending = ttsRequests.remove(utteranceId);
                    if (pending != null && !pending.future.isDone()) {
                        pending.future.setException(new IllegalStateException("Text-to-speech timed out"));
                    }
                }, 60000);
            } catch (Exception e) {
                out.setException(e);
            }
        });
    }

    // ---- Server API -------------------------------------------------------------

    private JSONObject request(String method, String path, @Nullable JSONObject body) throws Exception {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String token = prefs.getString("token", "");
        String server = prefs.getString("server", getString(R.string.launch_url));
        if (server.endsWith("/")) server = server.substring(0, server.length() - 1);
        if (token.isEmpty()) throw new IllegalStateException("Not connected to Sarecurity");
        HttpURLConnection conn = (HttpURLConnection) new URL(server + path).openConnection();
        conn.setRequestMethod(method);
        conn.setConnectTimeout(12000);
        conn.setReadTimeout(15000);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) { os.write(bytes); }
        }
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
        if (code < 200 || code >= 300) {
            String msg = "HTTP " + code;
            try {
                JSONObject err = new JSONObject(sb.toString());
                if (err.has("error")) msg = err.getString("error");
            } catch (Exception ignored) {}
            throw new IllegalStateException(msg);
        }
        return sb.length() == 0 ? new JSONObject() : new JSONObject(sb.toString());
    }

    private void markRead(String articleId) {
        io.execute(() -> {
            try {
                request("POST", "/api/auto/articles/" + Uri.encode(articleId) + "/read", new JSONObject());
            } catch (Exception e) {
                Log.w(TAG, "mark read " + articleId + ": " + e.getMessage());
            }
        });
    }

    private MediaItem itemFromJson(JSONObject o) {
        String id = o.optString("id", "");
        boolean browsable = o.optBoolean("browsable", false);
        boolean playable = o.optBoolean("playable", false);
        MediaMetadata.Builder md = new MediaMetadata.Builder()
                .setTitle(o.optString("title", "Untitled"))
                .setIsBrowsable(browsable)
                .setIsPlayable(playable);
        String subtitle = o.optString("subtitle", "");
        if (!subtitle.isEmpty()) md.setSubtitle(subtitle);
        String artist = o.optString("artist", "");
        if (!artist.isEmpty()) md.setArtist(artist);
        String artwork = o.optString("artwork", "");
        if (!artwork.isEmpty()) md.setArtworkUri(Uri.parse(artwork));
        md.setMediaType(browsable ? MediaMetadata.MEDIA_TYPE_FOLDER_MIXED : MediaMetadata.MEDIA_TYPE_NEWS);
        return new MediaItem.Builder().setMediaId(id).setMediaMetadata(md.build()).build();
    }

    private ListenableFuture<MediaItem> resolveArticle(MediaItem item) {
        SettableFuture<MediaItem> out = SettableFuture.create();
        String articleId = item.mediaId.substring(ARTICLE_PREFIX.length());
        io.execute(() -> {
            try {
                JSONObject res = request("GET", "/api/auto/articles/" + Uri.encode(articleId), null);
                String text = res.optString("text", "").trim();
                if (text.isEmpty()) throw new IllegalStateException("There is no text to read for this article");
                String title = res.optString("title", "Article");
                String feed = res.optString("feedTitle", "");
                MediaMetadata.Builder md = item.mediaMetadata.buildUpon().setTitle(title);
                if (!feed.isEmpty()) md.setArtist(feed).setSubtitle(feed);
                MediaItem base = item.buildUpon().setMediaMetadata(md.build()).build();
                File file = ttsFile(articleId, text);
                if (file.exists() && file.length() > 100) {
                    out.set(base.buildUpon().setUri(Uri.fromFile(file)).build());
                    return;
                }
                synthesize(articleId, text, file, out, base);
            } catch (Exception e) {
                Log.w(TAG, "resolve " + articleId + ": " + e.getMessage());
                out.setException(e);
            }
        });
        return out;
    }

    private final class LibraryCallback implements MediaLibraryService.MediaLibrarySession.Callback {
        @Override
        public ListenableFuture<LibraryResult<MediaItem>> onGetLibraryRoot(
                @NonNull MediaLibraryService.MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo controller,
                @Nullable MediaLibraryService.LibraryParams params) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            String appName = prefs.getString("appName", "Sarecurity");
            boolean connected = !prefs.getString("token", "").isEmpty();
            MediaMetadata.Builder md = new MediaMetadata.Builder()
                    .setTitle(appName)
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED);
            if (!connected) md.setSubtitle("Connect in Settings on your phone");
            MediaItem root = new MediaItem.Builder().setMediaId(ROOT_ID).setMediaMetadata(md.build()).build();
            return Futures.immediateFuture(LibraryResult.ofItem(root, params));
        }

        @Override
        public ListenableFuture<LibraryResult<MediaItem>> onGetItem(
                @NonNull MediaLibraryService.MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull String mediaId) {
            SettableFuture<LibraryResult<MediaItem>> future = SettableFuture.create();
            io.execute(() -> {
                try {
                    JSONObject res = request("GET", "/api/auto/item?id=" + Uri.encode(mediaId), null);
                    future.set(LibraryResult.ofItem(itemFromJson(res.getJSONObject("item")), null));
                } catch (Exception e) {
                    Log.w(TAG, "item " + mediaId + ": " + e.getMessage());
                    future.set(LibraryResult.ofError(SessionError.ERROR_UNKNOWN));
                }
            });
            return future;
        }

        @Override
        public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetChildren(
                @NonNull MediaLibraryService.MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull String parentId,
                int page,
                int pageSize,
                @Nullable MediaLibraryService.LibraryParams params) {
            SettableFuture<LibraryResult<ImmutableList<MediaItem>>> future = SettableFuture.create();
            io.execute(() -> {
                try {
                    if (getSharedPreferences(PREFS, MODE_PRIVATE).getString("token", "").isEmpty()) {
                        future.set(LibraryResult.ofItemList(new ArrayList<>(), params));
                        return;
                    }
                    JSONObject res = request("GET", "/api/auto/library?parent=" + Uri.encode(parentId), null);
                    JSONArray arr = res.optJSONArray("items");
                    List<MediaItem> items = new ArrayList<>();
                    if (arr != null) {
                        for (int i = 0; i < arr.length(); i++) items.add(itemFromJson(arr.getJSONObject(i)));
                    }
                    future.set(LibraryResult.ofItemList(items, params));
                } catch (Exception e) {
                    Log.w(TAG, "library " + parentId + ": " + e.getMessage());
                    future.set(LibraryResult.ofError(SessionError.ERROR_UNKNOWN));
                }
            });
            return future;
        }

        @Override
        public ListenableFuture<LibraryResult<Void>> onSubscribe(
                @NonNull MediaLibraryService.MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull String parentId,
                @Nullable MediaLibraryService.LibraryParams params) {
            return Futures.immediateFuture(LibraryResult.ofVoid(params));
        }

        @Override
        public ListenableFuture<LibraryResult<Void>> onUnsubscribe(
                @NonNull MediaLibraryService.MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull String parentId) {
            return Futures.immediateFuture(LibraryResult.ofVoid());
        }

        @Override
        public ListenableFuture<LibraryResult<Void>> onSearch(
                @NonNull MediaLibraryService.MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull String query,
                @Nullable MediaLibraryService.LibraryParams params) {
            return Futures.immediateFuture(LibraryResult.ofVoid(params));
        }

        @Override
        public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetSearchResult(
                @NonNull MediaLibraryService.MediaLibrarySession session,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull String query,
                int page,
                int pageSize,
                @Nullable MediaLibraryService.LibraryParams params) {
            SettableFuture<LibraryResult<ImmutableList<MediaItem>>> future = SettableFuture.create();
            io.execute(() -> {
                try {
                    JSONObject res = request("GET", "/api/auto/library?parent=search&q=" + Uri.encode(query), null);
                    JSONArray arr = res.optJSONArray("items");
                    List<MediaItem> items = new ArrayList<>();
                    if (arr != null) {
                        for (int i = 0; i < arr.length(); i++) items.add(itemFromJson(arr.getJSONObject(i)));
                    }
                    future.set(LibraryResult.ofItemList(items, params));
                } catch (Exception e) {
                    Log.w(TAG, "search " + query + ": " + e.getMessage());
                    future.set(LibraryResult.ofError(SessionError.ERROR_UNKNOWN));
                }
            });
            return future;
        }

        @Override
        public ListenableFuture<List<MediaItem>> onAddMediaItems(
                @NonNull MediaSession mediaSession,
                @NonNull MediaSession.ControllerInfo controller,
                @NonNull List<MediaItem> mediaItems) {
            List<ListenableFuture<MediaItem>> futures = new ArrayList<>();
            for (MediaItem item : mediaItems) {
                if (item.mediaId != null && item.mediaId.startsWith(ARTICLE_PREFIX)) {
                    futures.add(resolveArticle(item));
                } else {
                    futures.add(Futures.immediateFuture(item));
                }
            }
            return Futures.allAsList(futures);
        }
    }
}
