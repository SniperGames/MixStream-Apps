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
import android.os.IBinder;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;

public class PlaybackService extends Service {
    private static final String CHANNEL = "mixstream_playback";
    private static final int NOTIFICATION = 23;
    private static PlaybackService instance;
    private static MixStreamAndroid owner;
    private static JSObject media;

    private MediaSession session;
    private boolean foreground;
    private final BroadcastReceiver headphones = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) send("pause", -1);
        }
    };

    static void update(MixStreamAndroid plugin, JSObject value) {
        owner = plugin;
        if (value == null || !"soundcloud".equals(value.getString("source"))) {
            media = null;
            if (instance != null) instance.stopSelf();
            return;
        }
        media = value;
        if (instance != null) instance.refresh(false);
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
        if (owner != null && media != null) owner.mediaAction(action, position);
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
        ContextCompat.registerReceiver(this, headphones, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED);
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
        if (media == null) return;
        boolean playing = media.optBoolean("playing");
        boolean paused = media.optBoolean("paused");
        String title = media.optString("title", "MixStream");
        String artist = media.optString("artist", "SoundCloud");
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
            stopForeground(STOP_FOREGROUND_DETACH);
            foreground = false;
        }
    }

    @Override public void onTaskRemoved(Intent intent) {
        send("pause", -1);
        stopSelf();
    }

    @Override public void onDestroy() {
        unregisterReceiver(headphones);
        if (session != null) session.release();
        getSystemService(NotificationManager.class).cancel(NOTIFICATION);
        instance = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
