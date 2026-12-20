// Cooldown: routing, screens, the play session, cooldowns, readiness, reports and settings.
import { APP_VERSION, DEFAULT_SETTINGS, DEFAULT_PROFILE, AI_MODELS, IN_APP, ALLOW_HINT, BROWSER } from './config.js';
import { store, sha256 } from './store.js';
import { Sensors, haptics, keepAwake, batteryLevel, enterGameMode, leaveGameMode } from './sensors.js';
import { $, $$, esc, fmt, fmtClock, fmtDate, uid, ring, progressRing, spark, Modal, toast, confirmDialog, sizeCanvas, setBattery, countUp, confetti } from './ui.js';
import { Vision } from './vision.js';
import { SimVision } from './sim.js';
import { HandVision, SimHands } from './hands.js';
import { PoseVision, SimPose } from './pose.js';
import { FatigueEngine, BlinkCounter, evaluateMatch, nextBreakPlan, summarizeSession, weeklySummary, effectiveThresholds, median, round } from './engine.js';
import { AimTrainer } from './game.js';
import { buildSteps, CooldownRoutine } from './cooldown.js';
import { PVTRunner, vsUsual, readinessLabel, bestHours } from './readiness.js';
import { LANGS, phrases, stepText, factsFromSession, writeReport, aiSupported, aiIsLoaded, aiLoad, aiRewrite, speak } from './coach.js';
import { ENERGY, energyNow, drain, chargeForStep, energyLabel, energyTone, maxBreakCharge, dayKey } from './energy.js';
import { XP, BADGES, computeProgress, progressGains, earnedMap, xpForSession } from './progress.js';
import { BODY_XP } from './body.js';
import { createArcade } from './arcade.js';
import { createGuard } from './guard.js';
import { showGuide, showStart } from './guide.js';
import { createCheckup } from './checkup.js';
import { createFit } from './fit.js';
import { createLab } from './lab.js';

const S = {
  settings: null,
  profile: null,
  sessions: [],
  readiness: [],
  sensors: new Sensors(),
  vision: null,
  game: null,
  matchModal: null,
  session: null,
  engine: null,
  routine: null,
  pvt: null,
  proof: null,
  wake: null,
  route: null,
  familyUnlocked: false,
  rotateDismissed: false,
  pendingStart: false,
  reportLang: null,
  lastPvt: null,
  energy: null, // Player Battery, live
  progress: null, // XP, level, badges, streak
  body: { plays: [], checks: [] }, // Body tab: organ game results and Body Checks
  arcadeAuto: false, // a demo bot plays the body games (for testing)
};
const ACTIONS = {};
let arcade = null;
let guard = null;
let checkup = null;
let fit = null;
let lab = null;
const video = $('#cam');
let realVision = null;
let simVision = null;
let realHands = null;
let realPose = null;
let simPose = null;
let simHands = null;

// ---------- helpers ----------
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const signed = (x, d = 0) => (x == null ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const lang = () => S.settings.lang;

function merge(base, over) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over || {})) {
    if (!(k in out)) continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? merge(out[k], v) : v;
  }
  return out;
}
const getPath = (o, p) => p.split('.').reduce((x, k) => x?.[k], o);
function setPath(o, p, v) {
  const ks = p.split('.');
  const last = ks.pop();
  ks.reduce((x, k) => (x[k] ||= {}), o)[last] = v;
}
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

const saveSettings = () => store.set('settings', S.settings);
const saveProfile = () => store.set('profile', S.profile);
const saveSessions = () => store.set('sessions', S.sessions);
const saveReadiness = () => store.set('readiness', S.readiness);
const saveBody = () => store.set('body', S.body);

const FLAG_LABEL = {
  blink: 'Low blinking', closure: 'Heavy eyes', near: 'Too close', neck: 'Neck bent',
  reaction: 'Slower reactions', dark: 'Dark room', family: 'Family limit', long: 'Long session',
};
function flagText(f) {
  switch (f.key) {
    case 'blink': return `Blinking less: ${fmt(f.value, 0)} a minute (your floor is ${fmt(f.limit, 0)})`;
    case 'closure': return `Eyes closed ${fmt(f.value, 0)}% of the match`;
    case 'near': return `Screen too close: ${fmt(f.value, 0)} cm (keep it past ${f.limit} cm)`;
    case 'neck': return `Neck bent about ${fmt(f.value, 0)}° (limit ${f.limit}°)`;
    case 'reaction': return `Reactions ${fmt(f.value, 0)}% slower than your usual`;
    case 'dark': return 'Dark room: turn on a light';
    case 'family': return `Family mode: a break every ${f.limit} matches`;
    case 'long': return `You've played ${f.value} minutes`;
    default: return f.key;
  }
}
const pills = (keys) => keys.map((k) => `<span class="flag-pill${k === 'dark' ? ' info' : ''}">${esc(FLAG_LABEL[k] || k)}</span>`).join('');
const stat = (icon, value, label, warn = false) =>
  `<div class="col-6"><div class="stat${warn ? ' warn' : ''}"><div class="v">${value}</div><div class="l"><i class="bi ${icon}" aria-hidden="true"></i> ${label}</div></div></div>`;

// ---------- Player Battery, XP and badges ----------
const todayReadiness = () => [...S.readiness].reverse().find((r) => sameDay(r.at, Date.now()))?.score ?? null;
function refreshEnergy() {
  S.energy = energyNow(S.profile.energy, { readinessToday: todayReadiness() });
  return S.energy;
}
function saveEnergy() {
  if (!S.energy) return null;
  S.profile.energy = { ...S.energy, level: round(S.energy.level, 2) };
  return saveProfile();
}
const refreshProgress = () => (S.progress = computeProgress(S.sessions, S.readiness, Date.now(), S.profile.badges || {}, S.body));
const pct0 = (x) => (x == null ? '–' : `${Math.round(x)}%`);

// The small battery in the game HUD and the cooldown header.
function setMiniBat(fillSel, textSel, level) {
  const fill = $(fillSel);
  if (!fill || level == null) return;
  fill.style.width = `${Math.max(3, Math.min(100, level))}%`;
  fill.dataset.tone = energyTone(level);
  $(textSel).textContent = pct0(level);
}

const medal = (b, cls = '') =>
  `<div class="medal ${cls}${b.earned === false ? ' locked' : ''}" aria-hidden="true"><i class="bi ${b.earned === false ? 'bi-lock-fill' : b.icon}"></i></div>`;

// Level-ups and new badges get a moment of their own, with confetti.
function celebrate(gains) {
  if (!gains || (!gains.badges.length && !gains.levelUp)) return Promise.resolve();
  const lv = gains.levelUp;
  const bs = gains.badges;
  let html = '';
  if (lv) {
    html += `<div class="medal big lvl" aria-hidden="true"><span>${lv.level}</span></div>
      <div class="eyebrow mt-3">Level up</div><h2 class="h3 mb-1" id="celebrateTitle">Level ${lv.level} · ${esc(lv.name)}</h2>
      <p class="text-secondary mb-0">You levelled up by looking after yourself.</p>`;
  }
  if (bs.length === 1 && !lv) {
    html += `${medal(bs[0], 'big')}<div class="eyebrow mt-3">Badge unlocked</div>
      <h2 class="h3 mb-1" id="celebrateTitle">${esc(bs[0].name)}</h2><p class="text-secondary mb-0">${esc(bs[0].desc)}</p>`;
  } else if (bs.length) {
    html += `${lv ? '<div class="eyebrow mt-3 mb-2">New badges</div>' : '<h2 class="h3 mb-3" id="celebrateTitle">Badges unlocked</h2>'}
      <div class="celebrate-list">${bs.map((b) => `<div class="d-flex align-items-center gap-3 text-start">${medal(b, 'sm')}<div><b>${esc(b.name)}</b><div class="small text-secondary">${esc(b.desc)}</div></div></div>`).join('')}</div>`;
  }
  if (gains.xp > 0) html += `<p class="mt-3 mb-0"><span class="gain-chip xp">+${gains.xp} XP</span></p>`;
  $('#celebrateBody').innerHTML = html;
  const modal = new Modal($('#celebrateModal'));
  modal.show();
  setTimeout(() => confetti(), 150);
  haptics.buzz([30, 40, 30, 40, 90]);
  return new Promise((resolve) => {
    $('#celebrateOk').onclick = () => {
      $('#celebrateOk').onclick = null;
      modal.hide();
      resolve();
    };
  });
}

// What the camera previews pass to the overlay, so its warnings match the player's limits.
const hudOpts = () => ({
  warnNear: effectiveThresholds(S.settings).minDistanceCm,
  blinkHi: clamp((S.profile.blinkOpen ?? 0.1) + 0.25, 0.35, 0.75),
});

// ---------- camera tracking ----------
function currentVision(real = false) {
  if (S.settings.simulate && !real) return (simVision ||= new SimVision());
  return (realVision ||= new Vision(video));
}

// real: use the camera even with simulated signals on. The AI Lab never shows anything made up.
async function ensureVision(onStatus, { real = false } = {}) {
  const v = currentVision(real);
  v.targetFps = S.settings.targetDetectFps;
  if (S.profile.fNorm && !v.simulated) v.fNorm = S.profile.fNorm;
  if (!v.simulated) {
    if (!v.landmarker) onStatus?.('Loading the face model (3.8 MB, only the first time)…');
    await v.load();
    onStatus?.('Starting the front camera…');
    await v.startCamera();
  }
  v.start();
  S.vision = v;
  return v;
}

// The same front camera, read by the hand model instead of the face model. Only the Finger Shooter uses it.
async function ensureHands(onStatus) {
  const v = S.settings.simulate ? (simHands ||= new SimHands()) : (realHands ||= new HandVision(video));
  if (!v.simulated) {
    if (!v.landmarker) onStatus?.('Loading the hand model (7.8 MB, only the first time)…');
    await v.load();
    onStatus?.('Starting the front camera…');
    await v.startCamera();
  }
  v.start();
  return v;
}

// The same front camera again, read by the body model, for the posture coach and the 3D twin.
async function ensurePose(onStatus, { real = false } = {}) {
  const v = S.settings.simulate && !real ? (simPose ||= new SimPose()) : (realPose ||= new PoseVision(video));
  if (!v.simulated) {
    if (!v.landmarker) onStatus?.('Loading the body model (9.4 MB, only the first time)…');
    await v.load();
    onStatus?.('Starting the front camera…');
    await v.startCamera();
  }
  v.start();
  return v;
}

function releaseVision() {
  realVision?.stopCamera();
  simVision?.stopCamera();
  realHands?.stopCamera();
  simHands?.stopCamera();
  realPose?.stopCamera();
  simPose?.stopCamera();
  if (realVision) realVision.mode = 'idle';
  if (simVision) simVision.mode = 'idle';
}

function cameraError(err) {
  const n = err?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return `The camera was blocked. ${ALLOW_HINT.replace('Tap Try again and choose Allow, or turn', 'Turn')}, or try simulated signals in Settings.`;
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No front camera was found. Try simulated signals in Settings.';
  if (n === 'NotReadableError') return 'Another app is using the camera. Close it and try again.';
  if (n === 'NoWebGLError') return IN_APP ? 'Android System WebView has WebGL turned off, and the face model needs it. Update Android System WebView from the Play Store, or turn on simulated signals in Settings.' : 'This browser has WebGL turned off, and the face model needs it. Open Cooldown in Chrome, or turn on simulated signals in Settings.';
  if (n === 'NotSupportedError' || !window.isSecureContext) return 'The camera needs a secure page. Open Cooldown from its https:// address or from localhost.';
  return `Camera tracking couldn't start (${err?.message || n || 'unknown error'}). The first start needs an internet connection to fetch the camera model.`;
}

// The phone's lean comes from the motion sensor; the simulator supplies its own.
const tiltFor = (s) => (S.vision?.simulated ? s.tilt ?? null : S.sensors.tilt);

function applySettings() {
  haptics.on = S.settings.haptics;
  $('#simBadge').hidden = !S.settings.simulate;
  if (S.vision && !S.session) S.vision.targetFps = S.settings.targetDetectFps;
}

// ---------- routing ----------
const TAB = { home: 'home', play: 'play', test: 'body', body: 'body', bodyreport: 'body', guard: 'guard', reports: 'reports', report: 'reports', checkup: 'reports', fit: 'body', lab: 'body', me: 'me', account: 'me', guide: 'me', settings: 'me', family: 'me', proof: 'me', calibrate: 'me' };
const RENDER = {
  welcome: renderWelcome, calibrate: renderCalibrate, home: renderHome, play: renderPlay, test: renderTest,
  reports: renderReports, report: renderReport, me: renderMe, settings: renderSettings, family: renderFamily, proof: renderProof,
  body: () => (arcade.renderBody(), fitTeasers()), bodyreport: (id) => arcade.renderReport(id),
  guard: (arg) => guard.render(arg),
  checkup: () => checkup.render(),
  fit: (arg) => fit.render(arg),
  lab: () => lab.render(),
  account: (code) => checkup.renderAccount(code),
  guide: () => showGuide($('#guideRoot'), { last: 'Done', onDone: () => (location.hash = '#/home') }),
};

// The posture coach's line on the Home and Body cards.
async function fitTeasers() {
  const t = await fit.teaser();
  $$('.fit-teaser-text').forEach((el) => (el.textContent = t.text));
  $$('.fit-teaser-sub').forEach((el) => (el.textContent = t.sub));
}

async function route() {
  let [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  if (!RENDER[name]) name = S.profile.onboarded ? 'home' : 'welcome';
  if (!S.profile.onboarded && name !== 'welcome') {
    // The website's "Open Cooldown" link, tapped during the welcome guide: carry its code to the account step.
    if (name === 'account' && arg) S.profile.welcomeStep = 4;
    else arg = undefined;
    name = 'welcome';
  }
  if (S.profile.onboarded && name === 'welcome') name = 'home';
  const shown = name === 'welcome' || name === 'account' ? '' : arg; // a connect code does not stay in the address
  if (`#/${name}${shown ? `/${shown}` : ''}` !== location.hash) history.replaceState(null, '', `#/${name}${shown ? `/${shown}` : ''}`);

  if (S.route === 'calibrate' && name !== 'calibrate') leaveCalibrate();
  if (S.route === 'family' && name !== 'family') S.familyUnlocked = false;
  if (S.route !== 'report' || name !== 'report') S.reportLang = null;
  if (S.route === 'guard' && name !== 'guard') guard.stopPoll();
  S.route = name;
  guard.syncProfile(); // keeps the Guard's calibration in step with the app's (no-op in a browser)

  $$('.screen').forEach((el) => el.classList.toggle('active', el.dataset.screen === name));
  $$('.tabbar a').forEach((a) => {
    const on = a.dataset.tab === TAB[name];
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.body.classList.toggle('no-tabs', name === 'welcome' || (name === 'calibrate' && !S.profile.calibrated));
  window.scrollTo(0, 0);
  try {
    await RENDER[name](arg);
  } catch (err) {
    console.error(err);
    toast('Something went wrong on this screen.', 'danger');
  }
}

// ---------- onboarding ----------
const WELCOME_STEPS = 5; // hello, how to use it, privacy, account, name and camera
async function renderWelcome(code) {
  $('#wLang').value = S.settings.lang;
  $('#wName').value = S.profile.name;
  await showWelcomeStep(S.profile.welcomeStep, code);
}
async function showWelcomeStep(n, code) {
  const { connected } = await checkup.status();
  if (n === 4 && connected) n = n > S.profile.welcomeStep ? 5 : 3; // already done: step over it, either way
  S.profile.welcomeStep = n;
  $$('.welcome-step').forEach((el) => (el.hidden = Number(el.dataset.step) !== n));
  $('#wBar').hidden = n === 1;
  $('#wProg').setAttribute('aria-valuenow', n);
  $('#wProg .progress-bar').style.width = `${(100 * n) / WELCOME_STEPS}%`;
  if (n === 2) showGuide($('#wGuide'), { onDone: ACTIONS.welcomeNext });
  if (n === 4) checkup.welcomeConnect($('#wConnect'), ACTIONS.welcomeNext, code);
  else $('#wConnect').innerHTML = '';
  window.scrollTo(0, 0);
  await saveProfile();
}
function saveWelcomeFields() {
  S.profile.name = $('#wName').value.trim().slice(0, 30);
  S.settings.lang = $('#wLang').value;
}
async function finishWelcome() {
  S.profile.onboarded = true;
  S.profile.createdAt ||= Date.now();
  await saveProfile();
  await saveSettings();
  applySettings();
  location.hash = '#/calibrate';
}
ACTIONS.welcomeNext = () => showWelcomeStep(Math.min(WELCOME_STEPS, S.profile.welcomeStep + 1));
ACTIONS.welcomeBack = () => {
  const card = S.profile.welcomeStep === 2 && $('#wGuide [data-guide=back]:not([disabled])');
  if (card) card.click(); // one card back, within the guide
  else showWelcomeStep(Math.max(1, S.profile.welcomeStep - 1));
};
/** The phone's back button during the welcome guide. */
window.__welcomeBack = () => {
  if (S.route !== 'welcome' || S.profile.welcomeStep <= 1) return false;
  ACTIONS.welcomeBack();
  return true;
};
ACTIONS.welcomeAllow = async (btn) => {
  saveWelcomeFields();
  const st = $('#wStatus');
  st.className = 'small text-center mt-2';
  btn.disabled = true;
  S.settings.simulate = false;
  try {
    await S.sensors.requestPermission();
    await ensureVision((m) => (st.textContent = m));
    st.textContent = '';
    await finishWelcome();
  } catch (err) {
    console.warn(err);
    releaseVision();
    st.textContent = cameraError(err);
    st.className = 'small text-center mt-2 text-warning';
  } finally {
    btn.disabled = false;
  }
};
ACTIONS.welcomeSim = async () => {
  saveWelcomeFields();
  S.settings.simulate = true;
  await finishWelcome();
};

// ---------- calibration ----------
const cal = { raf: 0, unsub: null, collecting: false, samples: [], iris: [], t0: 0 };

function showCalCard(n) {
  $$('[data-cal]').forEach((el) => (el.hidden = Number(el.dataset.cal) !== n));
}

async function renderCalibrate() {
  showCalCard(1);
  $('#calProg').style.width = '0%';
  $('[data-action=calStart]').disabled = false;
  cal.samples = [];
  cal.iris = [];
  const st = $('#calStatus');
  st.className = 'small mt-2';
  try {
    await S.sensors.requestPermission();
    S.sensors.start();
    await ensureVision((m) => (st.textContent = m));
  } catch (err) {
    console.warn(err);
    st.textContent = cameraError(err);
    st.className = 'small mt-2 text-warning';
    return;
  }
  if (S.route !== 'calibrate') {
    if (!S.session) releaseVision();
    return;
  }
  $('[data-action=calSkip]').hidden = S.profile.calibrated;
  st.textContent = S.vision.simulated
    ? 'Simulated signals: no camera is in use.'
    : `Face tracking runs on this phone (${S.vision.delegate === 'GPU' ? 'graphics chip' : 'processor'}). Nothing is recorded.`;
  cal.unsub?.();
  cal.unsub = S.vision.on(onCalSample);
  const canvas = $('#calCanvas');
  const draw = () => {
    if (S.route !== 'calibrate') return;
    sizeCanvas(canvas);
    S.vision?.drawPreview(canvas, { hud: hudOpts() });
    cal.raf = requestAnimationFrame(draw);
  };
  cancelAnimationFrame(cal.raf);
  draw();
}

function onCalSample(s) {
  const face = $('#calFace');
  if (s.error && S.vision?.errors >= 10) {
    face.textContent = 'Face tracking stopped';
    face.className = 'cam-status warn';
    $('#calStatus').textContent = IN_APP ? 'Face tracking failed to start. Close and reopen Cooldown, or update Android System WebView.' : 'Face tracking failed in this browser. Reload the page, or try Chrome.';
    $('#calStatus').className = 'small mt-2 text-warning';
    return;
  }
  face.textContent = s.face ? 'Face found' : 'Looking for your face…';
  face.className = `cam-status ${s.face ? 'ok' : 'warn'}`;
  if (s.face) {
    $('#calDist').textContent = fmt(s.distanceCm, 0);
    $('#calPitch').textContent = fmt(s.pitch, 0);
    if (s.irisPx) {
      cal.iris.push(s.irisPx);
      if (cal.iris.length > 20) cal.iris.shift();
    }
  }
  $('#calTilt').textContent = fmt(tiltFor(s), 0);
  $('#calFps').textContent = fmt(S.vision?.stats.fps, 0);
  if (cal.collecting) {
    cal.samples.push({ t: s.t, face: s.face, blink: s.blink, pitch: s.pitch, yaw: s.yaw, tilt: tiltFor(s) });
    const p = Math.min(1, (performance.now() - cal.t0) / 15000);
    $('#calProg').style.width = `${(p * 100).toFixed(1)}%`;
    if (p >= 1) finishCalPose();
  }
}

ACTIONS.calStart = (btn) => {
  if (!S.vision?.running) return toast('The camera isn’t running yet.', 'warn');
  btn.disabled = true;
  cal.samples = [];
  cal.t0 = performance.now();
  cal.collecting = true;
  $('#calStatus').textContent = 'Hold still and look at the screen. Blink normally.';
};

function finishCalPose() {
  cal.collecting = false;
  const all = cal.samples;
  const faces = all.filter((s) => s.face);
  const st = $('#calStatus');
  $('[data-action=calStart]').disabled = false;
  if (faces.length < 20 || faces.length < all.length * 0.6) {
    st.textContent = 'Your face wasn’t in view for most of the 15 seconds. Face the screen in good light and try again.';
    st.className = 'small mt-2 text-warning';
    $('#calProg').style.width = '0%';
    return;
  }
  const open = median(faces.map((s) => s.blink).filter(isNum)) ?? 0.1;
  const bc = new BlinkCounter(open);
  faces.forEach((s) => bc.push(s.blink, s.t));
  const minutes = (faces[faces.length - 1].t - faces[0].t) / 60000;
  const rate = minutes > 0 ? bc.count / minutes : 0;
  S.profile.blinkOpen = round(open, 3);
  S.profile.blinkBaseline = rate < 5 ? 15 : Math.round(clamp(rate, 8, 30));
  S.profile.pitch0 = round(median(faces.map((s) => s.pitch).filter(isNum)) ?? 0, 1);
  S.profile.yaw0 = round(median(faces.map((s) => s.yaw).filter(isNum)) ?? 0, 1);
  const tilts = all.map((s) => s.tilt).filter(isNum);
  S.profile.tilt0 = tilts.length ? round(median(tilts), 1) : 0;
  saveProfile();
  st.className = 'small mt-2';
  st.textContent = '';
  showCalCard(2);
}

ACTIONS.calDistance = async () => {
  const iris = median(cal.iris);
  if (!iris) return toast('Keep your face in view, then tap Set again.', 'warn');
  const f = S.vision.calibrateDistance(30, iris);
  if (f && !S.vision.simulated) S.profile.fNorm = round(f, 4);
  await saveProfile();
  finishCal(true);
};
ACTIONS.calSkipDistance = () => finishCal(false);
ACTIONS.calSkip = () => {
  location.hash = '#/home';
  toast('Calibrate before playing for accurate neck and blink readings. It takes 15 seconds.', 'warn');
};
function finishCal(distanceSet) {
  showCalCard(3);
  const p = S.profile;
  $('#calSummary').textContent = `Upright head angle ${fmt(p.pitch0, 0)}°, phone lean ${fmt(p.tilt0, 0)}°, relaxed blink rate ${p.blinkBaseline} a minute${distanceSet ? ', distance set at 30 cm' : ''}.`;
}
ACTIONS.calFinish = async () => {
  const first = !S.profile.calibrated;
  S.profile.calibrated = true;
  await saveProfile();
  location.hash = '#/home';
  if (first) toast('You’re set. Start playing whenever you like.', 'ok');
};
function leaveCalibrate() {
  cancelAnimationFrame(cal.raf);
  cal.unsub?.();
  cal.unsub = null;
  cal.collecting = false;
  if (!S.session) {
    releaseVision();
    S.sensors.stop();
  }
}

// ---------- home ----------
function renderHome() {
  const now = Date.now();
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  $('#homeDate').textContent = fmtDate(now, { weekday: 'long', day: 'numeric', month: 'long' });
  $('#homeHello').textContent = S.profile.name ? `${hello}, ${S.profile.name}` : hello;
  guard.homeCard();
  fitTeasers();
  checkupTeaser('#homeCheckup');
  renderStart();

  // Player Battery
  const e = refreshEnergy();
  const lvl = e.level;
  const tone = energyTone(lvl);
  countUp($('#homeBatPct'), Math.round(lvl), { from: 0 });
  $('#homeBatLabel').textContent = energyLabel(lvl);
  $('#homeBatLabel').className = `fw-semibold tone-${tone}`;
  $('#homeBatCard').dataset.tone = tone;
  setBattery($('#homeBat'), lvl);
  $('#homeYouBat').textContent = pct0(lvl);
  const playedToday = S.sessions.some((s) => sameDay(s.startedAt, now));
  $('#homeBatTip').textContent =
    lvl < 35 ? `You’re running low. A camera-checked cooldown recharges up to ${maxBreakCharge()}%.`
      : !playedToday && e.fromTest ? 'Today’s starting charge comes from your readiness test. Matches drain it, and cooldowns recharge it.'
        : !playedToday ? 'Matches drain it, and strain drains it faster. The readiness test sets today’s starting charge.'
          : `Each camera-checked cooldown recharges up to ${maxBreakCharge()}%.`;
  batteryLevel().then((b) => ($('#homePhoneBat').textContent = b?.level != null ? `${b.level}%` : 'n/a'));

  // Level, streak, badges
  const p = refreshProgress();
  $('#homeLevel').innerHTML = `<span class="lv">Lv ${p.level.level}</span><span class="xp-mini"><span style="width:${p.level.pct}%"></span></span><span class="tiny">${esc(p.level.name)}</span>`;
  $('#homeLevel').setAttribute('aria-label', `Level ${p.level.level}, ${p.level.name}. ${p.level.into} of ${p.level.need} XP to the next level.`);
  const st = p.streak;
  $('#homeFlame').classList.toggle('lit', st.current > 0);
  $('#homeStreak').textContent = `${st.current} ${st.current === 1 ? 'day' : 'days'}`;
  $('#homeStreakSub').textContent = st.activeToday ? 'Done today ✓' : st.current ? 'Keep it alive today' : 'A cooldown or test starts it';
  $('#homeBadgeCount').textContent = `${p.earnedCount}/${BADGES.length}`;
  const order = [...p.badges].sort((a, b) => (b.earned - a.earned) || ((b.at || 0) - (a.at || 0)));
  $('#homeBadges').innerHTML = order
    .map((b) => `<a href="#/me" class="strip-item" title="${esc(b.desc)}">${medal(b)}<span>${esc(b.name)}</span></a>`)
    .join('');

  arcade.renderHomeCard();

  // Readiness
  const today = [...S.readiness].reverse().find((r) => sameDay(r.at, now));
  $('#homeRing').innerHTML = ring(today?.score ?? null, { size: 52, stroke: 6, label: 'Readiness', color: today && today.score < 35 ? '#ff7a50' : '#3ccfe0' });
  $('#homeReadyText').textContent = readinessLabel(today?.score ?? null);
  $('#homeReadySub').textContent = today ? `${fmt(today.medianRT, 0)} ms median` : 'Take the 60 s test';

  const last = S.sessions[S.sessions.length - 1];
  if (!last) {
    $('#homeStats').innerHTML = '';
    $('#homeLast').innerHTML = `<div class="card"><div class="card-body text-center py-4">
      <i class="bi bi-controller fs-1 text-info" aria-hidden="true"></i>
      <p class="mb-0 mt-2">No sessions yet. Play a few matches and your numbers will appear here.</p></div></div>`;
  } else {
    const s = last.summary;
    const f = (k) => s.flags.includes(k);
    $('#homeStats').innerHTML =
      stat('bi-eye', fmt(s.blinkPerMin, 0), 'blinks a minute', f('blink')) +
      stat('bi-rulers', fmt(s.distanceCm, 0, ' cm'), 'from the screen', f('near')) +
      stat('bi-person-standing', fmt(s.neckDeg, 0, '°'), 'neck bend', f('neck')) +
      stat('bi-lightning', s.rtFirst && s.rtLast && s.matches > 1 ? `${signed(round((100 * (s.rtLast - s.rtFirst)) / s.rtFirst), 0)}%` : fmt(s.rtFirst, 0, ' ms'), s.matches > 1 ? 'reaction change' : 'reaction', f('reaction'));
    const text = last.report?.text || '';
    $('#homeLast').innerHTML = `<a class="card card-link mt-2" href="#/report/${esc(last.id)}"><div class="card-body">
      <div class="d-flex justify-content-between align-items-center mb-1"><span class="eyebrow">Coach</span><span class="small text-secondary">${esc(fmtDate(last.startedAt))}${last.simulated ? ' · simulated' : ''}</span></div>
      <p class="mb-2 small">${esc(text.length > 190 ? `${text.slice(0, 190)}…` : text)}</p>
      <span class="small text-info">Open the full report <i class="bi bi-chevron-right" aria-hidden="true"></i></span></div></a>`;
  }
  const best = bestHours(S.sessions);
  $('#homeBest').hidden = !best;
  if (best) $('#homeBestText').textContent = best;
}

/** The first things to do after installing, until they are done or hidden. */
async function renderStart() {
  const st = await checkup.status();
  showStart([
    { done: S.profile.calibrated, href: '#/calibrate', text: 'Calibrate the camera', sub: '15 seconds, for accurate readings' },
    { done: st.connected, href: '#/account', text: 'Connect your account', sub: 'Save check-ups online, share with a doctor' },
    ...(guard.isOn() ? [{ done: guard.isSetUp(), href: '#/guard', text: 'Choose apps for the Guard', sub: 'It watches your eyes and neck in them' }] : []),
    { done: S.sessions.length > 0, href: '#/play', text: 'Play your first match', sub: 'One minute, with the coach watching' },
    { done: st.checkups > 0, href: '#/checkup', text: 'Run your first health check-up', sub: 'Eyes, neck and sleep in two minutes' },
  ], S.profile.startHidden);
}
ACTIONS.startHide = async () => {
  S.profile.startHidden = true;
  await saveProfile();
  $('#homeStart').hidden = true;
  toast('Hidden. You can read the guide again under Me.', 'ok');
};

// ---------- me: level, XP and badges ----------
function avatarRing(name, level) {
  const size = 116;
  const r = 50;
  const c = 2 * Math.PI * r;
  const dash = (c * level.pct) / 100;
  const initial = (name.trim()[0] || 'P').toUpperCase();
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <defs><linearGradient id="avG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8af0f8"/><stop offset="1" stop-color="#3ccfe0"/></linearGradient></defs>
      <circle cx="58" cy="58" r="${r}" fill="none" stroke="#2a4558" stroke-width="8"/>
      ${dash > 0 ? `<circle cx="58" cy="58" r="${r}" fill="none" stroke="url(#avG)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${dash} ${c}" transform="rotate(-90 58 58)"/>` : ''}
      <circle cx="58" cy="58" r="40" fill="#1c3346"/>
      <text x="58" y="59" dominant-baseline="central" text-anchor="middle" class="avatar-initial">${esc(initial)}</text>
    </svg><span class="lv-pill">Lv ${level.level}</span>`;
}

function renderMe() {
  const p = refreshProgress();
  const name = S.profile.name || 'Player';
  $('#meAvatar').innerHTML = avatarRing(name, p.level);
  $('#meName').textContent = name;
  checkup.status().then((st) => ($('#meAccount').textContent = st.connected ? 'My account and doctors' : 'Connect my account'));
  $('#meLevelName').textContent = `Level ${p.level.level} · ${p.level.name}`;
  $('#meXpWrap').setAttribute('aria-valuenow', p.level.pct);
  $('#meXpBar').style.width = '0%';
  requestAnimationFrame(() => ($('#meXpBar').style.width = `${Math.max(2, p.level.pct)}%`));
  $('#meXpText').textContent = `${p.level.into} / ${p.level.need} XP to level ${p.level.level + 1} · ${p.xp} XP in total`;
  const t = p.totals;
  $('#meTotals').innerHTML =
    stat('bi-controller', t.matches, `${t.matches === 1 ? 'match' : 'matches'} played`) +
    stat('bi-snow2', t.cooldowns, `${t.cooldowns === 1 ? 'cooldown' : 'cooldowns'} done`) +
    stat('bi-camera-video', t.cameraSteps, 'steps checked by camera') +
    stat('bi-fire', p.streak.best, `${p.streak.best === 1 ? 'day' : 'days'}, best streak`);
  $('#meBadgeCount').textContent = `${p.earnedCount} of ${BADGES.length} earned`;
  $('#meBadges').innerHTML = p.badges
    .map((b) => `<div class="badge-tile${b.earned ? ' earned' : ''}">${medal(b)}<b>${esc(b.name)}</b><span>${esc(b.desc)}</span>
      ${b.earned && b.at ? `<em>${esc(fmtDate(b.at, { day: 'numeric', month: 'short' }))}</em>` : ''}</div>`)
    .join('');
  const rules = [
    ['bi-controller', 'Play a match', XP.match],
    ['bi-stars', 'A match with no warnings, bonus', XP.cleanMatch],
    ['bi-snow2', 'Finish a cooldown', XP.cooldown],
    ['bi-camera-video', 'Each break step the camera checks', XP.stepCamera],
    ['bi-lightning-charge', 'First readiness test of the day', XP.firstTestOfDay],
    ['bi-heart-pulse', 'Play a body game (+1 for every 10 points, double on the daily game)', BODY_XP.play],
    ['bi-trophy', 'Beat your best in a body game, bonus', BODY_XP.best],
    ['bi-heart-pulse-fill', 'Finish a Body Check', BODY_XP.check],
  ];
  $('#meXpRules').innerHTML = rules
    .map(([i, l, v]) => `<li class="list-group-item d-flex align-items-center gap-3"><i class="bi ${i} text-info" aria-hidden="true"></i><span class="flex-fill">${l}</span><b class="text-info">+${v}</b></li>`)
    .join('');
}

// ---------- play launcher ----------
function renderPlay() {
  fillSettings($('[data-screen=play]'));
  const sim = S.settings.simulate;
  const fam = S.settings.family;
  const rows = [
    [sim ? 'bi-cpu' : 'bi-camera-video', 'Signals', sim ? '<span class="badge text-bg-warning">Simulated</span>' : 'Front camera, on this phone'],
    ['bi-bullseye', 'Calibration', S.profile.calibrated ? 'Done' : '<a href="#/calibrate">Calibrate first (1 min)</a>'],
    ['bi-speedometer', 'Camera checks', `${S.settings.targetDetectFps} a second`],
    ['bi-hourglass-split', 'Breaks', S.settings.breakLength === 'short' ? 'Short, about 30 s' : 'Full, about 1 min'],
    ['bi-people', 'Family mode', fam.enabled ? `On${fam.childName ? ` for ${esc(fam.childName)}` : ''}` : 'Off'],
  ];
  $('#playChecks').innerHTML = rows
    .map(([i, k, v]) => `<li class="list-group-item d-flex align-items-center gap-3"><i class="bi ${i} text-info fs-5" aria-hidden="true"></i><span class="flex-fill">${k}</span><span class="small text-secondary text-end">${v}</span></li>`)
    .join('');
  $('#playStatus').textContent = '';
  // Fetch the face model in the background so the session starts quickly. The camera stays off.
  if (!sim) currentVision().load().catch(() => {});
}

// ---------- session ----------
function openPlayView() {
  $('#playView').hidden = false;
  document.body.classList.add('overlay-open');
  $('#livePanel').hidden = !S.settings.livePanel || !!S.proof;
  $('#camThumb').hidden = !S.settings.showCamera || !!S.proof;
  $('#lpSim').hidden = !S.vision?.simulated;
  $('#benchLabel').hidden = !S.proof;
  $('.hud').querySelectorAll('.hud-pill, .hud-cd').forEach((el) => (el.hidden = !!S.proof));
  $('#hudChip').hidden = !!S.proof;
  S.game.getAvoid = () =>
    ['#livePanel', '#camThumb', '.hud', '#benchLabel']
      .map((sel) => $(sel))
      .filter((el) => el && !el.hidden)
      .map((el) => el.getBoundingClientRect());
  S.game.resize();
}
function closePlayView() {
  $('#playView').hidden = true;
  $('#cooldownView').hidden = true;
  $('#rotateHint').hidden = true;
  $('#benchLabel').hidden = true;
  document.body.classList.remove('overlay-open');
}

ACTIONS.startSession = async (btn) => {
  if (S.session) return;
  const st = $('#playStatus');
  st.className = 'small mt-2';
  btn.disabled = true;
  const fs = enterGameMode(); // needs the tap, so it goes first
  try {
    await S.sensors.requestPermission();
    S.sensors.start();
    await ensureVision((m) => (st.textContent = m));
  } catch (err) {
    console.warn(err);
    await fs;
    await leaveGameMode();
    releaseVision();
    st.textContent = cameraError(err);
    st.className = 'small mt-2 text-warning';
    btn.disabled = false;
    return;
  }
  st.textContent = '';
  btn.disabled = false;
  S.session = {
    id: uid(), startedAt: Date.now(), simulated: S.vision.simulated, delegate: S.vision.delegate, matchSeconds: S.settings.matchSeconds,
    matches: [], breaks: [], matchesSinceBreak: 0, snoozes: 0, battery: { start: null }, lastEval: null,
  };
  S.engine = new FatigueEngine(S.profile, S.settings);
  refreshEnergy();
  S.session.energy = { start: round(S.energy.level, 1) };
  hudLastT = 0;
  setMiniBat('#hudBatFill', '#hudBat', S.energy.level);
  S.unsubPlay = S.vision.on(onPlaySample);
  openPlayView(); // fullscreen and rotation finish in the background; the game resizes itself
  startMatch();
  startHud();
  const ss = S.session;
  batteryLevel().then((b) => (ss.battery.start = b));
  keepAwake().then((w) => {
    if (S.session === ss) S.wake = w;
    else w?.release?.();
  });
};

function onPlaySample(s) {
  if (S.engine?.m) S.engine.pushVision(s, tiltFor(s));
  if (S.settings.showCamera && !$('#playView').hidden && $('#cooldownView').hidden) {
    const c = $('#camThumb');
    sizeCanvas(c);
    S.vision.drawPreview(c, { hud: hudOpts() });
  }
}

const needsRotate = () => window.innerHeight > window.innerWidth && !S.rotateDismissed && matchMedia('(pointer: coarse)').matches;

function startMatch() {
  S.matchModal.hide();
  $('#cooldownView').hidden = true;
  S.vision.mode = 'play';
  S.vision.setTask?.(null);
  if (!S.vision.running) S.vision.start();
  if (needsRotate()) {
    S.pendingStart = true;
    $('#rotateHint').hidden = false;
    return;
  }
  beginMatch();
}
function beginMatch() {
  S.pendingStart = false;
  $('#rotateHint').hidden = true;
  S.game.start(S.settings.matchSeconds, {
    onStart: () => {
      S.engine?.startMatch();
      if (S.session) S.session.matchEnergy0 = S.energy?.level ?? null;
    },
    onHit: (rt) => S.engine?.addReaction(rt),
    onEnd: (r) => onMatchEnd(r),
  });
}
ACTIONS.dismissRotate = () => {
  S.rotateDismissed = true;
  if (S.pendingStart) beginMatch();
};

function onMatchEnd(r) {
  const ss = S.session;
  if (!ss || !S.engine) return;
  const st = S.engine.endMatch(r);
  if (!st) return;
  ss.matchesSinceBreak++;
  const ev = evaluateMatch(st, {
    settings: S.settings, profile: S.profile, sessionMinutes: (Date.now() - ss.startedAt) / 60000, matchesSinceBreak: ss.matchesSinceBreak,
  });
  st.index = ss.matches.length + 1;
  st.flags = ev.flags.map((f) => f.key);
  st.flagDetail = ev.flags;
  st.strain = ev.score;
  st.energyStart = round(ss.matchEnergy0 ?? S.energy?.level, 1);
  st.energyEnd = round(S.energy?.level, 1);
  st.xp = XP.match + (!ev.flags.some((f) => f.level === 'warn') && (S.session?.simulated || st.faceSeenPct >= 50) ? XP.cleanMatch : 0);
  ss.matches.push(st);
  saveEnergy();
  ss.lastEval = ev;
  S.vision.mode = 'idle';
  showMatchModal(st, ev);
}

function showMatchModal(st, ev) {
  const ss = S.session;
  const forced = ev.flags.some((f) => f.key === 'family');
  const offer = forced || (S.settings.autoCooldown && ev.needs);
  const has = (k) => st.flags.includes(k);
  $('#matchTitle').textContent = `Match ${st.index} done`;
  const warnFlags = ev.flags.filter((f) => f.level === 'warn');
  const info = ev.flags.filter((f) => f.level === 'info');
  const dE = st.energyEnd != null && st.energyStart != null ? st.energyEnd - st.energyStart : null;
  $('#matchBody').innerHTML = `
    <div class="d-flex flex-wrap gap-2 mb-2">
      ${dE != null ? `<span class="gain-chip${dE <= -8 ? ' hot' : ''}"><i class="bi bi-battery-half" aria-hidden="true"></i> Battery ${pct0(st.energyStart)} → ${pct0(st.energyEnd)}</span>` : ''}
      <span class="gain-chip xp"><i class="bi bi-star-fill" aria-hidden="true"></i> +${st.xp} XP${st.xp > XP.match ? ' · clean match' : ''}</span>
    </div>
    ${offer
      ? `<div class="alert alert-warning py-2 small mb-2"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> Your signals dropped. A one-minute cooldown recharges you by up to ${maxBreakCharge()}%.</div>`
      : !ss.simulated && st.faceSeenPct < 50
        ? `<div class="alert alert-secondary py-2 small mb-2"><i class="bi bi-camera-video-off" aria-hidden="true"></i> The camera saw your face only ${st.faceSeenPct}% of the match, so your eyes and posture were not checked. Hold the phone so the front camera can see you.</div>`
        : `<div class="alert alert-info py-2 small mb-2"><i class="bi bi-check-circle" aria-hidden="true"></i> ${warnFlags.length ? 'Some signals dipped. Keep an eye on them.' : 'All signals look fine. Keep going.'}</div>`}
    ${warnFlags.length || info.length ? `<ul class="small ps-3 mb-2">${[...warnFlags, ...info].map((f) => `<li>${esc(flagText(f))}</li>`).join('')}</ul>` : ''}
    <div class="row g-2">
      ${stat('bi-bullseye', `${st.hits}`, `hits · ${fmt(st.accuracy, 0, '%')} accurate`)}
      ${stat('bi-lightning', fmt(st.rtMean, 0, ' ms'), st.index > 1 && st.rtDriftPct != null ? `reaction · ${signed(st.rtDriftPct, 0)}% vs usual` : 'average reaction', has('reaction'))}
      ${stat('bi-eye', fmt(st.blinkPerMin, 0), 'blinks a minute', has('blink'))}
      ${stat('bi-rulers', fmt(st.distanceCm, 0, ' cm'), 'from the screen', has('near'))}
      ${stat('bi-person-standing', fmt(st.neckDeg, 0, '°'), 'neck bend', has('neck'))}
      ${stat('bi-moon', fmt(st.closurePct, 0, '%'), 'eyes closed', has('closure'))}
    </div>
    <p class="small text-secondary mt-2 mb-0">Camera checks ${fmt(st.detectFps, 1)} a second · face seen ${st.faceSeenPct}% · game ${fmt(st.gameFps, 0)} fps${ss.simulated ? ' · <span class="text-warning">simulated signals</span>' : ''}</p>`;
  $('#matchFoot').innerHTML = offer
    ? `<button type="button" class="btn btn-primary btn-lg" data-action="startCooldown"><i class="bi bi-hourglass-split" aria-hidden="true"></i> Start cooldown</button>
       ${forced ? '' : '<button type="button" class="btn btn-outline-light" data-action="snooze">One more match first</button>'}
       <button type="button" class="btn btn-link text-secondary" data-action="endSession">End session</button>`
    : `<button type="button" class="btn btn-primary btn-lg" data-action="nextMatch"><i class="bi bi-play-fill" aria-hidden="true"></i> Next match</button>
       <button type="button" class="btn btn-outline-info" data-action="startCooldown">Take a cooldown anyway</button>
       <button type="button" class="btn btn-link text-secondary" data-action="endSession">End session</button>`;
  S.matchModal.show();
  if (offer) speak(phrases(lang()).start, lang(), S.settings.voice);
  haptics.buzz(offer ? [80, 60, 80] : 40);
}

ACTIONS.nextMatch = () => startMatch();
ACTIONS.snooze = () => {
  S.session.snoozes++;
  startMatch();
};
ACTIONS.endSession = () => endSession();
ACTIONS.exitPlay = async () => {
  if (S.proof) return cancelProof();
  const playing = S.game.phase === 'play' || S.game.phase === 'countdown';
  if (playing) S.game.stop();
  const ok = await confirmDialog({
    title: 'End this session?',
    body: playing ? 'The match you were playing won’t be counted.' : 'You’ll see the session report next.',
    ok: 'End session',
    cancel: playing ? 'Restart the match' : 'Keep playing',
  });
  if (ok) endSession();
  else if (playing || S.pendingStart) startMatch();
};

// ---------- cooldown ----------
let cdRaf = 0;
let cdKey = '';
let cdCharged = 0;

// Each finished step charges the Player Battery straight away, with a small "+6%" pop.
function chargeSteps(steps) {
  if (!S.energy) return;
  while (cdCharged < steps.length) {
    const add = chargeForStep(steps[cdCharged++].verified);
    if (!add) continue;
    S.energy.level = Math.min(100, S.energy.level + add);
    S.energy.at = Date.now();
    const pop = $('#cdPop');
    pop.textContent = `+${add}%`;
    pop.classList.remove('go');
    void pop.offsetWidth; // restart the animation
    pop.classList.add('go');
    $('#cdBatChip').classList.add('charging');
    haptics.buzz(30);
  }
  setMiniBat('#cdBatFill', '#cdBatText', S.energy.level);
}
function startCooldown() {
  S.matchModal.hide();
  const v = S.vision;
  v.mode = 'cooldown';
  if (!v.running) v.start();
  $('#cooldownView').hidden = false;
  $('#cdLive').hidden = false;
  $('#cdDone').hidden = true;
  cdKey = '';
  cdCharged = 0;
  S.cdEnergyBefore = S.energy?.level ?? null;
  setMiniBat('#cdBatFill', '#cdBatText', S.energy?.level);
  $('#cdBatChip').classList.remove('charging');
  S.routine = new CooldownRoutine({
    vision: v,
    steps: buildSteps(S.settings.breakLength),
    blinkOpen: S.profile.blinkOpen,
    haptic: (p) => haptics.buzz(p),
    onStep: (c) => {
      const [title, text] = stepText(c.id, c.target, lang());
      $('#cdTitle').textContent = title;
      $('#cdText').textContent = text;
      $('#cdText').lang = lang() === 'hi' ? 'hi' : 'en';
      $('#cdStep').textContent = `Step ${c.index + 1} of ${c.total}`;
      speak(text, lang(), S.settings.voice);
    },
    onUpdate: renderCdUpdate,
    onDone: onCooldownDone,
  });
  S.routine.start();
  const canvas = $('#cdCanvas');
  const draw = () => {
    if ($('#cooldownView').hidden || !S.routine) return;
    sizeCanvas(canvas);
    S.vision.drawPreview(canvas, { hud: { ...hudOpts(), scan: false, distTag: false } });
    cdRaf = requestAnimationFrame(draw);
  };
  cancelAnimationFrame(cdRaf);
  draw();
}
ACTIONS.startCooldown = () => startCooldown();
ACTIONS.cdSkip = () => S.routine?.skip();
ACTIONS.cdSelf = () => S.routine?.selfReport();

function renderCdUpdate(c) {
  if (S.routine) chargeSteps(S.routine.results);
  const left = Math.max(0, Math.ceil(c.target - c.progress));
  const key = `${c.index}|${c.phase}|${c.id === 'far' ? left : c.progress}|${c.away}|${c.face}|${c.state}|${c.allowSelf}`;
  if (key === cdKey) return;
  cdKey = key;
  let inner;
  let status;
  let ok = c.face;
  if (c.phase === 'ready') {
    inner = `<i class="bi ${c.icon}" aria-hidden="true"></i><span>Get ready</span>`;
    status = c.face ? 'Camera ready' : 'Face the screen';
  } else if (c.id === 'far') {
    inner = `<b>${left}</b><span>seconds left</span>`;
    status = c.away ? 'Looking away ✓' : 'Look away';
    ok = c.away;
  } else if (c.id === 'neck') {
    inner = `<b>${c.progress}/${c.target}</b><span>neck resets</span>`;
    status = c.state === 'out' ? 'Now look back' : 'Look up';
    ok = true;
  } else {
    inner = `<b>${c.progress}/${c.target}</b><span>slow blinks</span>`;
    status = c.face ? 'Counting blinks' : 'Face the screen';
  }
  const frac = c.phase === 'ready' ? 0 : c.progress / c.target;
  const color = c.id === 'far' && c.phase === 'active' && !c.away ? '#ff7a50' : '#3ccfe0';
  const small = window.innerHeight < 520;
  $('#cdRing').innerHTML = progressRing(frac, { size: small ? 160 : 220, stroke: small ? 11 : 14, color, inner });
  const cam = $('#cdCam');
  cam.textContent = status;
  cam.className = `cam-status ${ok ? 'ok' : 'warn'}`;
  $('#cdSelfBtn').disabled = !c.allowSelf;
}

function onCooldownDone(res) {
  cancelAnimationFrame(cdRaf);
  const ss = S.session;
  S.routine = null;
  if (!ss) return;
  res.afterMatch = ss.matches.length;
  ss.breaks.push(res);
  if (!res.skipped) ss.matchesSinceBreak = 0;
  S.vision.mode = 'idle';
  chargeSteps(res.steps);
  const allDone = res.steps.length > 0 && res.steps.every((st) => st.verified === 'camera' || st.verified === 'self');
  if (allDone && S.energy) S.energy.level = Math.min(100, S.energy.level + ENERGY.fullBonus);
  res.energyBefore = round(S.cdEnergyBefore, 1);
  res.energyAfter = round(S.energy?.level, 1);
  res.charge = res.energyBefore != null && res.energyAfter != null ? round(res.energyAfter - res.energyBefore, 1) : 0;
  res.xp = (res.skipped ? 0 : XP.cooldown) + res.steps.reduce((a, st) => a + (st.verified === 'camera' ? XP.stepCamera : st.verified === 'self' ? XP.stepSelf : 0), 0);
  setMiniBat('#cdBatFill', '#cdBatText', S.energy?.level);
  saveEnergy();
  $('#cdLive').hidden = true;
  $('#cdDone').hidden = false;
  $('#cdDoneTitle').textContent = res.skipped ? 'Break skipped' : 'Recharged';
  setBattery($('#cdDoneBat'), res.energyAfter ?? 0, { charging: res.charge > 0 });
  $('#cdGains').innerHTML = `<span class="gain-chip${res.charge > 0 ? ' cool' : ''}"><i class="bi bi-battery-charging" aria-hidden="true"></i> ${pct0(res.energyBefore)} → ${pct0(res.energyAfter)}${res.charge > 0 ? ` · +${Math.round(res.charge)}%` : ''}</span>
    ${res.xp ? `<span class="gain-chip xp"><i class="bi bi-star-fill" aria-hidden="true"></i> +${res.xp} XP</span>` : ''}`;
  if (!res.skipped) setTimeout(() => confetti({ count: 90 }), 200);
  $('#cdStep').textContent = res.skipped ? 'Skipped' : 'Done';
  const badge = { camera: ['text-bg-info', 'Checked by camera'], self: ['text-bg-secondary', 'You reported it'], skipped: ['text-bg-warning', 'Skipped'] };
  $('#cdDoneList').innerHTML = res.steps
    .map((s) => {
      const [cls, label] = badge[s.verified] || badge.skipped;
      return `<li class="list-group-item d-flex justify-content-between align-items-center"><span>${esc(stepText(s.id, s.target, 'en')[0])}</span><span class="badge ${cls}">${label}</span></li>`;
    })
    .join('');
  if (!res.skipped) speak(phrases(lang()).done, lang(), S.settings.voice);
}

// ---------- live HUD and frame-rate governor ----------
let hudTimer = 0;
let govAt = 0;
let hudLastT = 0;
function startHud() {
  stopHud();
  hudTimer = setInterval(tickHud, 250);
}
function stopHud() {
  clearInterval(hudTimer);
}
function setLive(sel, text, warn = false) {
  const el = $(sel);
  el.textContent = text;
  el.classList.toggle('w', !!warn);
}
function tickHud() {
  const g = S.game;
  const v = S.vision;
  const e = S.engine;
  if (!g || !v || !S.session) return;
  $('#hudTime').textContent = g.phase === 'play' ? fmtClock(g.timeLeft()) : g.phase === 'countdown' ? 'Ready' : '0:00';
  $('#hudHits').textContent = g.hits;
  const lastRt = e?.live.rt[e.live.rt.length - 1];
  $('#hudRt').textContent = lastRt ? `${Math.round(lastRt)} ms` : '–';
  const fps = g.currentFps();
  $('#hudFps').textContent = fps ? `${Math.round(fps)} fps` : '– fps';

  const L = e?.m ? e.liveReadings() : null;
  const th = effectiveThresholds(S.settings);
  const floor = Math.max(th.blinkMin, th.blinkRatio * (S.profile.blinkBaseline || 15));
  const w = {
    blink: L?.blinkPerMin != null && L.blinkPerMin < floor,
    near: L?.distanceCm != null && L.distanceCm < th.minDistanceCm,
    neck: L?.neckDeg != null && L.neckDeg > th.neckDeg,
    rt: L?.rtDriftPct != null && L.rtDriftPct > th.rtDriftPct,
    closure: L?.closurePct != null && L.closurePct > th.closurePct,
    dark: L?.luma != null && L.luma < th.darkLuma,
  };
  if (S.settings.livePanel) {
    setLive('#lpBlink', fmt(L?.blinkPerMin, 0), w.blink);
    setLive('#lpDist', fmt(L?.distanceCm, 0), w.near);
    setLive('#lpNeck', fmt(L?.neckDeg, 0, '°'), w.neck);
    setLive('#lpRt', L?.rtMs ? `${Math.round(L.rtMs)}` : '–', w.rt);
    setLive('#lpClose', fmt(L?.closurePct, 0, '%'), w.closure);
    setLive('#lpLight', L?.luma == null ? '–' : w.dark ? 'Dim' : 'OK', w.dark);
    setLive('#lpDet', fmt(v.stats.fps, 0));
  }
  const msgs = [];
  if (v.errors >= 10) msgs.push('tracking failed');
  else if (L && !L.face && g.phase === 'play') msgs.push('face not in view');
  if (w.near) msgs.push('too close');
  if (w.neck) msgs.push('chin up');
  if (w.blink) msgs.push('blink more');
  if (w.rt) msgs.push('slowing down');
  $('#hudChipText').innerHTML = msgs.length ? `<span class="w">${esc(msgs[0])}</span>` : 'watching';

  // Player Battery: drains with play, faster for each warning the camera sees right now.
  const tNow = performance.now();
  const dt = hudLastT ? Math.min(1000, tNow - hudLastT) : 0;
  hudLastT = tNow;
  if (g.phase === 'play' && S.energy) {
    const warns = ['blink', 'near', 'neck', 'rt', 'closure'].filter((k) => w[k]).length;
    S.energy.level = drain(S.energy.level, dt, warns);
    S.energy.at = Date.now();
  }
  setMiniBat('#hudBatFill', '#hudBat', S.energy?.level);
  $('#hudBatPill').classList.toggle('draining', g.phase === 'play');
  $('#hudChip').classList.toggle('warn', msgs.length > 0);

  // Governor: if the game drops frames, check the camera less often; recover when it is smooth again.
  const now = performance.now();
  if (g.phase === 'play' && now - govAt > 2000) {
    govAt = now;
    const max = S.settings.targetDetectFps;
    if (fps && g.refresh) {
      if (fps < g.refresh * 0.85 && v.targetFps > 8) v.targetFps = Math.max(8, v.targetFps - 2);
      else if (fps > g.refresh * 0.95 && v.targetFps < max) v.targetFps = Math.min(max, v.targetFps + 1);
    }
  }
}

async function endSession() {
  const ss = S.session;
  if (!ss) return;
  S.session = null;
  S.game.stop();
  S.routine?.stop();
  S.routine = null;
  stopHud();
  cancelAnimationFrame(cdRaf);
  S.unsubPlay?.();
  S.unsubPlay = null;
  S.engine = null;
  S.matchModal.hide();
  closePlayView();
  releaseVision();
  S.sensors.stop();
  try {
    await S.wake?.release();
  } catch {
    /* ignore */
  }
  S.wake = null;
  await leaveGameMode();
  await saveEnergy();
  if (!ss.matches.length) {
    location.hash = '#/play';
    toast('Session ended. No full match was played, so nothing was saved.');
    return;
  }
  ss.endedAt = Date.now();
  ss.battery.end = await batteryLevel();
  ss.summary = summarizeSession(ss);
  ss.plan = nextBreakPlan(ss.lastEval, S.settings);
  ss.report = { lang: lang(), text: writeReport(factsFromSession(ss, S.profile, S.settings), lang()), by: 'template' };
  delete ss.lastEval;
  delete ss.matchesSinceBreak;
  delete ss.matchEnergy0;
  ss.energy = { start: ss.energy?.start ?? null, end: round(S.energy?.level, 1) };
  ss.xp = xpForSession(ss);
  const before = refreshProgress();
  S.sessions.push(ss);
  if (S.sessions.length > 300) S.sessions.splice(0, S.sessions.length - 300);
  await saveSessions();
  const first = ss.matches[0]?.rtMean;
  if (first && !ss.simulated) {
    S.profile.rtBaseline = S.profile.rtBaseline ? Math.round(0.7 * S.profile.rtBaseline + 0.3 * first) : Math.round(first);
    await saveProfile();
  }
  const after = refreshProgress();
  S.profile.badges = earnedMap(after);
  await saveProfile();
  location.hash = `#/report/${ss.id}`;
  setTimeout(() => celebrate(progressGains(before, after)), 450);
}

// ---------- readiness test ----------
function pvtCard(r) {
  const label = readinessLabel(r.score);
  const advice = r.score >= 55 ? 'Good to play. Keep sessions sensible.' : r.score >= 35 ? 'A little slow today. Take breaks more often.' : 'You look tired. Keep sessions short today and rest first if you can.';
  return `<div class="card"><div class="card-body">
    <div class="d-flex gap-3 align-items-center">
      ${ring(r.score, { size: 96, stroke: 9, label: 'Readiness', color: r.score < 35 ? '#ff7a50' : '#3ccfe0' })}
      <div class="flex-fill">
        <div class="eyebrow">Readiness · ${esc(fmtDate(r.at, { hour: 'numeric', minute: '2-digit' }))}</div>
        <div class="fs-4 fw-semibold">${label}</div>
        <div class="small">${r.vsUsual != null ? `${signed(r.vsUsual)}% speed vs your usual` : '<span class="text-secondary">Take it on 3 mornings to see your usual.</span>'}</div>
      </div>
    </div>
    <div class="row g-2 mt-1 text-center small">
      <div class="col-4"><div class="mini-stat"><b>${fmt(r.medianRT, 0)}</b><span>median ms</span></div></div>
      <div class="col-4"><div class="mini-stat"><b>${r.lapses}</b><span>slow (≥355 ms)</span></div></div>
      <div class="col-4"><div class="mini-stat"><b>${r.falseStarts}</b><span>too early</span></div></div>
    </div>
    <p class="small mt-2 mb-0">${advice} <span class="text-secondary">A wellness hint, not a diagnosis.</span></p>
    ${r.energySet != null ? `<p class="small mt-2 mb-0"><span class="gain-chip cool"><i class="bi bi-battery-charging" aria-hidden="true"></i> Player battery set to ${pct0(r.energySet)} for today</span></p>` : ''}
  </div></div>`;
}
function renderTest() {
  $('#testResult').innerHTML = S.lastPvt ? pvtCard(S.lastPvt) : '';
  const hist = [...S.readiness].reverse().slice(0, 12);
  $('#testHistory').innerHTML = hist.length
    ? hist.map((r) => `<div class="list-group-item d-flex justify-content-between align-items-center">
        <span><b>${r.score}</b> <span class="small text-secondary">· ${esc(readinessLabel(r.score))}</span></span>
        <span class="small text-secondary">${esc(fmtDate(r.at))} · ${fmt(r.medianRT, 0)} ms · ${r.durationS === 180 ? '3 min' : '60 s'}</span></div>`).join('')
    : '<div class="list-group-item small text-secondary">No tests yet.</div>';
}
ACTIONS.pvtStart = async () => {
  const secs = Number($('input[name=pvtLen]:checked')?.value || 60);
  $('#pvtView').hidden = false;
  document.body.classList.add('overlay-open');
  $('#pvtLeft').textContent = fmtClock(secs * 1000);
  S.wake = await keepAwake();
  S.pvt = new PVTRunner({
    area: $('#pvtArea'), counter: $('#pvtCounter'), hint: $('#pvtHint'), seconds: secs, haptic: (p) => haptics.buzz(p),
    onTick: (ms) => ($('#pvtLeft').textContent = fmtClock(ms)),
    onDone: (r) => finishPvt(r),
  });
  S.pvt.start();
};
async function closePvt() {
  $('#pvtView').hidden = true;
  document.body.classList.remove('overlay-open');
  try {
    await S.wake?.release();
  } catch {
    /* ignore */
  }
  S.wake = null;
  S.pvt = null;
}
async function finishPvt(r) {
  await closePvt();
  if (r.trials < 3) {
    toast('Too few taps to score. Try again and tap each time the counter starts.', 'warn');
    return;
  }
  r.at = Date.now();
  r.vsUsual = vsUsual(r, S.readiness);
  const before = refreshProgress();
  // Before any play today, the test sets today's starting charge.
  if (!S.sessions.some((s) => sameDay(s.startedAt, r.at))) {
    S.energy = energyNow(null, { now: r.at, readinessToday: r.score });
    r.energySet = S.energy.level;
    await saveEnergy();
  }
  S.readiness.push(r);
  if (S.readiness.length > 400) S.readiness.splice(0, S.readiness.length - 400);
  guard.reactionLabel(r.medianRT); // after a watched session, teaches StrainNet how tired the player really was
  await saveReadiness();
  S.lastPvt = r;
  renderTest();
  haptics.buzz([40, 40, 80]);
  const after = refreshProgress();
  S.profile.badges = earnedMap(after);
  await saveProfile();
  celebrate(progressGains(before, after));
}
ACTIONS.pvtCancel = async () => {
  S.pvt?.cancel();
  await closePvt();
};

// ---------- reports ----------
// The check-up card on Home and Reports: when the last one was, and the area most at risk.
async function checkupTeaser(sel) {
  const el = $(sel);
  if (!el) return;
  const t = await checkup.teaser();
  el.querySelector('.checkup-teaser-text').textContent = t.text;
  el.querySelector('.checkup-teaser-sub').textContent = t.sub;
}

function renderReports() {
  checkupTeaser('#reportsCheckup');
  const wk = weeklySummary(S.sessions, S.readiness);
  const recent = S.sessions.slice(-10);
  $('#weekly').innerHTML = `<div class="card"><div class="card-body">
    <div class="d-flex justify-content-between align-items-start gap-2">
      <div><div class="eyebrow">This week</div><div class="small text-secondary">${esc(fmtDate(wk.from, { day: 'numeric', month: 'short' }))} – ${esc(fmtDate(wk.to, { day: 'numeric', month: 'short' }))}</div></div>
      <button type="button" class="btn btn-sm btn-outline-info" data-action="shareWeekly"><i class="bi bi-share" aria-hidden="true"></i> Share card</button>
    </div>
    <div class="row g-2 mt-1">
      ${stat('bi-controller', wk.sessions, `sessions · ${fmt(wk.minutes, 0)} min`)}
      ${stat('bi-hourglass-split', wk.breaks, `cooldowns · ${wk.stepsCamera}/${wk.stepsTotal} camera-checked`)}
      ${stat('bi-eye', fmt(wk.blinkPerMin, 0), 'blinks a minute, average')}
      ${stat('bi-rulers', fmt(wk.distanceCm, 0, ' cm'), 'average distance')}
      ${stat('bi-person-standing', fmt(wk.neckDeg, 0, '°'), 'average neck bend')}
      ${stat('bi-lightning-charge', fmt(wk.readiness, 0), 'average readiness')}
    </div>
    ${wk.lateSessions ? `<p class="small mt-2 mb-0"><i class="bi bi-moon-stars text-info" aria-hidden="true"></i> ${wk.lateSessions} late-night ${wk.lateSessions === 1 ? 'session' : 'sessions'} (after 11 pm)</p>` : ''}
    <div class="mt-3"><div class="small text-secondary mb-1">Blinks a minute by session</div>${spark(recent.map((s) => s.summary?.blinkPerMin ?? null), { label: 'Blinks a minute by session', empty: 'Play two sessions to see a trend.' })}</div>
  </div></div>`;
  const list = [...S.sessions].reverse();
  $('#sessionList').innerHTML = list.length
    ? list.map((s) => `<a class="card card-link" href="#/report/${esc(s.id)}"><div class="card-body py-2 d-flex align-items-center gap-3">
        <div class="flex-fill"><div class="fw-semibold">${esc(fmtDate(s.startedAt))}</div>
        <div class="small text-secondary">${s.summary.matches} ${s.summary.matches === 1 ? 'match' : 'matches'} · ${fmt(s.summary.minutes, 0)} min · ${s.summary.breaks} ${s.summary.breaks === 1 ? 'cooldown' : 'cooldowns'}${s.simulated ? ' · simulated' : ''}</div>
        ${s.summary.flags.length ? `<div class="mt-1">${pills(s.summary.flags)}</div>` : '<div class="mt-1"><span class="flag-pill ok">All clear</span></div>'}</div>
        <i class="bi bi-chevron-right" aria-hidden="true"></i></div></a>`).join('')
    : `<div class="card"><div class="card-body text-center py-4"><p class="mb-2">No sessions yet.</p><a href="#/play" class="btn btn-primary">Start playing</a></div></div>`;
}

// The session at a glance: one block per match (coloured by strain), one per cooldown,
// and the Player Battery as a line over them.
function timelineSvg(ss) {
  const items = [];
  ss.matches.forEach((m, i) => {
    items.push({ kind: 'match', m, w: Math.max(20, m.durationS || 30) });
    for (const b of ss.breaks.filter((x) => x.afterMatch === i + 1)) items.push({ kind: 'break', b, w: 24 });
  });
  if (!items.length) return '';
  const W = 340;
  const top = 16;
  const bot = 80;
  const stripY = 92;
  const stripH = 18;
  const gap = 4;
  const total = items.reduce((a, it) => a + it.w, 0) + gap * (items.length - 1);
  const sx = (W - 16) / total;
  const yOf = (lv) => top + (1 - Math.max(0, Math.min(100, lv)) / 100) * (bot - top);
  const pts = [];
  const blocks = [];
  let x = 8;
  for (const it of items) {
    const w = it.w * sx;
    if (it.kind === 'match') {
      const m = it.m;
      const warn = (m.flags || []).filter((k) => k !== 'dark').length;
      const col = !warn ? '#3ccfe0' : (m.strain ?? 0) >= 50 ? '#ff7a50' : '#ffc35a';
      blocks.push(`<rect x="${x.toFixed(1)}" y="${stripY}" width="${w.toFixed(1)}" height="${stripH}" rx="4" fill="${col}"/>
        <text x="${(x + w / 2).toFixed(1)}" y="${stripY + stripH + 13}" class="tl-lbl">M${m.index}</text>`);
      if (m.energyStart != null && m.energyEnd != null) pts.push([x, m.energyStart], [x + w, m.energyEnd]);
    } else {
      const b = it.b;
      blocks.push(`<rect x="${x.toFixed(1)}" y="${stripY}" width="${w.toFixed(1)}" height="${stripH}" rx="4" fill="url(#tlStripe)" stroke="${b.skipped ? '#2a4558' : '#3ccfe0'}"/>
        <text x="${(x + w / 2).toFixed(1)}" y="${stripY + stripH + 13}" class="tl-lbl">${b.skipped ? 'skip' : 'break'}</text>`);
      if (b.energyBefore != null && b.energyAfter != null) pts.push([x, b.energyBefore], [x + w, b.energyAfter]);
    }
    x += w + gap;
  }
  let line = '';
  if (pts.length >= 2) {
    const d = pts.map(([px, lv], k) => `${k ? 'L' : 'M'}${px.toFixed(1)} ${yOf(lv).toFixed(1)}`).join(' ');
    const area = `${d} L${pts[pts.length - 1][0].toFixed(1)} ${bot} L${pts[0][0].toFixed(1)} ${bot} Z`;
    const [fx, fl] = pts[0];
    const [lx, ll] = pts[pts.length - 1];
    line = `<path d="${area}" fill="url(#tlFill)"/>
      <path d="${d}" fill="none" stroke="#8af0f8" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="${fx.toFixed(1)}" cy="${yOf(fl).toFixed(1)}" r="3.5" fill="#8af0f8"/>
      <circle cx="${lx.toFixed(1)}" cy="${yOf(ll).toFixed(1)}" r="3.5" fill="#8af0f8"/>
      <text x="${(fx + 2).toFixed(1)}" y="${(yOf(fl) - 7).toFixed(1)}" class="tl-val" text-anchor="start">${Math.round(fl)}%</text>
      <text x="${(lx - 2).toFixed(1)}" y="${(yOf(ll) - 7).toFixed(1)}" class="tl-val" text-anchor="end">${Math.round(ll)}%</text>`;
  }
  const label = `Session timeline: ${ss.matches.length} matches and ${ss.breaks.length} breaks.${pts.length >= 2 ? ` Player battery from ${Math.round(pts[0][1])}% to ${Math.round(pts[pts.length - 1][1])}%.` : ''}`;
  return `<svg class="timeline" viewBox="0 0 ${W} 128" role="img" aria-label="${esc(label)}">
      <defs>
        <linearGradient id="tlFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3ccfe0" stop-opacity=".35"/><stop offset="1" stop-color="#3ccfe0" stop-opacity="0"/></linearGradient>
        <pattern id="tlStripe" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="rgba(60,207,224,.12)"/><rect width="3" height="6" fill="rgba(60,207,224,.4)"/></pattern>
      </defs>
      <line x1="8" x2="${W - 8}" y1="${top}" y2="${top}" class="tl-grid"/><line x1="8" x2="${W - 8}" y1="${bot}" y2="${bot}" class="tl-grid"/>
      ${line}${blocks.join('')}
    </svg>
    ${pts.length < 2 ? '<p class="small text-secondary mb-0">The Player Battery wasn’t tracked in this session.</p>' : ''}
    <div class="tl-legend"><span><i style="background:#3ccfe0"></i>clean</span><span><i style="background:#ffc35a"></i>some strain</span><span><i style="background:#ff7a50"></i>high strain</span><span><i class="stripe"></i>cooldown</span><span><i class="line"></i>battery</span></div>`;
}

function renderReport(id) {
  const ss = S.sessions.find((s) => s.id === id);
  if (!ss) {
    $('#reportBody').innerHTML = '<p class="mt-3">This report doesn’t exist any more.</p>';
    return;
  }
  const s = ss.summary;
  const L = S.reportLang || ss.report?.lang || lang();
  S.reportLang = L;
  const facts = factsFromSession(ss, S.profile, S.settings);
  const text = ss.report?.lang === L && ss.report?.text ? ss.report.text : writeReport(facts, L);
  const byAi = ss.report?.lang === L && ss.report?.by && ss.report.by !== 'template';
  const f = (k) => s.flags.includes(k);
  const ms = ss.matches;
  const steps = ss.breaks.flatMap((b) => b.steps.map((st) => ({ ...st, after: b.afterMatch, skipped: b.skipped })));
  const vlabel = { camera: '<span class="badge text-bg-info">camera</span>', self: '<span class="badge text-bg-secondary">self-reported</span>', skipped: '<span class="badge text-bg-warning">skipped</span>' };
  const bat = ss.battery?.start && ss.battery?.end ? `${ss.battery.start.level}% → ${ss.battery.end.level}%${ss.battery.end.charging ? ' (charging)' : ''}` : 'not available';
  $('#reportBody').innerHTML = `
    <div class="d-flex justify-content-between align-items-center mb-2">
      <h1 class="h3 mb-0">${esc(fmtDate(ss.startedAt, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</h1>
      ${ss.simulated ? '<span class="badge text-bg-warning">Simulated signals</span>' : ''}
    </div>
    <div class="d-flex flex-wrap gap-2 mb-3">
      ${ss.energy?.start != null && ss.energy?.end != null ? `<span class="gain-chip"><i class="bi bi-battery-half" aria-hidden="true"></i> Battery ${pct0(ss.energy.start)} → ${pct0(ss.energy.end)}</span>` : ''}
      <span class="gain-chip xp"><i class="bi bi-star-fill" aria-hidden="true"></i> +${ss.xp ?? xpForSession(ss)} XP</span>
      ${s.flags.length ? '' : '<span class="gain-chip cool"><i class="bi bi-stars" aria-hidden="true"></i> All clear</span>'}
    </div>
    <div class="coach">
      <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
        <span class="eyebrow"><i class="bi bi-chat-square-text" aria-hidden="true"></i> Coach</span>
        <div class="btn-group btn-group-sm lang-chips" role="group" aria-label="Report language">
          ${Object.entries(LANGS).map(([k, l]) => `<button type="button" class="btn ${k === L ? 'btn-primary' : 'btn-outline-info'}" data-action="reportLang" data-lang="${k}" data-id="${esc(id)}" aria-pressed="${k === L}">${l}</button>`).join('')}
        </div>
      </div>
      <p id="coachText" lang="${L === 'hi' ? 'hi' : 'en'}">${esc(text)}</p>
      <div class="d-flex gap-2 flex-wrap mt-2">
        <button type="button" class="btn btn-sm btn-outline-info" data-action="readReport"><i class="bi bi-volume-up" aria-hidden="true"></i> Read aloud</button>
        ${S.settings.aiCoach ? `<button type="button" class="btn btn-sm btn-outline-info" data-action="aiReport" data-id="${esc(id)}"><i class="bi bi-stars" aria-hidden="true"></i> Rewrite with on-device AI</button>` : ''}
      </div>
      <p class="small text-secondary mt-2 mb-0" id="coachBy">${byAi ? `Rewritten on this phone by ${esc(modelLabel(ss.report.by))}. Check it against the numbers below.` : 'Written on this phone from your numbers. No internet needed.'}</p>
    </div>
    <h2 class="section-title">Session timeline</h2>
    <div class="card"><div class="card-body">${timelineSvg(ss)}</div></div>
    <h2 class="section-title">Numbers</h2>
    <div class="row g-2">
      ${stat('bi-eye', fmt(s.blinkPerMin, 0), `blinks a minute (relaxed: ${S.profile.blinkBaseline || 15})`, f('blink'))}
      ${stat('bi-rulers', fmt(s.distanceCm, 0, ' cm'), `from the screen · ${fmt(s.nearPct, 0, '%')} too close`, f('near'))}
      ${stat('bi-person-standing', fmt(s.neckDeg, 0, '°'), `neck bend · ${fmt(s.neckHighPct, 0, '%')} over limit`, f('neck'))}
      ${stat('bi-lightning', s.rtFirst ? `${fmt(s.rtFirst, 0)}→${fmt(s.rtLast, 0)}` : '–', 'reaction ms, first → last match', f('reaction'))}
      ${stat('bi-hourglass-split', s.breaks, `cooldowns · ${s.stepsCamera}/${s.stepsTotal} steps camera-checked`)}
      ${stat('bi-bullseye', fmt(s.accuracy, 0, '%'), `accuracy · ${s.matches} ${s.matches === 1 ? 'match' : 'matches'}`)}
    </div>
    <h2 class="section-title">Trends by match</h2>
    <div class="card"><div class="card-body">
      <div class="small text-secondary mb-1">Reaction time (ms)</div>${spark(ms.map((m) => m.rtMean), { color: '#ff7a50', label: 'Reaction time by match' })}
      <div class="small text-secondary mt-3 mb-1">Blinks a minute</div>${spark(ms.map((m) => m.blinkPerMin), { label: 'Blinks a minute by match' })}
    </div></div>
    <h2 class="section-title">Matches</h2>
    <div class="card"><div class="table-responsive"><table class="table tbl mb-0">
      <thead><tr><th scope="col">#</th><th scope="col">Reaction</th><th scope="col">Blinks</th><th scope="col">Dist.</th><th scope="col">Neck</th><th scope="col">Flags</th></tr></thead>
      <tbody>${ms.map((m) => `<tr><td>${m.index}</td><td>${fmt(m.rtMean, 0)}</td><td>${fmt(m.blinkPerMin, 0)}</td><td>${fmt(m.distanceCm, 0)}</td><td>${fmt(m.neckDeg, 0, '°')}</td><td>${m.flags.length ? esc(m.flags.map((k) => FLAG_LABEL[k] || k).join(', ')) : '–'}</td></tr>`).join('')}</tbody>
    </table></div></div>
    <h2 class="section-title">Cooldowns</h2>
    ${steps.length
      ? `<ul class="list-group">${steps.map((st) => `<li class="list-group-item d-flex justify-content-between align-items-center"><span>${esc(stepText(st.id, st.target, 'en')[0])} <span class="small text-secondary">· after match ${st.after}</span></span>${vlabel[st.verified] || ''}</li>`).join('')}</ul>`
      : '<p class="small text-secondary">No cooldowns in this session.</p>'}
    <h2 class="section-title">Under the hood</h2>
    <div class="card"><div class="card-body small">
      <div class="d-flex justify-content-between"><span>Signals</span><span>${ss.simulated ? 'Simulated' : `Front camera · model on the ${ss.delegate === 'GPU' ? 'graphics chip' : 'processor'}`}</span></div>
      <div class="d-flex justify-content-between"><span>Camera checks a second</span><span>${fmt(s.detectFps, 1)}</span></div>
      <div class="d-flex justify-content-between"><span>Game frame rate</span><span>${fmt(s.gameFps, 0, ' fps')}</span></div>
      <div class="d-flex justify-content-between"><span>Battery</span><span>${esc(bat)}</span></div>
      <div class="d-flex justify-content-between"><span>Camera frames stored</span><span>0</span></div>
    </div></div>
    <button type="button" class="btn btn-outline-danger btn-sm mt-3" data-action="deleteSession" data-id="${esc(id)}"><i class="bi bi-trash3" aria-hidden="true"></i> Delete this session</button>`;
}
const modelLabel = (id) => AI_MODELS.find((m) => m.id === id)?.label || id;

ACTIONS.reportLang = (el) => {
  S.reportLang = el.dataset.lang;
  renderReport(el.dataset.id);
};
ACTIONS.readReport = () => speak($('#coachText').textContent, S.reportLang || lang(), true);
ACTIONS.deleteSession = async (el) => {
  const ok = await confirmDialog({ title: 'Delete this session?', body: 'Its numbers and report are removed from this phone. This can’t be undone.', ok: 'Delete', danger: true });
  if (!ok) return;
  S.sessions = S.sessions.filter((s) => s.id !== el.dataset.id);
  await saveSessions();
  location.hash = '#/reports';
  toast('Session deleted.');
};
ACTIONS.aiReport = async (btn) => {
  const ss = S.sessions.find((s) => s.id === btn.dataset.id);
  if (!ss) return;
  if (!aiSupported()) return toast(`${BROWSER} has no WebGPU, so the AI coach can’t run here. The built-in report still works.`, 'warn');
  if (!aiIsLoaded(S.settings.aiModel)) {
    const ok = await confirmDialog({
      title: 'Load the language model?',
      body: `<p>${esc(modelLabel(S.settings.aiModel))} runs on this phone. If it isn’t stored yet, it downloads once: several hundred megabytes or more. Use Wi-Fi.</p><p class="mb-0">Only the session’s numbers go into the model, and nothing leaves the phone.</p>`,
      ok: 'Load model',
    });
    if (!ok) return;
  }
  const L = S.reportLang || lang();
  const by = $('#coachBy');
  btn.disabled = true;
  by.textContent = 'Loading the model on this phone…';
  try {
    const text = await aiRewrite(factsFromSession(ss, S.profile, S.settings), L, S.settings.aiModel, (p) => (by.textContent = p.text || 'Loading…'));
    if (!text) throw new Error('the model returned nothing');
    ss.report = { lang: L, text, by: S.settings.aiModel };
    await saveSessions();
    $('#coachText').textContent = text;
    by.textContent = `Rewritten on this phone by ${modelLabel(S.settings.aiModel)}. Check it against the numbers below.`;
  } catch (err) {
    console.warn(err);
    by.textContent = `The AI coach couldn’t run (${err.message}). The built-in report is shown.`;
  } finally {
    btn.disabled = false;
  }
};

async function weeklyCardBlob(wk) {
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1350;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 1350);
  g.addColorStop(0, '#16293a');
  g.addColorStop(1, '#0b151d');
  x.fillStyle = g;
  x.fillRect(0, 0, 1080, 1350);
  x.lineWidth = 16;
  x.strokeStyle = '#3ccfe0';
  x.beginPath();
  x.arc(150, 160, 60, 0, Math.PI * 2);
  x.stroke();
  x.fillStyle = '#ff7a50';
  x.beginPath();
  x.arc(150, 160, 18, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = '#eef3f5';
  x.font = '600 72px Oswald, "Arial Narrow", sans-serif';
  x.fillText('My healthy-gaming week', 240, 150);
  const who = S.settings.family.enabled && S.settings.family.childName ? S.settings.family.childName : S.profile.name;
  x.font = '400 36px Rubik, system-ui, sans-serif';
  x.fillStyle = '#b7c8d0';
  x.fillText(`${who ? `${who} · ` : ''}${fmtDate(wk.from, { day: 'numeric', month: 'short' })} – ${fmtDate(wk.to, { day: 'numeric', month: 'short' })}`, 240, 205);
  const cells = [
    [String(wk.sessions), 'sessions'], [fmt(wk.minutes, 0), 'minutes played'],
    [String(wk.breaks), 'cooldowns taken'], [`${wk.stepsCamera}/${wk.stepsTotal}`, 'steps checked by camera'],
    [fmt(wk.blinkPerMin, 0), 'blinks a minute'], [fmt(wk.distanceCm, 0, ' cm'), 'from the screen'],
    [fmt(wk.neckDeg, 0, '°'), 'neck bend'], [fmt(wk.readiness, 0), 'morning readiness'],
  ];
  cells.forEach(([v, l], i) => {
    const cx = 90 + (i % 2) * 480;
    const cy = 320 + Math.floor(i / 2) * 230;
    x.fillStyle = 'rgba(60,207,224,0.08)';
    x.strokeStyle = '#2a4558';
    x.lineWidth = 3;
    x.beginPath();
    x.roundRect(cx, cy, 420, 190, 28);
    x.fill();
    x.stroke();
    x.fillStyle = '#eef3f5';
    x.font = '600 84px Oswald, "Arial Narrow", sans-serif';
    x.fillText(v, cx + 36, cy + 105);
    x.fillStyle = '#b7c8d0';
    x.font = '400 32px Rubik, system-ui, sans-serif';
    x.fillText(l, cx + 36, cy + 155);
  });
  x.fillStyle = '#3ccfe0';
  x.font = '500 30px Rubik, system-ui, sans-serif';
  x.fillText('Measured on the phone by Cooldown. No photos or video.', 90, 1290);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
ACTIONS.shareWeekly = async () => {
  const wk = weeklySummary(S.sessions, S.readiness);
  if (!wk.sessions) return toast('Play a session this week first.', 'warn');
  const ok = await confirmDialog({
    title: 'Share your weekly card?',
    body: `<p>The card shows only this week’s totals and averages: ${wk.sessions} ${wk.sessions === 1 ? 'session' : 'sessions'}, ${fmt(wk.minutes, 0)} minutes, ${wk.breaks} cooldowns. No photos, video or match details.</p><p class="mb-0">You pick the app and the person in the next step.</p>`,
    ok: 'Create card',
  });
  if (!ok) return;
  const blob = await weeklyCardBlob(wk);
  const file = new File([blob], 'cooldown-week.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'My healthy-gaming week' });
    } catch {
      /* the player closed the share sheet */
    }
  } else {
    downloadBlob(blob, 'cooldown-week.png');
    toast('Card saved as an image.');
  }
};

// ---------- settings ----------
function fillSettings(root = document) {
  $$('[data-setting]', root).forEach((el) => {
    const v = getPath(S.settings, el.dataset.setting);
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.type === 'radio') el.checked = String(v) === el.value;
    else el.value = v ?? '';
  });
  $$('[data-profile]', root).forEach((el) => (el.value = S.profile[el.dataset.profile] ?? ''));
}
function renderSettings() {
  const sel = $('#sAiModel');
  if (!sel.options.length) sel.innerHTML = AI_MODELS.map((m) => `<option value="${m.id}">${esc(m.label)}</option>`).join('');
  fillSettings($('[data-screen=settings]'));
  $('#sFpsVal').textContent = `${S.settings.targetDetectFps} a second`;
  const fam = S.settings.family;
  $('#sFamilyState').textContent = fam.enabled ? `On${fam.childName ? ` for ${fam.childName}` : ''}${fam.pinHash ? ' · PIN set' : ''}` : 'Off';
  $('#sAiNote').textContent = aiSupported()
    ? `${BROWSER} supports WebGPU, so a small model can run on the phone’s graphics chip. The built-in coach is used when this is off.`
    : `${BROWSER} has no WebGPU, so the AI coach can’t run here. The built-in coach works everywhere.`;
  $('#sStorage').textContent = store.secure
    ? `Stored on this phone, encrypted: ${S.sessions.length} ${S.sessions.length === 1 ? 'session' : 'sessions'}, ${S.readiness.length} readiness ${S.readiness.length === 1 ? 'test' : 'tests'}.`
    : 'This page isn’t secure (no HTTPS), so nothing is saved after you close it.';
  $('#sVersion').textContent = `Cooldown ${APP_VERSION}`;
}
function renderFamily() {
  const locked = !!S.settings.family.pinHash && !S.familyUnlocked;
  $('#familyLocked').hidden = !locked;
  $('#familyForm').hidden = locked;
  fillSettings($('[data-screen=family]'));
  $('#fPin').value = '';
  $('#fPinIn').value = '';
}
ACTIONS.familyUnlock = async () => {
  if (!crypto.subtle) return toast('Family mode needs a secure (https) page.', 'warn');
  const pin = $('#fPinIn').value.trim();
  if ((await sha256(`cooldown:${pin}`)) === S.settings.family.pinHash) {
    S.familyUnlocked = true;
    renderFamily();
  } else toast('That PIN is wrong.', 'danger');
};
ACTIONS.familyPin = async () => {
  if (!crypto.subtle) return toast('Family mode needs a secure (https) page.', 'warn');
  const pin = $('#fPin').value.trim();
  if (!/^\d{4,6}$/.test(pin)) return toast('Use 4 to 6 digits.', 'warn');
  S.settings.family.pinHash = await sha256(`cooldown:${pin}`);
  await saveSettings();
  S.familyUnlocked = true;
  $('#fPin').value = '';
  toast('PIN saved. Family settings now need it.', 'ok');
};
ACTIONS.testVoice = () => speak(stepText('far', 20, lang())[1], lang(), true);
ACTIONS.aiDownload = async () => {
  if (!aiSupported()) return toast(`${BROWSER} has no WebGPU, so the AI coach can’t run here.`, 'warn');
  const ok = await confirmDialog({
    title: 'Download the language model?',
    body: `<p>${esc(modelLabel(S.settings.aiModel))}: several hundred megabytes or more, downloaded once and stored on this phone. Use Wi-Fi.</p><p class="mb-0">After that the coach runs on the phone with no internet.</p>`,
    ok: 'Download',
  });
  if (!ok) return;
  const bar = $('#aiProg');
  const txt = $('#aiProgText');
  bar.hidden = false;
  try {
    await aiLoad(S.settings.aiModel, (p) => {
      bar.firstElementChild.style.width = `${Math.round((p.progress || 0) * 100)}%`;
      txt.textContent = p.text || '';
    });
    bar.firstElementChild.style.width = '100%';
    txt.textContent = 'The model is ready on this phone.';
  } catch (err) {
    txt.textContent = `The model couldn’t load: ${err.message}`;
  }
};
ACTIONS.exportData = async () => {
  const data = {
    app: 'Cooldown', version: APP_VERSION, exportedAt: new Date().toISOString(),
    note: 'Numbers only. Cooldown never stores camera frames.',
    settings: { ...S.settings, family: { ...S.settings.family, pinHash: S.settings.family.pinHash ? '(set)' : '' } },
    profile: S.profile, sessions: S.sessions, readiness: S.readiness, body: S.body, postureCoach: await fit.data(),
  };
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `cooldown-data-${dayKey(Date.now())}.json`);
};
ACTIONS.deleteAll = async () => {
  const ok = await confirmDialog({
    title: 'Delete everything?',
    body: `This permanently deletes ${S.sessions.length} sessions, ${S.readiness.length} readiness tests, ${S.body.checks.length} Body Checks, your health check-ups, your posture checks and plan, your calibration and your settings from this phone${(await checkup.status()).connected ? ', and your Cooldown Care account with every check-up saved in it. To keep the account, disconnect this phone first, under Me' : ''}. It can’t be undone.`,
    ok: 'Delete everything',
    danger: true,
  });
  if (!ok) return;
  if (!(await checkup.forgetServer())) {
    const anyway = await confirmDialog({
      title: 'The server could not be reached',
      body: 'Your account on the website could not be deleted. You can still sign in there and delete it yourself. Delete everything on this phone anyway?',
      ok: 'Delete on this phone',
      danger: true,
    });
    if (!anyway) return;
  }
  fit.clearReminders();
  await store.clearAll();
  checkup.reset();
  location.hash = '#/welcome';
  location.reload();
};
ACTIONS.privacy = () =>
  confirmDialog({
    title: 'Privacy',
    body: `<ul class="mb-0 ps-3">
      <li>The front camera is read in memory, a few times a second, and each frame is dropped straight away. <b>No photo or video is stored or sent.</b></li>
      <li>The face model and the coach run on this phone. They work without an account.</li>
      <li>Only numbers are saved, such as blinks a minute, and they’re encrypted on the phone.</li>
      <li>Nothing leaves the phone unless you tap Share and pick where it goes, or <b>connect an account</b>. Then each new check-up’s numbers and your answers are saved in your account on the Cooldown Care website, with your phone’s model. Only doctors you give your share code to can see them. You can turn saving off, disconnect, or delete the account at any time.</li>
      <li>The posture coach reads your body the same way and keeps only angles. If you <b>ask an AI for a plan</b>, those angles and the answers you picked go to the AI service you chose, never a picture or your name. The app shows you exactly what it sends first.</li>
      <li>Export or delete everything in Settings.</li>
      <li>Cooldown is a wellness coach and screening aid, not a medical device.</li></ul>`,
    ok: 'Close',
    cancel: '',
  });

// ---------- frame-rate proof ----------
function proofTable(p) {
  const change = p.off.fps && p.on.fps ? round((100 * (p.on.fps - p.off.fps)) / p.off.fps, 1) : null;
  return `<div class="card mt-3"><div class="card-body">
    <div class="eyebrow mb-1">Result · ${esc(fmtDate(p.at))}${p.simulated ? ' · simulated signals' : ''}</div>
    <p class="fs-5 fw-semibold mb-2">Frame rate ${change == null ? 'not measured' : `changed by ${signed(change, 1)}%`}</p>
    <table class="table tbl mb-0"><thead><tr><th scope="col"></th><th scope="col">Camera off</th><th scope="col">Cooldown on</th></tr></thead><tbody>
      <tr><th scope="row">Game frame rate</th><td>${fmt(p.off.fps, 1)} fps</td><td>${fmt(p.on.fps, 1)} fps</td></tr>
      <tr><th scope="row">Slowest 5% of frames</th><td>${fmt(p.off.p95, 1)} ms</td><td>${fmt(p.on.p95, 1)} ms</td></tr>
      <tr><th scope="row">Camera checks a second</th><td>0</td><td>${fmt(p.on.detFps, 1)}</td></tr>
      <tr><th scope="row">Model time per check</th><td>–</td><td>${fmt(p.on.inferMs, 1)} ms</td></tr>
      <tr><th scope="row">Model runs on</th><td>–</td><td>${p.simulated ? 'Simulated' : p.on.delegate === 'GPU' ? 'Graphics chip' : 'Processor'}</td></tr>
    </tbody></table>
    <p class="small text-secondary mt-2 mb-0">Screen refresh about ${p.refresh} Hz. Close other apps for a fair test. Some phones cap web pages and apps built on them at 60 fps.</p>
  </div></div>`;
}
function renderProof() {
  $('#proofStatus').textContent = '';
  $('#proofResult').innerHTML = S.profile.lastProof ? proofTable(S.profile.lastProof) : '';
}
const runAuto = (secs, onStart) =>
  new Promise((resolve) => {
    S.proof.resolve = resolve;
    S.game.start(secs, { autoplay: true, countdown: 2, onStart, onEnd: resolve });
  });
ACTIONS.runProof = async (btn) => {
  if (S.session || S.proof) return;
  btn.disabled = true;
  enterGameMode();
  releaseVision();
  S.proof = { cancelled: false };
  openPlayView();
  const label = $('#benchLabel');
  let message = '';
  try {
    label.textContent = 'Getting ready…';
    await sleep(1200); // let fullscreen and rotation settle so they don't skew the first run
    label.textContent = 'Camera off · 10 seconds';
    const off = await runAuto(10);
    if (!off || S.proof.cancelled) throw new Error('cancelled');
    label.textContent = 'Starting the camera…';
    await ensureVision();
    await sleep(1500);
    if (S.proof.cancelled) throw new Error('cancelled');
    label.textContent = 'Cooldown watching · 10 seconds';
    let f0 = 0;
    let t0 = 0;
    const on = await runAuto(10, () => {
      f0 = S.vision.stats.frames;
      t0 = performance.now();
    });
    if (!on || S.proof.cancelled) throw new Error('cancelled');
    const detFps = (S.vision.stats.frames - f0) / ((performance.now() - t0) / 1000);
    S.profile.lastProof = {
      at: Date.now(), simulated: S.vision.simulated, refresh: S.game.refresh,
      off: { fps: round(off.fpsAvg, 1), p95: round(off.frameP95, 1) },
      on: { fps: round(on.fpsAvg, 1), p95: round(on.frameP95, 1), detFps: round(detFps, 1), inferMs: round(S.vision.stats.inferMs, 1), delegate: S.vision.delegate },
    };
    await saveProfile();
  } catch (err) {
    message = err.message === 'cancelled' ? 'Test stopped.' : cameraError(err);
  } finally {
    S.game.stop();
    releaseVision();
    S.proof = null;
    closePlayView();
    await leaveGameMode();
    btn.disabled = false;
    renderProof();
    $('#proofStatus').textContent = message;
  }
};
function cancelProof() {
  if (!S.proof) return;
  S.proof.cancelled = true;
  S.game.stop();
  S.proof.resolve?.(null);
}

// ---------- events ----------
function bindEvents() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = ACTIONS[el.dataset.action];
    if (!fn) return;
    e.preventDefault();
    Promise.resolve(fn(el, e)).catch((err) => {
      console.error(err);
      toast('Something went wrong. Try again.', 'danger');
    });
  });

  document.addEventListener('change', async (e) => {
    const el = e.target.closest('[data-setting]');
    if (el) {
      const path = el.dataset.setting;
      let v;
      if (el.type === 'checkbox') v = el.checked;
      else if (el.type === 'number' || el.type === 'range' || (el.type === 'radio' && /^\d+$/.test(el.value))) {
        v = Number(el.value);
        if (!Number.isFinite(v)) return fillSettings(el.closest('.screen') || document);
        if (el.min !== '') v = Math.max(Number(el.min), v);
        if (el.max !== '') v = Math.min(Number(el.max), v);
        el.value = v;
      } else v = el.value;
      setPath(S.settings, path, v);
      await saveSettings();
      if (path === 'simulate') {
        releaseVision();
        S.vision = null;
      }
      applySettings();
      if (S.route === 'settings') renderSettings();
      if (S.route === 'play') renderPlay();
      return;
    }
    const pe = e.target.closest('[data-profile]');
    if (pe) {
      S.profile[pe.dataset.profile] = pe.value.trim().slice(0, 30);
      await saveProfile();
    }
  });
  $('#sFps').addEventListener('input', (e) => ($('#sFpsVal').textContent = `${e.target.value} a second`));

  window.addEventListener('hashchange', route);
  window.addEventListener('resize', () => {
    if (S.pendingStart && !needsRotate()) beginMatch();
  });
  document.addEventListener('visibilitychange', async () => {
    const v = S.vision;
    const active = S.session || S.route === 'calibrate';
    if (!v || !active) return;
    if (document.hidden) {
      v.pause();
      return;
    }
    // Android may end the camera track while the app is in the background.
    if (!v.simulated && v.stream && v.stream.getVideoTracks().some((t) => t.readyState === 'ended')) {
      v.stopCamera();
      try {
        await v.startCamera();
      } catch (err) {
        toast(cameraError(err), 'warn');
      }
    }
    v.start();
    if (S.session) S.wake = await keepAwake();
  });
}

function registerSW() {
  // The Android app serves every file from inside the APK, so it needs no offline cache.
  if (window.COOLDOWN_APP || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered', err));
}

async function init() {
  S.settings = merge(DEFAULT_SETTINGS, await store.get('settings', {}));
  S.profile = merge(DEFAULT_PROFILE, await store.get('profile', {}));
  S.sessions = await store.get('sessions', []);
  S.readiness = await store.get('readiness', []);
  const body = await store.get('body', {});
  S.body = { plays: Array.isArray(body.plays) ? body.plays : [], checks: Array.isArray(body.checks) ? body.checks : [] };
  S.game = new AimTrainer($('#gameCanvas'));
  arcade = createArcade({
    S, ACTIONS, saveBody, saveSettings, celebrate, ensureVision, ensureHands, releaseVision, cameraError, hudOpts,
    progressNow: () => refreshProgress(),
    finishProgress: async (before) => {
      const after = refreshProgress();
      S.profile.badges = earnedMap(after);
      await saveProfile();
      return progressGains(before, after);
    },
    rerender: () => route(),
  });
  guard = createGuard({ S, ACTIONS });
  checkup = createCheckup({ S, ACTIONS });
  fit = createFit({ S, ACTIONS, ensurePose, releaseVision, cameraError });
  lab = createLab({ S, ACTIONS, ensureVision, ensurePose, releaseVision, cameraError });
  S.matchModal = new Modal($('#matchModal'));
  applySettings();
  bindEvents();
  await route();
  checkup.sendQueued(true); // check-ups that could not be saved online earlier
  const splash = $('#splash');
  splash?.classList.add('gone');
  setTimeout(() => splash?.remove(), 400);
  registerSW();
  // Wording that differs in the Android app, which has everything inside the APK from the first launch.
  if (IN_APP) $$('[data-app-text]').forEach((el) => { el.textContent = el.dataset.appText; });
  window.cooldown = S; // for debugging in the browser console
}

init().catch((err) => {
  console.error(err);
  $('#splash')?.remove();
  document.body.insertAdjacentHTML('afterbegin', `<div class="alert alert-danger m-3">Cooldown couldn’t start: ${esc(err.message)}</div>`);
});
