#!/usr/bin/env python3
"""Points a copy of the site at the bundled files in vendor/ instead of the CDNs.

The Dockerfile runs this, so the container serves everything itself and works on a computer with no internet.
(The Android build does the same rewrite in android/app/build.gradle.)

    sh scripts/vendor.sh                 # fills vendor/
    python3 scripts/localize.py SITE     # SITE holds index.html and vendor/
"""
import re
import sys
from pathlib import Path

LOCAL = {
    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css': 'vendor/bootstrap/bootstrap.min.css',
    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js': 'vendor/bootstrap/bootstrap.bundle.min.js',
    'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css': 'vendor/bootstrap-icons/bootstrap-icons.min.css',
    'https://fonts.googleapis.com/css2?family=Oswald:wght@500;600&family=Rubik:wght@400;500;600;700&display=swap': 'vendor/fonts/fonts.css',
}
# js/config.js loads MediaPipe and the face model from this folder when it is set.
VENDOR_SCRIPT = "<script>window.COOLDOWN_VENDOR = new URL('vendor', location.href).href;</script>\n"


def main(site: Path) -> None:
    page = site / 'index.html'
    html = page.read_text(encoding='utf-8')
    html = re.sub(r'^<link rel="preconnect"[^\n]*\n', '', html, flags=re.M)
    for remote, local in LOCAL.items():
        if remote not in html:
            sys.exit(f'{remote} is not in index.html: update LOCAL in scripts/localize.py')
        if not (site / local).is_file():
            sys.exit(f'{local} is missing: run scripts/vendor.sh first')
        html = html.replace(remote, local)
    for needed in ('vendor/face_landmarker.task', 'vendor/hand_landmarker.task', 'vendor/pose_landmarker_full.task', 'vendor/tasks-vision/vision_bundle.mjs'):
        if not (site / needed).is_file():
            sys.exit(f'{needed} is missing: run scripts/vendor.sh first')

    charset = re.search(r'<meta charset[^>]*>\n', html)
    if not charset:
        sys.exit('index.html has no <meta charset> line to put the vendor script after')
    html = html[: charset.end()] + VENDOR_SCRIPT + html[charset.end():]

    remote = re.findall(r'(?:src|href)="(https?:[^"]+)"', html)
    if remote:
        sys.exit(f'index.html still loads from the internet: {remote}')
    page.write_text(html, encoding='utf-8')
    print(f'{page}: every library, font and the camera models now load from vendor/')


if __name__ == '__main__':
    main(Path(sys.argv[1] if len(sys.argv) > 1 else '.'))
