"""Runs the app's face model on labelled still photos and saves the eye scores it gives.

The app (android/.../guard/FaceReader.java) runs MediaPipe FaceLandmarker with blendshapes on and calls a frame a
blink when (eyeBlinkLeft + eyeBlinkRight) / 2 is high enough. This script runs the same model file on photos whose
eyes are known to be open or closed, so analyze.py can check how often that rule is right.

    python -I ml/eyes/validate.py cew   <folder with ClosedFace/ and OpenFace/>
    python -I ml/eyes/validate.py cewhi <folder with CEW's original-size closed-eye faces>
    python -I ml/eyes/validate.py hf    <folder with the Hugging Face closed-open-eyes .parquet shards>

Writes ml/eyes/scores_<dataset>.csv: one row per photo with the label and the scores, never the photo itself.
Needs mediapipe and pyarrow (see REPORT.md). Run with python -I: the photos are downloaded, untrusted data.
"""
import csv
import glob
import math
import os
import sys

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, '..', '..', 'vendor', 'face_landmarker.task')

# Six landmarks per eye for the eye aspect ratio: outer corner, two upper lid points, inner corner, two lower lid
# points (Soukupova and Cech 2016). EAR = lid gaps / (2 x eye width): about 0.3 open, near 0 closed.
EAR_POINTS = {'l': (33, 160, 158, 133, 153, 144), 'r': (362, 385, 387, 263, 373, 380)}
BLENDSHAPES = ('eyeBlinkLeft', 'eyeBlinkRight', 'eyeSquintLeft', 'eyeSquintRight')
FIELDS = ['dataset', 'image_id', 'label', 'closed', 'face', 'padded', 'width', 'height',
          'blink_l', 'blink_r', 'squint_l', 'squint_r', 'ear_l', 'ear_r']


def make_landmarker():
    # Same model and settings as the app, except IMAGE mode: each photo is on its own, with no video tracking.
    opts = vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=MODEL),
        running_mode=vision.RunningMode.IMAGE,
        num_faces=1,
        min_face_detection_confidence=0.5,
        min_face_presence_confidence=0.5,
        output_face_blendshapes=True)
    return vision.FaceLandmarker.create_from_options(opts)


def ear(points, idx, w, h):
    p = [np.array([points[i].x * w, points[i].y * h]) for i in idx]
    gap = np.linalg.norm(p[1] - p[5]) + np.linalg.norm(p[2] - p[4])
    width = np.linalg.norm(p[0] - p[3])
    return gap / (2 * width) if width > 0 else math.nan


def score(landmarker, bgr):
    """Returns (face found, padded, scores). If no face is found, tries again with a grey border around the photo:
    CEW faces are cropped tight to 100 x 100, and the face finder misses faces that fill the whole frame."""
    for padded in (0, 1):
        img = bgr
        if padded:
            b = bgr.shape[0] // 2
            img = cv2.copyMakeBorder(bgr, b, b, b, b, cv2.BORDER_CONSTANT, value=(128, 128, 128))
        rgb = np.ascontiguousarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
        res = landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
        if not res.face_landmarks:
            continue
        h, w = rgb.shape[:2]
        shapes = {c.category_name: c.score for c in res.face_blendshapes[0]}
        lm = res.face_landmarks[0]
        return 1, padded, {
            'blink_l': shapes['eyeBlinkLeft'], 'blink_r': shapes['eyeBlinkRight'],
            'squint_l': shapes['eyeSquintLeft'], 'squint_r': shapes['eyeSquintRight'],
            'ear_l': ear(lm, EAR_POINTS['l'], w, h), 'ear_r': ear(lm, EAR_POINTS['r'], w, h)}
    return 0, 0, {}


def cew_photos(folder):
    # CEW 100 x 100 faces: ClosedFace/ (eyes closed, from the web) and OpenFace/ (eyes open, from LFW).
    for sub, label in (('ClosedFace', 'closed'), ('OpenFace', 'open')):
        for path in sorted(glob.glob(os.path.join(folder, '**', sub, '*.jpg'), recursive=True)):
            yield os.path.basename(path), label, cv2.imread(path)


def cewhi_photos(folder):
    # CEW faces at their original size: only the closed-eye half is published this way.
    for path in sorted(glob.glob(os.path.join(folder, '**', '*.jpg'), recursive=True)):
        yield os.path.basename(path), 'closed', cv2.imread(path)


def hf_photos(folder):
    import pyarrow.parquet as pq
    for path in sorted(glob.glob(os.path.join(folder, '**', '*.parquet'), recursive=True)):
        table = pq.read_table(path, columns=['Image_id', 'Label', 'Image_data']).to_pylist()
        for row in table:
            data = row['Image_data']['file']
            label = 'closed' if row['Label'] == 'closed_eyes' else 'open'
            yield str(row['Image_id']), label, cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ('cew', 'cewhi', 'hf'):
        sys.exit(__doc__)
    name, folder = sys.argv[1], sys.argv[2]
    photos = {'cew': cew_photos, 'cewhi': cewhi_photos, 'hf': hf_photos}[name](folder)
    landmarker = make_landmarker()
    out = os.path.join(HERE, f'scores_{name}.csv')
    n = found = 0
    with open(out, 'w', newline='') as f:
        writer = csv.DictWriter(f, FIELDS)
        writer.writeheader()
        for image_id, label, bgr in photos:
            row = {'dataset': name, 'image_id': image_id, 'label': label, 'closed': int(label == 'closed'),
                   'face': 0, 'padded': 0, 'width': 0, 'height': 0}
            if bgr is not None:
                row['height'], row['width'] = bgr.shape[:2]
                row['face'], row['padded'], scores = score(landmarker, bgr)
                row.update({k: round(v, 5) for k, v in scores.items()})
            writer.writerow(row)
            n += 1
            found += row['face']
            if n % 500 == 0:
                print(f'{n} photos, {found} faces', file=sys.stderr)
    print(f'{name}: {n} photos, face found in {found}; wrote {out}')


if __name__ == '__main__':
    main()
