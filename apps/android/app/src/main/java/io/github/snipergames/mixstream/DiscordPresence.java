package io.github.snipergames.mixstream;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.regex.Pattern;

final class DiscordPresence {
    private static final String DISCORD_PACKAGE = "com.discord";
    private static final long MIN_INTERVAL = 4500;
    private static final long RETRY_INTERVAL = 15000;
    private static final long REFRESH_INTERVAL = 30000;
    private static final Pattern PUBLIC_ID = Pattern.compile("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}");
    private static final Pattern ARTWORK_HOST = Pattern.compile("(?:^|\\.)(?:ytimg\\.com|sndcdn\\.com)$");

    private final Activity activity;
    private final Consumer<String> onStatus;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private Payload desired;
    private String status;
    private boolean initialized;
    private boolean failedToLoad;
    private boolean inFlight;
    private long startedAt;
    private long nextAttempt;

    DiscordPresence(Activity activity, Consumer<String> onStatus) {
        this.activity = activity;
        this.onStatus = onStatus;
        this.status = availability();
    }

    String status() {
        if (desired == null) return availability();
        return status;
    }

    void update(JSObject data) {
        Payload next = data == null ? null : Payload.from(data);
        if (Objects.equals(desired, next)) return;
        boolean revoke = desired != null && (next == null
            || (!desired.playlistId.isEmpty() && !desired.playlistId.equals(next.playlistId))
            || (!desired.playlistName.isEmpty() && !desired.playlistName.equals(next.playlistName)));
        desired = next;
        if (revoke) clearNative();
        if (desired == null) {
            handler.removeCallbacks(tick);
            report(availability());
            return;
        }
        nextAttempt = Math.max(SystemClock.elapsedRealtime(), startedAt + MIN_INTERVAL);
        schedule(0);
    }

    void reconnect() {
        if (desired == null) {
            report(availability());
            return;
        }
        clearNative();
        nextAttempt = Math.max(SystemClock.elapsedRealtime(), startedAt + MIN_INTERVAL);
        schedule(0);
    }

    void close() {
        desired = null;
        handler.removeCallbacks(tick);
        clearNative();
    }

    private void tick() {
        if (desired == null) return;
        String available = availability();
        if (!"ready".equals(available)) {
            report(available);
            if ("missing".equals(available)) schedule(RETRY_INTERVAL);
            return;
        }
        if (!initialize()) {
            report("unavailable");
            return;
        }

        long now = SystemClock.elapsedRealtime();
        if (inFlight) {
            int result = nativePoll();
            if (result == -1 && now - startedAt < 8000) {
                schedule(250);
                return;
            }
            inFlight = false;
            report(result == 1 ? "connected" : "waiting");
            // A newer activity may already be queued for publication.
            if (nextAttempt == startedAt) nextAttempt = now + (result == 1 ? REFRESH_INTERVAL : RETRY_INTERVAL);
        }
        if (now < nextAttempt) {
            schedule(nextAttempt - now);
            return;
        }
        startedAt = now;
        nextAttempt = now;
        inFlight = true;
        nativePublish(utf8(desired.title), utf8(desired.state), utf8(desired.artwork), utf8(desired.playlistId),
            utf8(desired.playlistName), utf8(desired.siteLabel), utf8(desired.playlistLabel), desired.start, desired.end);
        if (!"connected".equals(status)) report("waiting");
        schedule(250);
    }

    private void schedule(long delay) {
        handler.removeCallbacks(tick);
        handler.postDelayed(tick, delay);
    }

    private void clearNative() {
        inFlight = false;
        if (initialized) nativeClear();
    }

    private String availability() {
        if (!BuildConfig.DISCORD_SDK || failedToLoad) return "unavailable";
        try {
            return activity.getPackageManager().getApplicationInfo(DISCORD_PACKAGE, 0).enabled ? "ready" : "missing";
        } catch (PackageManager.NameNotFoundException e) {
            return "missing";
        }
    }

    private boolean initialize() {
        if (initialized) return true;
        try {
            Class.forName("com.discord.socialsdk.DiscordSocialSdkInit")
                .getMethod("setEngineActivity", Activity.class).invoke(null, activity);
            System.loadLibrary("mixstream_discord");
            initialized = true;
        } catch (ReflectiveOperationException | LinkageError | RuntimeException e) {
            failedToLoad = true;
        }
        return initialized;
    }

    private void report(String value) {
        if (!value.equals(status)) {
            status = value;
            onStatus.accept(value);
        }
    }

    private record Payload(String title, String state, String artwork, String playlistId, String playlistName,
                           String siteLabel, String playlistLabel, long start, long end) {
        static Payload from(JSObject data) {
            String id = data.optString("playlistId");
            if (!PUBLIC_ID.matcher(id).matches()) id = "";
            long now = System.currentTimeMillis() / 1000;
            long start = data.optLong("start");
            if (start < now - 86400 || start > now + 5) start = 0;
            long end = data.optLong("end");
            if (start == 0 || end < start || end > start + 86400) end = 0;
            return new Payload(text(data, "title", 100, "MixStream"), text(data, "state", 100, ""),
                publicArtwork(data.optString("artwork")), id, text(data, "playlistName", 100, ""),
                text(data, "siteLabel", 32, "Open MixStream"), text(data, "playlistLabel", 32, "Open playlist"), start, end);
        }
    }

    private static String text(JSObject data, String key, int limit, String fallback) {
        String value = data.optString(key, "").trim();
        if (value.isEmpty()) return fallback;
        int length = Math.min(value.codePointCount(0, value.length()), limit);
        return value.substring(0, value.offsetByCodePoints(0, length));
    }

    private static String publicArtwork(String value) {
        if (value.length() > 2048) return "";
        try {
            URI uri = URI.create(value);
            String host = uri.getHost();
            if ("https".equals(uri.getScheme()) && host != null && ARTWORK_HOST.matcher(host).find() &&
                uri.getUserInfo() == null && uri.getPort() == -1 && uri.getQuery() == null && uri.getFragment() == null) return value;
        } catch (IllegalArgumentException ignored) { /* Use the MixStream logo. */ }
        return "";
    }

    private static byte[] utf8(String value) { return value.getBytes(StandardCharsets.UTF_8); }

    private static native void nativePublish(byte[] title, byte[] state, byte[] artwork, byte[] playlistId, byte[] playlistName,
                                             byte[] siteLabel, byte[] playlistLabel, long start, long end);
    private static native int nativePoll();
    private static native void nativeClear();
}
