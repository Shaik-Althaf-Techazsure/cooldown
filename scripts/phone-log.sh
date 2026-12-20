#!/bin/sh
# Saves Android's own log from a phone over USB while you test the Guard, then the phone's memory, battery,
# heat and exit-reason dumps for Cooldown. Stop it with Ctrl+C. Needs adb and USB debugging on the phone.
#
#   sh scripts/phone-log.sh [output folder]
#
# The Android log includes other apps' system lines: keep the folder on your own computer.
set -eu
ADB=${ADB:-adb}
PKG=${PKG:-app.cooldown.coach}
OUT=${1:-fieldlogs/usb-$(date +%Y%m%d-%H%M)}

if ! "$ADB" get-state >/dev/null 2>&1; then
    echo "No phone found. Plug it in, turn on USB debugging and allow this computer." >&2
    exit 1
fi
mkdir -p "$OUT"

snapshot() {
    tag=$1
    "$ADB" shell dumpsys meminfo "$PKG" > "$OUT/meminfo-$tag.txt" 2>&1 || true
    "$ADB" shell dumpsys battery > "$OUT/battery-$tag.txt" 2>&1 || true
    "$ADB" shell dumpsys thermalservice > "$OUT/thermal-$tag.txt" 2>&1 || true
}

{
    echo "model: $("$ADB" shell getprop ro.product.model | tr -d '\r')"
    echo "maker: $("$ADB" shell getprop ro.product.manufacturer | tr -d '\r')"
    echo "android: $("$ADB" shell getprop ro.build.version.release | tr -d '\r')"
    echo "build: $("$ADB" shell getprop ro.build.display.id | tr -d '\r')"
    echo "cooldown: $("$ADB" shell dumpsys package "$PKG" | grep -m1 versionName | tr -d '\r ')"
    echo "started: $(date)"
} > "$OUT/phone.txt"
snapshot start

finish() {
    trap - INT TERM
    echo
    echo "Saving the phone's state..."
    snapshot end
    "$ADB" shell dumpsys activity exit-info "$PKG" > "$OUT/exit-info.txt" 2>&1 || true
    "$ADB" shell dumpsys batterystats --charged "$PKG" > "$OUT/batterystats.txt" 2>&1 || true
    "$ADB" shell dumpsys deviceidle whitelist > "$OUT/battery-whitelist.txt" 2>&1 || true
    echo "ended: $(date)" >> "$OUT/phone.txt"
    echo "Saved in $OUT"
    exit 0
}
trap finish INT TERM

echo "Recording the Android log in $OUT/logcat.txt. Test on the phone, then press Ctrl+C here."
# From now on (-T 1), with thread ids and times. Info and above keeps the file small but has every kill and crash.
"$ADB" logcat -v threadtime -T 1 '*:I' > "$OUT/logcat.txt" || true
finish
