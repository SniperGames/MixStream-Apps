package io.github.snipergames.mixstream;

import android.os.Bundle;
import android.util.Log;
import android.webkit.WebView;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;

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
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebView webView = findViewById(com.getcapacitor.android.R.id.webview);
            try (InputStream input = getAssets().open("youtube-background-playback.js")) {
                WebViewCompat.addDocumentStartJavaScript(webView, ApkUpdates.readText(input, 8192),
                    Collections.singleton("https://www.youtube-nocookie.com"));
            } catch (IOException error) {
                Log.w("MixStream", "Could not load the YouTube background playback script", error);
            }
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
