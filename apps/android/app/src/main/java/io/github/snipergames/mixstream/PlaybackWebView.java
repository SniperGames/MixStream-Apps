package io.github.snipergames.mixstream;

import android.app.KeyguardManager;
import android.content.Context;
import android.os.PowerManager;
import android.util.AttributeSet;
import com.getcapacitor.CapacitorWebView;

public final class PlaybackWebView extends CapacitorWebView {
    private boolean heldVisible;

    public PlaybackWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    void refreshPlaybackVisibility() {
        // The framework still owns the actual window and lock screen.
        if (heldVisible || getWindowVisibility() != VISIBLE) onWindowVisibilityChanged(getWindowVisibility());
    }

    @Override protected void onWindowVisibilityChanged(int visibility) {
        heldVisible = visibility != VISIBLE && PlaybackService.youtubePlaying() && screenOffOrLocked();
        super.onWindowVisibilityChanged(heldVisible ? VISIBLE : visibility);
    }

    private boolean screenOffOrLocked() {
        PowerManager power = getContext().getSystemService(PowerManager.class);
        KeyguardManager keyguard = getContext().getSystemService(KeyguardManager.class);
        return (power != null && !power.isInteractive()) || (keyguard != null && keyguard.isKeyguardLocked());
    }
}
