#!/usr/bin/env bash
set -euo pipefail
mkdir -p android-test-log
trap 'adb logcat -d -t 450 > android-test-log/logcat.txt || true' EXIT

if [[ -d android-release ]]; then
  apk="$(find android-release -name '*.apk' -print -quit)"
  package=io.github.snipergames.mixstream
else
  apk=apps/android/app/build/outputs/apk/debug/app-debug.apk
  package=io.github.snipergames.mixstream.debug
fi
adb install "$apk"
adb shell am start -W -n "$package/io.github.snipergames.mixstream.MainActivity"
for attempt in {1..20}; do
  adb shell uiautomator dump /sdcard/mixstream-ui.xml >/dev/null || true
  adb pull /sdcard/mixstream-ui.xml android-test-log/ui.xml >/dev/null || true
  if grep -Fq 'Stwórz playlistę' android-test-log/ui.xml; then
    echo "MixStream Android rendered its home view"
    adb shell input keyevent KEYCODE_BACK
    exit 0
  fi
  sleep 2
done
echo "MixStream Android home view did not appear" >&2
exit 1
