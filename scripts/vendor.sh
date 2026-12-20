#!/bin/sh
# Copies the third-party files Cooldown loads from CDNs into vendor/, so the Android app
# carries them inside the APK and works with no internet from the first launch.
#
#   sh scripts/vendor.sh
#       downloads everything (about 41 MB)
#   MEDIAPIPE_DIR=path/to/node_modules/@mediapipe/tasks-vision sh scripts/vendor.sh
#       copies MediaPipe from a local npm install (same version) instead of downloading it
#
# Files already in vendor/ are kept, so running it again downloads nothing new.
set -eu
cd "$(dirname "$0")/.."

V=vendor
MP_VER=0.10.17 # keep in step with CDN.tasksVision in js/config.js
BS_VER=5.3.3
BI_VER=1.11.3
JSD=https://cdn.jsdelivr.net/npm
UA="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"

mkdir -p "$V/tasks-vision/wasm" "$V/bootstrap" "$V/bootstrap-icons/fonts" "$V/fonts"
get() { [ -s "$2" ] || { echo "  get $1"; curl -fsSL --retry 3 -A "$UA" -o "$2.part" "$1" && mv "$2.part" "$2"; }; }

echo "MediaPipe Tasks Vision $MP_VER"
for f in vision_bundle.mjs wasm/vision_wasm_internal.js wasm/vision_wasm_internal.wasm wasm/vision_wasm_nosimd_internal.js wasm/vision_wasm_nosimd_internal.wasm; do
  if [ -n "${MEDIAPIPE_DIR:-}" ]; then
    grep -q "\"version\": \"$MP_VER\"" "$MEDIAPIPE_DIR/package.json" || { echo "MEDIAPIPE_DIR is not version $MP_VER" >&2; exit 1; }
    cp "$MEDIAPIPE_DIR/$f" "$V/tasks-vision/$f"
  else
    get "$JSD/@mediapipe/tasks-vision@$MP_VER/$f" "$V/tasks-vision/$f"
  fi
done

echo "Face Landmarker model"
get https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task "$V/face_landmarker.task"

echo "Hand Landmarker model"
get https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task "$V/hand_landmarker.task"

echo "Pose Landmarker model"
get https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task "$V/pose_landmarker_full.task"

echo "Bootstrap $BS_VER and Bootstrap Icons $BI_VER"
get "$JSD/bootstrap@$BS_VER/dist/css/bootstrap.min.css" "$V/bootstrap/bootstrap.min.css"
get "$JSD/bootstrap@$BS_VER/dist/js/bootstrap.bundle.min.js" "$V/bootstrap/bootstrap.bundle.min.js"
get "$JSD/bootstrap-icons@$BI_VER/font/bootstrap-icons.min.css" "$V/bootstrap-icons/bootstrap-icons.min.css"
get "$JSD/bootstrap-icons@$BI_VER/font/fonts/bootstrap-icons.woff2" "$V/bootstrap-icons/fonts/bootstrap-icons.woff2"

echo "Oswald and Rubik (latin subsets)"
[ -s "$V/fonts/fonts.css" ] || UA="$UA" python3 - "$V/fonts" <<'EOF'
import os, re, sys, urllib.request
out = sys.argv[1]
ua = {'User-Agent': os.environ['UA']}
url = 'https://fonts.googleapis.com/css2?family=Oswald:wght@500;600&family=Rubik:wght@400;500;600;700&display=swap'
css = urllib.request.urlopen(urllib.request.Request(url, headers=ua)).read().decode()
# Google Fonts labels each @font-face block with its subset in a comment: keep latin and latin-ext only.
blocks = re.findall(r'/\* ([\w-]+) \*/\s*(@font-face \{.*?\})', css, re.S)
keep, saved = [], {}
for subset, block in blocks:
    if subset not in ('latin', 'latin-ext'):
        continue
    family = re.search(r"font-family: '([^']+)'", block).group(1).lower()
    src = re.search(r'url\((https://[^)]+\.woff2)\)', block).group(1)
    if src not in saved:
        name = f'{family}-{subset}-{len(saved)}.woff2'
        print('  get', src)
        with urllib.request.urlopen(urllib.request.Request(src, headers=ua)) as r, open(os.path.join(out, name), 'wb') as f:
            f.write(r.read())
        saved[src] = name
    keep.append(f'/* {subset} */\n' + block.replace(src, saved[src]))
if not keep:
    sys.exit('No latin font blocks found in the Google Fonts CSS')
open(os.path.join(out, 'fonts.css'), 'w').write('\n'.join(keep) + '\n')
print(f'  {len(keep)} font faces, {len(saved)} files')
EOF

du -sh "$V"
