#!/usr/bin/env bash
# Builds the WebView TEST harness APK (not the Mahrab app). Usage: build.sh <ort-dist-dir> <out-dir>
# Needs ANDROID_HOME with platforms/ and build-tools/, plus a JDK (javac, keytool). No Gradle.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ORT="$1"; OUT="$2"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$SDK" ] || { echo "ANDROID_HOME not set"; exit 1; }
PLAT="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
AJ="$PLAT/android.jar"
echo "platform: $PLAT"
echo "build-tools: $BT"
W="$OUT/work"
rm -rf "$W"
mkdir -p "$W/assets/ort" "$W/assets/js" "$W/assets/quran" "$W/classes" "$W/dex" "$OUT"
cp "$HERE/assets/index.html" "$W/assets/"
cp "$ORT/ort.wasm.min.js" "$ORT/ort-wasm-simd-threaded.wasm" "$ORT/ort-wasm-simd-threaded.mjs" "$W/assets/ort/"
cp "$ROOT/www/js/ctc-align.js" "$ROOT/www/js/ctc-runner.js" "$W/assets/js/"
cp "$ROOT/www/quran/quran-uthmani.json" "$W/assets/quran/"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$AJ" --manifest "$HERE/AndroidManifest.xml" -A "$W/assets" \
  --min-sdk-version 24 --target-sdk-version 34 --version-code 1 --version-name 1.0
javac --release 8 -nowarn -classpath "$AJ" -d "$W/classes" "$HERE/java/MainActivity.java"
test -f "$W/classes/com/mfayed/mhrwv/test/MainActivity.class"
"$BT/d8" --release --lib "$AJ" --min-api 24 --output "$W/dex" $(find "$W/classes" -name '*.class')
test -f "$W/dex/classes.dex"
( cd "$W/dex" && zip -q -j "$OUT/base.apk" classes.dex )
KS="$W/debug.keystore"
keytool -genkeypair -keystore "$KS" -storepass android -keypass android -alias test -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=mhr-webview-test" >/dev/null 2>&1
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android --ks-key-alias test --out "$OUT/mhr-webview-test.apk" "$OUT/base.apk"
"$BT/apksigner" verify "$OUT/mhr-webview-test.apk"
echo "APK built: $OUT/mhr-webview-test.apk ($(stat -c %s "$OUT/mhr-webview-test.apk") bytes)"
