#!/usr/bin/env bash
# Runs the WebView test harness on an Android emulator (called by CI). Env: APK, MODEL_DIR, AUDIO_DIR, OUT
# The model is copied into the test app's private storage (run-as); it is never inside the APK.
set -euo pipefail
PKG=com.mfayed.mhrwv.test
TMPD=/data/local/tmp/mhr
: "${APK:?}" "${MODEL_DIR:?}" "${AUDIO_DIR:?}" "${OUT:?}"
mkdir -p "$OUT"

# bounded boot wait (20 minutes); on timeout, print diagnostics as notices and fail
BOOTED=0
for i in $(seq 1 120); do
  if [ "$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; then BOOTED=1; break; fi
  sleep 10
done
if [ "$BOOTED" -ne 1 ]; then
  echo "::error title=emulator boot::sys.boot_completed not 1 after 20 minutes"
  echo "adb devices: $(adb devices 2>&1 | tr '\n' ' ')"
  echo "kvm: $(ls -l /dev/kvm 2>&1 | tr '\n' ' ')"
  exit 1
fi
echo "device booted: $(adb shell getprop ro.product.cpu.abi | tr -d '\r') Android $(adb shell getprop ro.build.version.release | tr -d '\r') API $(adb shell getprop ro.build.version.sdk | tr -d '\r')"
adb shell 'cat /proc/meminfo | head -2' | tr -d '\r'

adb install -r "$APK" | tee "$OUT/install.txt"
adb shell am start -n "$PKG/.MainActivity" >/dev/null
sleep 5
adb shell am force-stop "$PKG"

# stage the model and audio outside the app, then copy them into the app's private dir with run-as
adb shell "rm -rf $TMPD && mkdir -p $TMPD" | tr -d '\r' || true
adb push "$MODEL_DIR/model.int8.onnx" "$TMPD/model.int8.onnx" | tee -a "$OUT/push.txt"
adb push "$MODEL_DIR/vocab.json" "$TMPD/vocab.json" | tee -a "$OUT/push.txt"
for n in 112 103 001; do adb push "$AUDIO_DIR/$n.f32" "$TMPD/$n.f32" | tee -a "$OUT/push.txt"; done
adb shell "run-as $PKG mkdir -p files/data/model files/data/audio"
adb shell "run-as $PKG cp $TMPD/model.int8.onnx files/data/model/"
adb shell "run-as $PKG cp $TMPD/vocab.json files/data/model/"
for n in 112 103 001; do adb shell "run-as $PKG cp $TMPD/$n.f32 files/data/audio/"; done
adb shell "run-as $PKG ls -l files/data/model files/data/audio" | tr -d '\r' | tee "$OUT/staged.txt"
adb shell "rm -rf $TMPD" | tr -d '\r' || true

adb logcat -c
adb logcat -G 16M || true
adb shell am start -n "$PKG/.MainActivity" >/dev/null

# wait up to 60 minutes for the page to finish (MHR_DONE)
DONE=0
for i in $(seq 1 360); do
  if adb logcat -d -s MHR | grep -q "MHR_DONE"; then DONE=1; break; fi
  sleep 10
done
adb logcat -d -s MHR > "$OUT/mhr-logcat.txt" || true
echo "lines in log: $(wc -l < "$OUT/mhr-logcat.txt")"
echo "MHR_DONE seen: $DONE"
if [ "$DONE" -ne 1 ]; then echo "::error title=WebView run::did not finish within 60 minutes"; exit 1; fi
