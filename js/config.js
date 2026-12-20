// Cooldown configuration: versions, asset locations and default settings.
export const APP_VERSION = '1.4.0';

// Third-party assets. The Android app bundles copies (made by scripts/vendor.sh) and sets
// window.COOLDOWN_VENDOR to their folder; the website loads them from these CDNs.
const VENDOR = globalThis.COOLDOWN_VENDOR;
// Messages say "this app" or "this browser" depending on where Cooldown runs.
export const IN_APP = !!globalThis.COOLDOWN_APP;
export const ALLOW_HINT = IN_APP ? 'Tap Try again and choose Allow, or turn it on in Settings → Apps → Cooldown → Permissions' : 'Allow it in the browser’s site settings';
export const BROWSER = IN_APP ? 'This phone’s web engine (Android System WebView)' : 'This browser';

export const CDN = {
  tasksVision: VENDOR ? `${VENDOR}/tasks-vision` : 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.17',
  faceModel: VENDOR ? `${VENDOR}/face_landmarker.task` : 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  handModel: VENDOR ? `${VENDOR}/hand_landmarker.task` : 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  poseModel: VENDOR ? `${VENDOR}/pose_landmarker_full.task` : 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  webllm: 'https://esm.run/@mlc-ai/web-llm@0.2',
};

// The human iris is about 11.7 mm wide across most people (Google Research, MediaPipe Iris).
export const IRIS_MM = 11.7;
// Default focal length, as a fraction of the camera frame's long side, before the player calibrates.
// It assumes a front camera with a horizontal field of view near 70 degrees.
export const DEFAULT_FNORM = 0.714;
// A PVT-B response at or over 355 ms counts as a lapse (Basner et al., 2011).
export const PVT_LAPSE_MS = 355;

export const AI_MODELS = [
  { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', label: 'Qwen2.5 0.5B (smallest, fastest)' },
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', label: 'Qwen2.5 1.5B (balanced)' },
  { id: 'gemma-2-2b-it-q4f16_1-MLC', label: 'Gemma 2 2B (largest)' },
];

export const DEFAULT_SETTINGS = {
  lang: 'en', // en | hi | hinglish
  matchSeconds: 60,
  breakLength: 'full', // full: about 60 s; short: about 30 s, for stage demos
  autoCooldown: true,
  livePanel: true,
  showCamera: true,
  voice: true,
  haptics: true,
  sfx: true, // game sound effects in the Body tab
  targetDetectFps: 15,
  simulate: false,
  aiCoach: false,
  aiModel: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
  thresholds: {
    blinkMin: 8, // blinks a minute, absolute floor
    blinkRatio: 0.6, // or below this share of the player's relaxed rate
    closurePct: 15, // eyes closed for more than this share of the match (normal blinking alone is about 4-8%)
    minDistanceCm: 30,
    nearPct: 40, // closer than minDistanceCm for more than this share of the match
    neckDeg: 30,
    neckPct: 50,
    rtDriftPct: 10, // reaction time slower than the player's best by more than this
    darkLuma: 45, // camera brightness 0-255
    sessionMin: 40,
  },
  family: {
    enabled: false,
    childName: '',
    pinHash: '',
    minDistanceCm: 35,
    maxSessionMin: 45,
    forceEvery: 3,
  },
};

export const DEFAULT_PROFILE = {
  onboarded: false,
  welcomeStep: 1, // where the welcome guide is, so a trip to the website does not start it again
  startHidden: false, // the player hid the Home screen's first steps
  name: '',
  calibrated: false,
  fNorm: null,
  pitch0: 0,
  yaw0: 0,
  tilt0: 0,
  blinkOpen: 0.1,
  blinkBaseline: null,
  rtBaseline: null,
  lastProof: null,
  createdAt: null,
  energy: null, // the Player Battery: { day, level, at, start }
  badges: null, // badge id → when it was earned, so streak and level badges stay earned
};
