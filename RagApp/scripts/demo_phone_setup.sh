#!/usr/bin/env bash
# Set up a real Android phone for the voice-to-voice demo over USB.
# Usage: scripts/demo_phone_setup.sh [path/to/your.md]
# Needs: USB debugging on, the phone authorized ("adb devices" shows "device"), and the release APKs built.
set -euo pipefail
export PATH="$PATH:$HOME/Android/Sdk/platform-tools"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
MODELS="$HERE/../models_dl"
APKS="$HERE/android/app/build/outputs/apk/release"
PKG=com.ragapp

# The first device that is not an emulator.
SERIAL="${ANDROID_SERIAL:-$(adb devices | awk 'NR>1 && $2=="device" && $1 !~ /^emulator-/ {print $1; exit}')}"
[ -n "$SERIAL" ] || { echo "No phone found. Plug it in, enable USB debugging and accept the prompt on the phone."; exit 1; }
A() { adb -s "$SERIAL" "$@"; }

ABI=$(A shell getprop ro.product.cpu.abi | tr -d '\r')
RAM_MB=$(( $(A shell grep MemTotal /proc/meminfo | awk '{print $2}') / 1024 ))
FREE_MB=$(A shell df -m /sdcard | awk 'NR==2 {print $4}')
echo "Phone: $(A shell getprop ro.product.model | tr -d '\r'), Android $(A shell getprop ro.build.version.release | tr -d '\r'), $ABI, ${RAM_MB} MB RAM, ${FREE_MB} MB free"
[ "$ABI" = "arm64-v8a" ] || { echo "This build supports arm64-v8a phones only."; exit 1; }

echo "Installing the app..."
A install -r "$APKS/app-arm64-v8a-release.apk"
A shell pm grant $PKG android.permission.RECORD_AUDIO || true

# Search + voice input models, and the chat model(s). 0.8B is the fast fallback if 2B is too slow on this phone.
FILES=(minilm-l6-v2-f16.gguf ggml-base.en-q5_1.bin Qwen3.5-0.8B-Q4_K_M.gguf Qwen3.5-2B-Q4_K_M.gguf)
DEST=/sdcard/Android/data/$PKG/files/models
A shell mkdir -p "$DEST"
for f in "${FILES[@]}"; do
  echo "Copying $f ..."
  A push "$MODELS/$f" "$DEST/$f" # one file per push: multi-file pushes failed earlier
done

if [ "${1:-}" != "" ]; then
  echo "Copying $(basename "$1") to the phone's Download folder (import it on the Library tab)..."
  A push "$1" "/sdcard/Download/$(basename "$1")"
fi

echo "Opening the app; it moves the copied models into place on start (a minute for ~2 GB)."
A shell am start -n $PKG/.MainActivity >/dev/null
echo "Done. Next on the phone: Models tab -> Use Qwen3.5-2B (chat), MiniLM (search), Whisper (voice); Library -> import your .md; Chat -> Talk."
