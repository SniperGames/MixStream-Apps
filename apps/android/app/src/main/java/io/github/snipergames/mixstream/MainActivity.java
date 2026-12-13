package io.github.snipergames.mixstream;

import android.os.Bundle;
import android.widget.TextView;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void load() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            TextView message = new TextView(this);
            message.setText(R.string.update_webview);
            message.setPadding(32, 48, 32, 48);
            setContentView(message);
            return;
        }
        super.load();
        // Keep the origin-scoped message listener. Remove the legacy fallback interface.
        bridge.getWebView().removeJavascriptInterface("androidBridge");
    }

    @Override
    public void onCreate(Bundle state) {
        registerPlugin(MixStreamAndroid.class);
        super.onCreate(state);
    }
}
