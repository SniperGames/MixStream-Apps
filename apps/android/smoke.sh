#!/usr/bin/env bash
set -euo pipefail
mkdir -p android-test-log
trap 'adb logcat -d -t 450 > android-test-log/logcat.txt || true' EXIT

if [[ -d android-release ]]; then
  apk="$(find android-release -name '*.apk' -print -quit)"
  package=io.github.snipergames.mixstream
  baseline=1.0.1
  baseline_apk="MixStream-Android-$baseline.apk"
  release="https://github.com/SniperGames/MixStream-Apps/releases/download/android-$baseline"
  curl -fsSL --retry 3 "$release/$baseline_apk" -o "android-test-log/$baseline_apk"
  curl -fsSL --retry 3 "$release/SHA256SUMS.txt" -o android-test-log/SHA256SUMS.txt
  (cd android-test-log && sha256sum --check SHA256SUMS.txt)
  adb install "android-test-log/$baseline_apk"
else
  apk=apps/android/app/build/outputs/apk/debug/app-debug.apk
  package=io.github.snipergames.mixstream.debug
fi
adb install -r "$apk"
unzip -p "$apk" assets/public/index.html | grep -F 'viewport-fit=auto'
screen_height="$(adb shell wm size | tail -n 1 | tr -d '\r' | sed -E 's/.*x([0-9]+)$/\1/')"
[[ "$screen_height" =~ ^[0-9]+$ ]]
adb shell am start -W -n "$package/io.github.snipergames.mixstream.MainActivity"
for attempt in {1..20}; do
  adb shell uiautomator dump /sdcard/mixstream-ui.xml >/dev/null || true
  adb pull /sdcard/mixstream-ui.xml android-test-log/ui.xml >/dev/null || true
  if grep -Fq 'Stwórz playlistę' android-test-log/ui.xml; then
    python3 - "$screen_height" <<'PYTHON'
import re
import sys
import xml.etree.ElementTree as ET

root = ET.parse("android-test-log/ui.xml").getroot()
webviews = root.findall(".//node[@class='android.webkit.WebView']")
assert webviews, "MixStream WebView was not found"
bounds = [tuple(map(int, re.findall(r"\d+", node.attrib["bounds"]))) for node in webviews]
top = min(rect[1] for rect in bounds)
bottom = max(rect[3] for rect in bounds)
assert top > 0 and bottom < int(sys.argv[1]), f"WebView overlaps a system bar: {bounds}"
print(f"MixStream Android rendered inside the system bars (y={top}–{bottom})")
PYTHON
    adb shell input keyevent KEYCODE_BACK
    exit 0
  fi
  sleep 2
done
echo "MixStream Android home view did not appear" >&2
exit 1
