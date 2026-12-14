package io.github.snipergames.mixstream;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

@CapacitorPlugin(name = "MixStreamAndroid")
public class MixStreamAndroid extends Plugin {
    static final String SUPABASE_HOST = "cxcxzurtdyzefbqlijua.supabase.co";
    static final String CALLBACK = "io.github.snipergames.mixstream://auth/callback";
    private static final String PUBLIC_KEY = "sb_publishable_QklEUDoAhjqepCpKMMwxTA_N6uXpm27";
    private static final String AUTH_KEY = "sb-cxcxzurtdyzefbqlijua-auth-token";
    private final ExecutorService network = Executors.newFixedThreadPool(3);
    private EncryptedStorage storage;
    private ApkUpdates updates;
    private DiscordPresence discord;

    @Override
    public void load() {
        storage = new EncryptedStorage(getContext());
        discord = new DiscordPresence(getActivity(), status -> notifyListeners("discordStatus", new JSObject().put("status", status)));
        updates = new ApkUpdates(getContext(), percent -> notifyListeners("updateProgress", new JSObject().put("percent", percent)));
    }

    private String checkedKey(PluginCall call) {
        String key = call.getString("key", "");
        if (key.equals("mixstream-android-login") || key.matches(AUTH_KEY +
            "(?:-user|-code-verifier|-flows-code-verifier|-flow-[A-Za-z0-9_-]+-code-verifier)?")) return key;
        throw new IllegalArgumentException("Invalid storage key");
    }

    @PluginMethod
    public void storageGet(PluginCall call) {
        try {
            String value = storage.get(checkedKey(call));
            JSObject result = new JSObject();
            result.put("value", value == null ? JSONObject.NULL : value);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Secure storage could not be read");
        }
    }

    @PluginMethod
    public void storageSet(PluginCall call) {
        try {
            storage.set(checkedKey(call), call.getString("value", ""));
            call.resolve();
        } catch (Exception e) {
            call.reject("Secure storage write failed");
        }
    }

    @PluginMethod
    public void storageRemove(PluginCall call) {
        try {
            storage.remove(checkedKey(call));
            call.resolve();
        } catch (Exception e) {
            call.reject("Secure storage removal failed");
        }
    }

    @PluginMethod
    public void openLogin(PluginCall call) {
        try {
            Uri url = Uri.parse(call.getString("url", ""));
            if (!"https".equals(url.getScheme()) || !SUPABASE_HOST.equals(url.getEncodedAuthority()) ||
                !"/auth/v1/authorize".equals(url.getPath()) || !CALLBACK.equals(url.getQueryParameter("redirect_to")) ||
                !"google".equals(url.getQueryParameter("provider")) ||
                !"s256".equalsIgnoreCase(url.getQueryParameter("code_challenge_method"))) {
                call.reject("Unexpected OAuth URL");
                return;
            }
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Unable to open the system browser");
        }
    }

    @PluginMethod
    public void edge(PluginCall call) {
        String endpoint = call.getString("name", "");
        JSObject body = call.getObject("body", new JSObject());
        String token = call.getString("token");
        if ((!endpoint.equals("music") && !endpoint.equals("delete-account")) ||
            (token == null && !(endpoint.equals("music") && "publicPlaylistVideos".equals(body.getString("action"))))) {
            call.reject("Endpoint not available");
            return;
        }
        network.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL("https://" + SUPABASE_HOST + "/functions/v1/" + endpoint).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("apikey", PUBLIC_KEY);
                if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
                connection.setDoOutput(true);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                boolean ok = status >= 200 && status < 300;
                try (InputStream input = ok ? connection.getInputStream() : connection.getErrorStream()) {
                    JSONObject data = input != null ? new JSONObject(ApkUpdates.readText(input, 8_000_000)) : new JSONObject();
                    call.resolve(new JSObject().put("ok", ok).put("data", data));
                }
            } catch (Exception e) {
                call.reject("Server request failed");
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    @PluginMethod
    public void setMedia(PluginCall call) {
        JSObject media = call.getObject("media");
        getActivity().runOnUiThread(() -> {
            PlaybackService.update(this, media);
            refreshPlaybackVisibility();
            call.resolve();
        });
    }

    void refreshPlaybackVisibility() {
        if (getBridge().getWebView() instanceof PlaybackWebView view) view.refreshPlaybackVisibility();
    }

    void mediaAction(String action, long positionMillis, String entryId, boolean early) {
        JSObject event = new JSObject().put("action", action);
        if (positionMillis >= 0) event.put("position", positionMillis / 1000.0);
        if (entryId != null) event.put("entryId", entryId);
        if (early) event.put("early", true);
        notifyListeners("media", event);
    }

    @PluginMethod
    public void getDiscordStatus(PluginCall call) {
        getActivity().runOnUiThread(() -> call.resolve(new JSObject().put("status", discord.status())));
    }

    @PluginMethod
    public void setDiscordActivity(PluginCall call) {
        JSObject activity = call.getObject("activity");
        getActivity().runOnUiThread(() -> {
            discord.update(activity);
            call.resolve();
        });
    }

    @PluginMethod
    public void reconnectDiscord(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            discord.reconnect();
            call.resolve();
        });
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        network.execute(() -> {
            try {
                JSONObject update = updates.check();
                JSObject result = new JSObject();
                if (update != null) result.put("update", update);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Unable to check Android releases");
            }
        });
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        network.execute(() -> {
            try {
                if (updates.requestInstallPermission(getActivity())) {
                    call.resolve(new JSObject().put("permissionRequired", true));
                    return;
                }
                Uri file = updates.download(call.getString("tag", ""));
                getActivity().runOnUiThread(() -> {
                    try {
                        updates.openInstaller(getActivity(), file);
                        call.resolve();
                    } catch (RuntimeException e) {
                        call.reject("Unable to open Android installer");
                    }
                });
            } catch (Exception e) {
                call.reject("Download failed or update verification failed");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        discord.close();
        PlaybackService.detach(this);
        network.shutdownNow();
    }
}
