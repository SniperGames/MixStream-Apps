package io.github.snipergames.mixstream;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.function.IntConsumer;
import org.json.JSONArray;
import org.json.JSONObject;

final class ApkUpdates {
    private static final String REPOSITORY = "SniperGames/MixStream-Apps";
    private static final String API = "https://api.github.com/repos/" + REPOSITORY + "/releases";
    private static final String DOWNLOAD = "https://github.com/" + REPOSITORY + "/releases/download/";
    private static final long MAX_APK = 180_000_000;
    private static final Set<String> DOWNLOAD_HOSTS = new HashSet<>(Arrays.asList(
        "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"));
    private final Context context;
    private final IntConsumer progress;
    private String checkedTag;
    private JSONObject checkedRelease;

    ApkUpdates(Context context, IntConsumer progress) {
        this.context = context.getApplicationContext();
        this.progress = progress;
    }

    private PackageInfo installed() throws Exception {
        return context.getPackageManager().getPackageInfo(context.getPackageName(), signingFlag());
    }

    private static int signingFlag() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private static Signature[] signers(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.signingInfo.getApkContentsSigners() : info.signatures;
    }

    static String readText(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (output.size() + count > limit) throw new IOException("Response too large");
            output.write(buffer, 0, count);
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    private static HttpURLConnection connect(URL url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setRequestProperty("User-Agent", "MixStream-Android");
        return connection;
    }

    private static HttpURLConnection openDownload(URL url) throws IOException {
        for (int attempt = 0; attempt < 4; attempt++) {
            if (!url.getProtocol().equals("https") || !DOWNLOAD_HOSTS.contains(url.getHost()) ||
                url.getUserInfo() != null || url.getPort() != -1) throw new IOException("Invalid download host");
            HttpURLConnection connection = connect(url);
            int status = connection.getResponseCode();
            if (status == 200) return connection;
            String location = connection.getHeaderField("Location");
            connection.disconnect();
            if (status < 300 || status >= 400 || location == null) throw new IOException("Download unavailable");
            url = new URL(url, location);
        }
        throw new IOException("Too many redirects");
    }

    private JSONArray releases(int page) throws Exception {
        HttpURLConnection connection = connect(new URL(API + "?per_page=50&page=" + page));
        try {
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            if (connection.getResponseCode() != 200) throw new IOException("Release feed unavailable");
            try (InputStream input = connection.getInputStream()) {
                return new JSONArray(readText(input, 3_000_000));
            }
        } finally {
            connection.disconnect();
        }
    }

    private static int versionCode(String version) {
        String[] parts = version.split("\\.");
        return Integer.parseInt(parts[0]) * 1_000_000 + Integer.parseInt(parts[1]) * 1_000 + Integer.parseInt(parts[2]);
    }

    synchronized JSONObject check() throws Exception {
        checkedTag = null;
        checkedRelease = null;
        long minimum = code(installed());
        JSONObject selected = null;
        for (int page = 1; page <= 4; page++) {
            JSONArray list = releases(page);
            for (int i = 0; i < list.length(); i++) {
                JSONObject release = list.getJSONObject(i);
                String tag = release.optString("tag_name");
                if (!tag.matches("android-[1-9][0-9]{0,2}\\.[0-9]{1,3}\\.[0-9]{1,3}") ||
                    release.optBoolean("draft") || release.optBoolean("prerelease")) continue;
                String version = tag.substring("android-".length());
                int code = versionCode(version);
                if (code <= minimum || asset(release, version) == null) continue;
                minimum = code;
                checkedRelease = release;
                checkedTag = tag;
                selected = new JSONObject().put("tag", tag).put("version", version)
                    .put("versionCode", code).put("notes", release.optString("body"));
            }
            if (list.length() < 50) break;
        }
        return selected;
    }

    private static JSONObject asset(JSONObject release, String version) throws Exception {
        JSONArray assets = release.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject item = assets.getJSONObject(i);
            String expected = "MixStream-Android-" + version + ".apk";
            long size = item.optLong("size");
            String tag = release.getString("tag_name");
            if (item.optString("name").equals(expected) &&
                item.optString("browser_download_url").equals(DOWNLOAD + tag + "/" + expected) &&
                item.optString("digest").matches("sha256:[a-f0-9]{64}") && size > 0 && size <= MAX_APK) return item;
        }
        return null;
    }

    boolean requestInstallPermission(Activity activity) {
        if (Build.VERSION.SDK_INT < 26 || context.getPackageManager().canRequestPackageInstalls()) return false;
        Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
        activity.runOnUiThread(() -> activity.startActivity(settings));
        return true;
    }

    synchronized Uri download(String tag) throws Exception {
        if (!tag.equals(checkedTag) || checkedRelease == null) throw new IOException("Check for updates first");
        String version = tag.substring("android-".length());
        JSONObject asset = asset(checkedRelease, version);
        if (asset == null) throw new IOException("Release asset unavailable");
        long size = asset.getLong("size");
        File folder = new File(context.getCacheDir(), "updates");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Cannot create update directory");
        File file = new File(folder, "MixStream-update.apk");
        boolean valid = false;
        HttpURLConnection connection = openDownload(new URL(asset.getString("browser_download_url")));
        try {
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(file)) {
                byte[] buffer = new byte[64 * 1024];
                long total = 0;
                int displayed = -1;
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (Thread.currentThread().isInterrupted()) throw new IOException("Download cancelled");
                    total += count;
                    if (total > size) throw new IOException("Unexpected APK length");
                    output.write(buffer, 0, count);
                    hash.update(buffer, 0, count);
                    int percent = (int) (99 * total / size);
                    if (percent != displayed) progress.accept(displayed = percent);
                }
                if (total != size) throw new IOException("Incomplete APK");
            }
            StringBuilder digest = new StringBuilder("sha256:");
            for (byte value : hash.digest()) digest.append(String.format(Locale.ROOT, "%02x", value & 0xff));
            if (!asset.getString("digest").contentEquals(digest)) throw new IOException("APK checksum mismatch");
            PackageInfo incoming = context.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), signingFlag());
            PackageInfo current = installed();
            if (incoming == null || !incoming.packageName.equals(current.packageName) ||
                code(incoming) <= code(current) || code(incoming) != versionCode(version) || !version.equals(incoming.versionName) ||
                !Arrays.equals(signers(incoming), signers(current))) throw new IOException("APK identity mismatch");
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
            valid = true;
            progress.accept(100);
            return uri;
        } finally {
            connection.disconnect();
            if (!valid) file.delete();
        }
    }

    void openInstaller(Activity activity, Uri file) {
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(file, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        activity.startActivity(intent);
    }
}
