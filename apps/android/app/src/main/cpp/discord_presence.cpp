#include <jni.h>
#include <memory>
#include <string>

#define DISCORDPP_IMPLEMENTATION
#include "discordpp.h"

namespace {
constexpr uint64_t applicationId = 1581654285823774760ULL;
constexpr const char* site = "https://snipergames.github.io/MixStream/";
constexpr const char* logo = "https://snipergames.github.io/MixStream/icon-192.png";

// Android calls every JNI method, including RunCallbacks, on the main thread.
std::unique_ptr<discordpp::Client> client;
int generation = 0;
int result = -1;

std::string readUtf8(JNIEnv* env, jbyteArray bytes) {
    std::string value(env->GetArrayLength(bytes), '\0');
    if (!value.empty()) {
        env->GetByteArrayRegion(bytes, 0, static_cast<jsize>(value.size()), reinterpret_cast<jbyte*>(value.data()));
    }
    return value;
}

void addButton(discordpp::Activity& activity, std::string label, std::string url) {
    discordpp::ActivityButton button;
    button.SetLabel(std::move(label));
    button.SetUrl(std::move(url));
    activity.AddButton(std::move(button));
}
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_snipergames_mixstream_DiscordPresence_nativePublish(
    JNIEnv* env, jclass, jbyteArray title, jbyteArray state, jbyteArray artwork, jbyteArray playlistId,
    jbyteArray playlistName, jbyteArray siteLabel, jbyteArray playlistLabel, jlong start, jlong end
) {
    if (!client) {
        client = std::make_unique<discordpp::Client>();
        client->SetApplicationId(applicationId);
    }
    discordpp::Activity activity;
    activity.SetName("MixStream");
    activity.SetType(discordpp::ActivityTypes::Listening);
    activity.SetDetails(readUtf8(env, title));
    const auto description = readUtf8(env, state);
    if (!description.empty()) activity.SetState(description);

    discordpp::ActivityAssets assets;
    const auto cover = readUtf8(env, artwork);
    assets.SetLargeImage(cover.empty() ? logo : cover);
    if (!cover.empty()) {
        assets.SetSmallImage(logo);
        assets.SetSmallText("MixStream");
    }
    const auto tooltip = readUtf8(env, playlistName);
    assets.SetLargeText(tooltip.empty() ? "MixStream" : tooltip);
    activity.SetAssets(assets);

    if (start > 0) {
        discordpp::ActivityTimestamps timestamps;
        timestamps.SetStart(static_cast<uint64_t>(start));
        if (end > start) timestamps.SetEnd(static_cast<uint64_t>(end));
        activity.SetTimestamps(timestamps);
    }

    addButton(activity, readUtf8(env, siteLabel), site);
    const auto id = readUtf8(env, playlistId);
    if (!id.empty()) addButton(activity, readUtf8(env, playlistLabel), std::string(site) + "?view=public&playlist=" + id);

    const int request = ++generation;
    result = -1;
    client->UpdateRichPresence(std::move(activity), [request](const discordpp::ClientResult& reply) {
        if (request == generation) result = reply.Successful() ? 1 : 0;
    });
}

extern "C" JNIEXPORT jint JNICALL
Java_io_github_snipergames_mixstream_DiscordPresence_nativePoll(JNIEnv*, jclass) {
    discordpp::RunCallbacks();
    return result;
}

extern "C" JNIEXPORT void JNICALL
Java_io_github_snipergames_mixstream_DiscordPresence_nativeClear(JNIEnv*, jclass) {
    ++generation;
    result = -1;
    if (client) {
        client->ClearRichPresence();
        discordpp::RunCallbacks();
    }
}
