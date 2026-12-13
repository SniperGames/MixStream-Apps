#!/usr/bin/env bash
set -euo pipefail

output="$1"
bundle="$output.enc"
url="${MIXSTREAM_ANDROID_DISCORD_SDK_URL:-}"
if [[ -z "$url" ]]; then url="$(jq -er '.url' <<< "$MIXSTREAM_ANDROID_DISCORD_SDK")"; fi
key="$(jq -er '.key' <<< "$MIXSTREAM_ANDROID_DISCORD_SDK")"
digest="$(jq -er '.sha256' <<< "$MIXSTREAM_ANDROID_DISCORD_SDK")"
[[ "$url" == https://* && "$key" =~ ^[a-f0-9]{64}$ && "$digest" =~ ^[a-f0-9]{64}$ ]]
echo "::add-mask::$url"
echo "::add-mask::$key"
curl --fail --silent --show-error --location --proto '=https' --max-time 100 --retry 2 "$url" -o "$bundle" || {
  echo 'Refresh the temporary Discord SDK download URL in MIXSTREAM_ANDROID_DISCORD_SDK_URL.' >&2
  exit 1
}
printf '%s  %s\n' "$digest" "$bundle" | sha256sum --check --status
iv="$(head -c16 "$bundle" | od -An -v -tx1 | tr -d ' \n')"
tail -c +17 "$bundle" | openssl enc -d -aes-256-ctr -K "$key" -iv "$iv" > "$output"
printf '%s  %s\n' '4b9214674087efeaab5a5a87a58fc92d431a1fed1bdbc2042c5bdba33f9672b2' "$output" | sha256sum --check --status
