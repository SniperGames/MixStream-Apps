package io.github.snipergames.mixstream;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;

public class PlaybackService extends Service {
    private static final String CHANNEL = "mixstream_playback";
    private static final int NOTIFICATION = 23;
    private static final long LOCK_TRANSITION_MS = 8000;
    private static final long LOCK_SETTLE_MS = 180;
    private static PlaybackService instance;
    private static MixStreamAndroid owner;
    private static JSObject media;

    private MediaSession session;
    private boolean foreground;
    private long pauseGraceUntil;
    private String pausedAtLock;
    private String pendingLockEntry;
    private long keepForegroundUntil;
    private boolean finalLockCheck;
    private boolean earlyReloadSent;
    private PowerManager.WakeLock lockTransition;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable finishLockTransition = () -> refresh(false);
    private final Runnable inspectLockPlayback = this::checkPlaybackAfterLock;
    private final Runnable tryEarlyLockReload = () -> {
        if (canReloadAfterLock() && media.optBoolean("paused") && !earlyReloadSent) {
            earlyReloadSent = true;
            reloadAfterLock(true);
        }
    };
    private final BroadcastReceiver playbackEvents = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (Intent.ACTION_SCREEN_OFF.equals(action)) beginLockRecovery();
            if (Intent.ACTION_SCREEN_ON.equals(action)) {
                cancelLockRecovery();
                if (owner != null) owner.refreshPlaybackVisibility();
            }
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(action)) send("pause", -1);
        }
    };

    static void update(MixStreamAndroid plugin, JSObject value) {
        owner = plugin;
        String source = value == null ? "" : value.optString("source");
        if (!"soundcloud".equals(source) && !"youtube".equals(source)) {
            media = null;
            if (instance != null) instance.stopSelf();
            return;
        }
        JSObject previous = media;
        media = value;
        if (instance != null) instance.updateMedia(previous);
        else if (value.optBoolean("playing")) {
            try {
                ContextCompat.startForegroundService(plugin.getContext(), new Intent(plugin.getContext(), PlaybackService.class));
            } catch (IllegalStateException ignored) {
                // Starting a foreground service can be unavailable after Android has backgrounded the app.
            }
        }
    }

    static void detach(MixStreamAndroid plugin) {
        if (owner == plugin) {
            update(plugin, null);
            owner = null;
        }
    }

    private static void send(String action, long position) {
        if (instance != null) instance.cancelLockRecovery();
        if (owner != null && media != null) owner.mediaAction(action, position, media.optString("entryId", null), false);
    }

    static boolean youtubePlaying() {
        return media != null && "youtube".equals(media.optString("source")) && media.optBoolean("playing");
    }

    private boolean screenIsOff() {
        PowerManager power = getSystemService(PowerManager.class);
        return power != null && !power.isInteractive();
    }

    private void updateMedia(JSObject previous) {
        String entry = media.optString("entryId");
        boolean sameEntry = previous != null && entry.equals(previous.optString("entryId"));
        if (!sameEntry || media.optBoolean("playing")) pausedAtLock = null;
        if (sameEntry && previous.optBoolean("playing") && media.optBoolean("paused") && screenIsOff()) {
            pausedAtLock = entry;
        }
        if (pendingLockEntry != null) {
            if (!entry.equals(pendingLockEntry)) {
                cancelLockRecovery();
            } else if (media.optBoolean("paused")) {
                scheduleEarlyReload();
            }
        }
        refresh(false);
    }

    private void beginLockRecovery() {
        if (media == null || !"youtube".equals(media.optString("source"))) return;
        String entry = media.optString("entryId");
        boolean wasPlaying = media.optBoolean("playing") || entry.equals(pausedAtLock);
        cancelLockRecovery();
        if (!wasPlaying || entry.isEmpty()) return;

        pendingLockEntry = entry;
        finalLockCheck = false;
        earlyReloadSent = false;
        keepForegroundUntil = SystemClock.elapsedRealtime() + LOCK_TRANSITION_MS;
        PowerManager power = getSystemService(PowerManager.class);
        if (power != null) {
            lockTransition = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MixStream:lock-transition");
            lockTransition.setReferenceCounted(false);
            lockTransition.acquire(LOCK_TRANSITION_MS);
        }
        if (owner != null) owner.refreshPlaybackVisibility();
        if (media.optBoolean("paused")) scheduleEarlyReload();
        handler.postDelayed(inspectLockPlayback, 1200);
    }

    private boolean canReloadAfterLock() {
        return pendingLockEntry != null && media != null && screenIsOff() &&
            pendingLockEntry.equals(media.optString("entryId"));
    }

    private void scheduleEarlyReload() {
        if (earlyReloadSent) return;
        handler.removeCallbacks(tryEarlyLockReload);
        long screenOffAt = keepForegroundUntil - LOCK_TRANSITION_MS;
        long delay = screenOffAt + LOCK_SETTLE_MS - SystemClock.elapsedRealtime();
        handler.postDelayed(tryEarlyLockReload, Math.max(0, delay));
    }

    private void reloadAfterLock(boolean early) {
        if (owner != null) owner.mediaAction("reloadAfterLock", -1, pendingLockEntry, early);
    }

    private void checkPlaybackAfterLock() {
        if (!canReloadAfterLock()) {
            cancelLockRecovery();
            return;
        }
        AudioManager audio = getSystemService(AudioManager.class);
        boolean silent = audio != null && !audio.isMusicActive();
        boolean paused = media.optBoolean("paused");
        if ((paused && (!earlyReloadSent || finalLockCheck)) ||
            (finalLockCheck && media.optBoolean("playing") && silent)) {
            reloadAfterLock(false);
            pendingLockEntry = null;
            handler.removeCallbacks(tryEarlyLockReload);
        } else if (!finalLockCheck && (paused || media.optBoolean("playing"))) {
            finalLockCheck = true;
            handler.postDelayed(inspectLockPlayback, 2400);
        } else {
            cancelLockRecovery();
        }
    }

    private void cancelLockRecovery() {
        handler.removeCallbacks(inspectLockPlayback);
        handler.removeCallbacks(tryEarlyLockReload);
        pendingLockEntry = null;
        pausedAtLock = null;
        keepForegroundUntil = 0;
        if (lockTransition != null && lockTransition.isHeld()) lockTransition.release();
        lockTransition = null;
    }

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, getString(R.string.playback_channel), NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
        }
        session = new MediaSession(this, "MixStream");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { send("play", -1); }
            @Override public void onPause() { send("pause", -1); }
            @Override public void onStop() { send("pause", -1); }
            @Override public void onSkipToPrevious() { send("previous", -1); }
            @Override public void onSkipToNext() { send("next", -1); }
            @Override public void onSeekTo(long position) { send("seek", position); }
        });
        IntentFilter events = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        events.addAction(Intent.ACTION_SCREEN_OFF);
        events.addAction(Intent.ACTION_SCREEN_ON);
        ContextCompat.registerReceiver(this, playbackEvents, events, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (media == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent == null ? null : intent.getAction();
        if ("play".equals(action) || "pause".equals(action) || "previous".equals(action) || "next".equals(action)) {
            send(action, -1);
        }
        refresh(action == null);
        return START_NOT_STICKY;
    }

    private Notification.Action action(int icon, int title, String action) {
        Intent intent = new Intent(this, PlaybackService.class).setAction(action);
        PendingIntent target = PendingIntent.getService(this, action.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(icon, getString(title), target).build();
    }

    private void refresh(boolean starting) {
        handler.removeCallbacks(finishLockTransition);
        if (media == null) return;
        boolean playing = media.optBoolean("playing");
        boolean paused = media.optBoolean("paused");
        if (playing) pauseGraceUntil = 0;
        String title = media.optString("title", "MixStream");
        String artist = media.optString("artist", "MixStream");
        long position = Math.round(media.optDouble("position", 0) * 1000);
        long duration = Math.round(media.optDouble("duration", 0) * 1000);
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, duration).build());
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE |
                PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SEEK_TO)
            .setState(playing ? PlaybackState.STATE_PLAYING : paused ? PlaybackState.STATE_PAUSED : PlaybackState.STATE_BUFFERING,
                position, playing ? 1f : 0f)
            .build());
        session.setActive(true);
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        Notification notification = builder.setSmallIcon(R.drawable.ic_playback)
            .setContentTitle(title).setContentText(artist).setOngoing(playing).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(content)
            .addAction(action(android.R.drawable.ic_media_previous, R.string.media_previous, "previous"))
            .addAction(playing ? action(android.R.drawable.ic_media_pause, R.string.media_pause, "pause") :
                action(android.R.drawable.ic_media_play, R.string.media_play, "play"))
            .addAction(action(android.R.drawable.ic_media_next, R.string.media_next, "next"))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
            .build();
        if ((playing || starting) && !foreground) {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTIFICATION, notification);
            foreground = true;
        } else {
            getSystemService(NotificationManager.class).notify(NOTIFICATION, notification);
        }
        if (paused && foreground) {
            long now = SystemClock.elapsedRealtime();
            long timeLeft = keepForegroundUntil - now;
            if ("youtube".equals(media.optString("source"))) {
                // WebView can report the pause before Android delivers SCREEN_OFF.
                if (pauseGraceUntil == 0) pauseGraceUntil = now + 1000;
                timeLeft = Math.max(timeLeft, pauseGraceUntil - now);
            }
            if (timeLeft > 0) handler.postDelayed(finishLockTransition, timeLeft);
            else {
                stopForeground(STOP_FOREGROUND_DETACH);
                foreground = false;
            }
        }
    }

    @Override public void onTaskRemoved(Intent intent) {
        send("pause", -1);
        stopSelf();
    }

    @Override public void onDestroy() {
        cancelLockRecovery();
        handler.removeCallbacks(finishLockTransition);
        unregisterReceiver(playbackEvents);
        if (session != null) session.release();
        getSystemService(NotificationManager.class).cancel(NOTIFICATION);
        instance = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
