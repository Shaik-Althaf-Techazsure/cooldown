# Eye-state check: does the Guard's "eyes closed" rule agree with labelled photos?

Model-card style report, 2026-12-19. Every number below comes from `analyze.py` (all of them are in `results.json`).

## What was tested

The Guard reads each camera frame with MediaPipe FaceLandmarker (`vendor/face_landmarker.task`, blendshapes on) and
takes **blink score = (eyeBlinkLeft + eyeBlinkRight) / 2** (`FaceReader.java`). `SignalEngine.setThresholds()` counts
a full blink at score ≥ 0.35 and a part-way blink at score ≥ 0.22 until it has learned the user's open-eye level.
A still photo gives no chance to learn, so these defaults are what we tested: **"closed" if score ≥ 0.35**, and also
at 0.22.

## Data

| Set | What | Used | Licence |
|---|---|---|---|
| **CEW** (real) | Closed Eyes in the Wild: 1,192 faces with both eyes closed (collected from the web) and 1,231 with eyes open (from LFW). 100 × 100 face crops. | all 2,423 | Authors' terms: research use only, no commercial use, no redistribution without permission. |
| **CEW original size** (real) | The same 1,192 closed-eye faces at their original size (the open half is not published this way). | all 1,192, sensitivity only | as above |
| **hf** (AI-generated) | Hugging Face `MichalMlodawski/closed-open-eyes`, tagged "ai-generated" on its card: synthetic 512 × 512 faces. | 40 of its 1,266 parquet shards, spread evenly (list in `datasets/hf-closed-open-eyes/SHARDS.txt`): 3,960 photos, 2,200 closed and 1,760 open | ODC-BY |

CEW citation: F. Song, X. Tan, X. Liu and S. Chen, *Eyes closeness detection from still images with multi-scale
histograms of principal oriented gradients*, Pattern Recognition, 2014. Source: the authors' page,
https://parnec.nuaa.edu.cn/_upload/tpl/02/db/731/template731/pages/xtan/ClosedEyeDatabases.html . The open faces come
from LFW (G. B. Huang et al., Labeled Faces in the Wild, UMass Amherst TR 07-49, 2007).

The AI-generated photos are never pooled with the real ones in any reported number. Their scores are far cleaner
than the real ones (below), so they say little about real faces.

## Method

- `validate.py` runs FaceLandmarker in IMAGE mode (num_faces = 1, detection and presence confidence 0.5, as in the
  app) on every photo. If no face is found it tries once more with a grey border, because CEW crops are tight and the
  face finder misses faces that fill the frame (34 CEW photos needed this). It saves eyeBlink and eyeSquint for each
  eye and a 6-point eye aspect ratio (EAR) per eye from the landmarks to `scores_<set>.csv`. Scores only, no images.
- `analyze.py` reports, per set and only for photos with a face: accuracy, sensitivity (closed called closed),
  specificity (open called open), ROC AUC, the in-sample best cut-off for balanced accuracy, and 95 % bootstrap
  intervals (2,000 resamples) for accuracy and AUC.
- Held-out test: CEW split in half at random (seed 7), keeping the 50 photos that hold two faces on one side. On the
  real test half (1,210 photos: 590 closed, 620 open) it compares (1) the app's 0.35 rule, (2) a cut-off tuned on the
  real training half, and (3) a logistic regression on [mean blink, |left − right| blink, mean squint, mean EAR]
  trained on the AI-generated photos plus the real training half, cut-off tuned on the real training half. Rule set
  in advance: keep the model only if the paired-bootstrap 95 % interval of its accuracy gain over the 0.35 rule lies
  above zero.
- Runtime: Python `mediapipe` 1.5.0 on a PC CPU (the phone uses `tasks-vision` 1.4.0 in VIDEO mode), same model
  file (sha256 64184e22…bc9ff).

## Results

Face found and metrics on photos with a face:

| Set | Photos | Face found | Cut-off | Accuracy (95 % CI) | Sensitivity | Specificity | AUC (95 % CI) |
|---|---|---|---|---|---|---|---|
| CEW (real) | 2,423 | 99.9 % | **0.35** | **95.4 % (94.6–96.2)** | 97.6 % | 93.3 % | 0.990 (0.987–0.993) |
| CEW (real) | | | 0.22 | 90.3 % (89.2–91.5) | 99.4 % | 81.6 % | |
| CEW original size, closed only | 1,192 | 99.8 % | 0.35 | – | 96.4 % | – | – |
| CEW original size, closed only | | | 0.22 | – | 99.6 % | – | – |
| hf (AI-generated) | 3,960 | 99.9 % | 0.35 | 98.5 % (98.2–98.9) | 97.4 % | 99.9 % | 0.9998 (0.9996–0.9999) |
| hf (AI-generated) | | | 0.22 | 99.6 % (99.4–99.8) | 99.5 % | 99.7 % | |

In-sample best cut-off (optimistic, chosen and scored on the same photos): CEW 0.364 (95.7 % accuracy);
hf 0.225 (99.6 %). EAR alone gives AUC 0.990 on CEW (blink score: 0.990) and 0.996 on hf (blink score: 0.9998).

Held-out real CEW half (1,210 photos):

| Rule | Cut-off | Accuracy (95 % CI) | Sensitivity | Specificity | AUC (95 % CI) | Gain vs 0.35 (95 % CI) |
|---|---|---|---|---|---|---|
| App rule | 0.35 | **95.1 % (93.8–96.2)** | 97.5 % | 92.9 % | 0.990 (0.985–0.994) | – |
| Blink score, cut-off tuned on training half | 0.364 | 95.4 % (94.1–96.5) | 97.1 % | 93.7 % | 0.990 (0.985–0.994) | +0.2 pts (−0.2 to +0.7) |
| Logistic regression (4 features) | p ≥ 0.672 | 94.7 % (93.4–95.9) | 96.1 % | 93.4 % | 0.989 (0.985–0.993) | −0.4 pts (−1.1 to +0.2) |

## Recommendation

- **Keep 0.35** as the full-blink cut-off. Tuning it on real data moved it only to 0.364, and the gain (+0.2 points)
  is within noise.
- **Do not use 0.22 as a full-blink cut-off**: on real faces it calls 227 of 1,231 open-eye photos (18 %) closed. It
  is fine as the part-way level it already is.
- **The logistic regression was not kept** (`eye_state_v1.json` was not written): it was 0.4 points worse on
  held-out real faces. The extra features (squint, EAR, left-right gap) add nothing the blink score lacks here.
- Do not tune thresholds on the AI-generated set: its best cut-off (0.225) is far from the real one (0.364).

## Limitations

- **Still photos, not video.** This checks whether one frame is classified right. It does not test blink *counting*:
  the app reads a stream of frames in VIDEO mode, adapts the open-eye level per user, and a blink lasts a
  tenth to a few tenths of a second, so missed or doubled blinks are not measured here.
- **Class differs by source.** CEW's closed faces are web photos and its open faces are LFW press photos, so lighting,
  pose, sharpness and who is pictured differ between the classes as well as the eyes. That can make the numbers look
  better or worse than they would on matched photos.
- **Not phone-camera images.** These are 100 × 100 crops of mostly frontal, well-lit faces. A front camera at
  25–50 cm in a dim room, at an angle, with glasses or game-screen light on the face may behave differently. 34 CEW
  photos needed the grey border to find a face at all.
- **Who is in the data.** LFW is known to under-represent children, older people and many ethnic groups. Results were
  not broken down by age, sex or skin tone (the labels to do so are not in the data).
- **Errors look like narrow eyes.** The 82 open-eye CEW photos called closed also had narrow eye openings by the
  landmark measure (median EAR 0.12 vs 0.30 for the other open photos), which suggests smiles, squints or downward
  glances. They were not inspected by eye.
- **Different runtime.** Python mediapipe 1.5.0 on a PC, not tasks-vision 1.4.0 on the phone. Same model file, but
  small numeric differences are possible; this has not been checked on a phone.
- **Labels are whole-face** ("both eyes closed" or "open"): no winks or half-closed eyes.
- **Licence.** CEW is for research only, not commercial use, and may not be redistributed. Do not commit the CEW
  images, and consider keeping `scores_cew.csv` and `scores_cewhi.csv` (which list CEW file names) out of the public
  repo. Check with the CEW authors before quoting these numbers in commercial material.

## For a doctor

We checked the part of the app that decides, from a front-camera picture, whether a person's eyes are closed. On
2,421 real face photos from a published research set, sorted by the dataset's authors into eyes open and eyes closed, the app agreed
with the label 95 times in 100 (95 % confidence interval 94.6–96.2 %). It recognised 97.6 % of closed-eye photos and
93.3 % of open-eye photos; most of its mistakes were open eyes that were narrowed, as in a smile or a squint. This was
a test on single still photos, not on video, so it does not yet show how accurately the app counts blinks per minute,
and the photos were not taken on a phone. The app's blink measure is a wellness signal for screen breaks; it is not a
diagnostic test and does not detect dry eye or any eye disease.

## Reproduce

```
uv venv --python 3.14 ~/cooldown-work/venvs/eyes
uv pip install --python ~/cooldown-work/venvs/eyes/bin/python mediapipe pyarrow   # got mediapipe 1.5.0, pyarrow 26.0.1
P=~/cooldown-work/venvs/eyes/bin/python
$P -I ml/eyes/validate.py cew   ~/cooldown-work/datasets/cew/faces100      # about 25 s
$P -I ml/eyes/validate.py cewhi ~/cooldown-work/datasets/cew/faceshi
$P -I ml/eyes/validate.py hf    ~/cooldown-work/datasets/hf-closed-open-eyes/data
$P -I ml/eyes/analyze.py                                                   # prints both tables, writes results.json
```

Running the CEW scoring and the analysis a second time gave byte-identical `scores_cew.csv` and `results.json`.
