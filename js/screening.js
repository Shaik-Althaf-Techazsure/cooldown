// The health check-up's screening engine, on the phone: the same rules as the server's (server/app/risk.py), so a
// check-up gives the same scores offline as it does in the doctor's dashboard. tests/screening.test.mjs checks the two
// agree on shared fixtures.
//
// These are screening flags, not diagnoses. Each finding says what was measured, the threshold, its source, and a next step.

export const RULES = 'rules-v1';

export const SYMPTOMS = {
  dry_eyes: 'dry or gritty eyes', burning: 'burning or itching eyes', watering: 'watering eyes',
  blurred_vision: 'blurred vision', headache: 'headache', eye_fatigue: 'tired eyes',
  light_sensitivity: 'sensitivity to light', neck_stiffness: 'neck stiffness', neck_pain: 'neck pain',
  shoulder_pain: 'shoulder or upper back pain', tingling: 'tingling in arms or hands', poor_sleep: 'poor sleep',
  double_vision: 'double vision', vision_loss: 'sudden loss of vision', eye_pain_red: 'painful red eye',
};
const EYE_SYMPTOMS = ['dry_eyes', 'burning', 'watering', 'blurred_vision', 'headache', 'eye_fatigue', 'light_sensitivity'];
const NECK_SYMPTOMS = ['neck_stiffness', 'neck_pain', 'shoulder_pain', 'tingling'];
export const RED_FLAGS = { double_vision: 'Double vision', vision_loss: 'Sudden loss of vision', eye_pain_red: 'A painful red eye' };

export const SOURCES = {
  aao: 'American Academy of Ophthalmology: computer use and eye strain; 20-20-20 rule.',
  blink: 'Talens-Estarelles et al., Contact Lens & Anterior Eye, 2023 (blink reminders reduce symptoms).',
  portello: 'Portello et al., Optometry and Vision Science, 2013 (incomplete blinks and symptoms).',
  kim: 'Kim et al., Contact Lens & Anterior Eye, 2021 (blink exercises).',
  bababekova: 'Bababekova et al., Optometry and Vision Science, 2011 (smartphone viewing distance 32-36 cm).',
  hansraj: 'Hansraj, Surgical Technology International, 2014 (neck load by head flexion).',
  chang: 'Chang et al., PNAS, 2015 (evening screen light delays sleep).',
  cvs: 'Screen time over 4 hours a day is a common risk factor for digital eye strain in student surveys '
    + '(e.g. Uwimana et al., 2022; Altalhi et al., 2020).',
};

export function neckLoadKg(deg) {
  const pts = [[0, 5.4], [15, 12.2], [30, 18.1], [45, 22.2], [60, 27.2]];
  const d = Math.max(0, Math.min(60, deg));
  for (let i = 1; i < pts.length; i++) {
    if (d <= pts[i][0]) return pts[i - 1][1] + ((d - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0])) * (pts[i][1] - pts[i - 1][1]);
  }
  return 27.2;
}

const num = (o, k) => (typeof o?.[k] === 'number' && Number.isFinite(o[k]) ? o[k] : null);
const clip = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
// Python's round(): decided on the number's exact decimal value, with exact halves going to the even neighbour.
// Kept identical so the phone and the server agree to the digit (45 * 0.35 is 15.7499..., so 15.7, not 15.8).
function pyRound(x, nd = 0) {
  if (!Number.isFinite(x)) return x;
  const s = Math.abs(x).toFixed(nd + 25); // exact digits of the binary value
  const [ip, fp = ''] = s.split('.');
  let n = BigInt(ip + fp.slice(0, nd));
  const rest = fp.slice(nd);
  if (rest[0] > '5' || (rest[0] === '5' && /[1-9]/.test(rest.slice(1)))) n += 1n;
  else if (rest[0] === '5' && n % 2n === 1n) n += 1n;
  const r = Number(n) / 10 ** nd;
  return x < 0 ? -r : r;
}
// Python's f'{x:.Nf}'.
const fx = (x, nd) => pyRound(x, nd).toFixed(nd);
// The survey model's probability of eye symptoms. Its people were at 4 to 18 hours a day, so outside that range it is
// not asked to guess: below, it fades to 0 at 2 hours like the rule; above, it stays put. Same as risk.py.
function screenTimeShare(m, hours) {
  if (!m) return null;
  const [lo, hi] = m.range;
  const feats = { screen_hours: Math.min(Math.max(hours, lo), hi) };
  let z = m.intercept;
  for (const [name, w] of Object.entries(m.coef)) {
    if (feats[name] == null) return null;
    const [mu, sd] = m.scale[name];
    z += (w * (feats[name] - mu)) / (sd || 1);
  }
  const p = 1 / (1 + Math.exp(-z));
  return hours < lo ? p * clip((hours - 2) / (lo - 2)) : p;
}
export const level = (score) => (score >= 60 ? 'high' : score >= 35 ? 'moderate' : 'low');
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const f0 = (x) => fx(x, 0);

/** Like the server's risk.screen(metrics, selfReport, previousRisk), with an optional trained model (risk_v1.json). */
export function screen(metrics, selfReport = {}, previousRisk = null, model = null) {
  const s = metrics?.summary || {};
  const sr = selfReport || {};
  const symptoms = new Set((sr.symptoms || []).filter((x) => x in SYMPTOMS));
  const eyeFeel = num(sr, 'eyeStrain');
  const neckFeel = num(sr, 'neckPain');
  const findings = [];
  const alerts = [];
  let modelUsed = RULES;
  const find = (code, title, severity, evidence, suggestion, source) =>
    findings.push({ code, title, severity, evidence, suggestion, source: SOURCES[source] || source });

  const hours = (num(s, 'watchedMinPerDay') || 0) / 60;
  const blink = num(s, 'blinkRate');
  const base = num(s, 'blinkBase') || 15;
  const full = num(s, 'fullBlinkPct');
  const near = num(s, 'nearPct');
  const dist = num(s, 'distanceCm');
  const neck = num(s, 'neckDeg');
  const neckPeak = num(s, 'neckPeakDeg');
  const breaks = num(s, 'breaksPerHour');
  const late = num(s, 'lateNightMinPerDay') || 0;
  const fatigue = num(s, 'strainFatigue');
  const eyeSym = EYE_SYMPTOMS.filter((x) => symptoms.has(x)).length;
  const neckSym = NECK_SYMPTOMS.filter((x) => symptoms.has(x)).length;

  // ---- eyes ----
  let parts = {};
  const pModel = screenTimeShare(model?.eye, hours);
  if (pModel != null) {
    parts.screenTime = pyRound(30 * pModel, 1);
    modelUsed = `${RULES} + ${model.version || 'survey'}`;
  } else {
    parts.screenTime = pyRound(30 * clip((hours - 2) / 4), 1);
  }
  if (hours >= 4) {
    find('long_screen_time', 'Long daily screen sessions', hours < 7 ? 'warn' : 'high',
      `${fx(hours, 1)} hours a day in the watched apps.`, 'Plan breaks between sessions; set a daily limit in the Guard.', 'cvs');
  }
  if (blink != null) {
    const ratio = blink / base;
    parts.blinkRate = pyRound(25 * clip((0.9 - ratio) / 0.5), 1);
    if (ratio < 0.6 || blink < 8) {
      find('low_blink_rate', 'Blinking much less than at rest', blink < 6 ? 'high' : 'warn',
        `${fx(blink, 1)} blinks a minute while playing, against ${f0(base)} at rest (${f0(100 * ratio)}%).`,
        'Every 20 minutes, look 6 m away for 20 seconds. If eyes feel dry or gritty, consider an eye exam for dry eye.', 'aao');
    }
  }
  if (full != null) {
    parts.incompleteBlinks = pyRound(15 * clip((80 - full) / 40), 1);
    if (full < 60) {
      find('incomplete_blinks', 'Many incomplete blinks', 'warn', `Only ${f0(full)}% of blinks close fully.`,
        'Blink exercises: ten slow full blinks every 20 minutes (Blink Coach in the app).', 'portello');
    }
  }
  if (near != null) {
    parts.nearScreen = pyRound(15 * clip((near - 20) / 50), 1);
    if (near > 30) {
      find('near_screen', 'Screen held too close', near < 60 ? 'warn' : 'high',
        `Closer than 30 cm for ${f0(near)}% of the time${dist ? ` (median ${f0(dist)} cm).` : '.'}`,
        'Hold the phone at least 30-35 cm away or enlarge text. For children and teens, near work is a concern for myopia: consider a vision check.', 'bababekova');
    }
  }
  if (breaks != null && hours >= 1) parts.fewBreaks = pyRound(10 * clip((1 - breaks) / 1), 1);
  parts.symptoms = pyRound(15 * ((eyeFeel || 0) / 10) + Math.min(10, 3 * eyeSym), 1);
  const eye = pyRound(Math.min(100, sum(parts)));
  const risk = { eye: { score: eye, level: level(eye), parts } };
  if (eye >= 60 && ((eyeFeel && eyeFeel >= 5) || eyeSym)) {
    find('possible_digital_eye_strain', 'Screening suggests digital eye strain', 'high',
      `Eye score ${eye} with symptoms reported${eyeFeel ? ` (eye discomfort ${f0(eyeFeel)}/10).` : '.'}`,
      'Consider a comprehensive eye exam, including refraction and a dry-eye assessment.', 'aao');
  }

  // ---- neck ----
  parts = {};
  if (neck != null) {
    parts.flexion = pyRound(45 * clip((neck - 10) / 40), 1);
    parts.duration = neck > 20 ? pyRound(20 * clip((hours - 1) / 4), 1) : 0;
    if (neck > 25) {
      find('neck_flexion', 'Sustained forward head bend', neck < 40 ? 'warn' : 'high',
        `Head bent about ${f0(neck)}° on average while playing: roughly ${f0(neckLoadKg(neck))} kg on the neck instead of 5.`,
        'Raise the phone to eye level and rest the elbows. If pain persists, consider a physiotherapy assessment.', 'hansraj');
    }
  }
  if (neckPeak != null) parts.peaks = pyRound(10 * clip((neckPeak - 40) / 20), 1);
  parts.symptoms = pyRound(2 * (neckFeel || 0) + Math.min(10, 5 * neckSym), 1);
  const nk = pyRound(Math.min(100, sum(parts)));
  risk.neck = { score: nk, level: level(nk), parts };
  if (nk >= 60 && ((neckFeel && neckFeel >= 5) || neckSym)) {
    find('possible_text_neck', 'Screening suggests text-neck strain', 'high', `Neck score ${nk} with neck symptoms reported.`,
      'Consider a musculoskeletal assessment (posture, range of motion); ergonomic advice.', 'hansraj');
  }

  // ---- sleep ----
  parts = { lateNight: pyRound(50 * clip((late - 10) / 60), 1) };
  if (fatigue != null) parts.fatigue = pyRound(30 * clip(fatigue / 100), 1);
  parts.symptoms = symptoms.has('poor_sleep') ? 20 : 0;
  const sl = pyRound(Math.min(100, sum(parts)));
  risk.sleep = { score: sl, level: level(sl), parts };
  if (late > 20) {
    find('late_night', 'Screen use late at night', late < 60 ? 'warn' : 'high', `About ${f0(late)} minutes a night after 11 pm.`,
      'Stop screens 30-60 minutes before sleep; the warm filter helps less than stopping.', 'chang');
  }

  // ---- alerts ----
  for (const [code, name] of Object.entries(RED_FLAGS)) {
    if (symptoms.has(code)) {
      alerts.push({ severity: 'urgent', code: `red_flag_${code}`, message: `${name} reported. This is not explained by screen use: advise prompt eye care.` });
    }
  }
  if ((eyeFeel || 0) >= 7 || (neckFeel || 0) >= 7) {
    alerts.push({ severity: 'high', code: 'severe_symptoms', message: `Severe symptoms reported: eyes ${f0(eyeFeel || 0)}/10, neck ${f0(neckFeel || 0)}/10.` });
  }
  for (const f of findings) if (f.severity === 'high') alerts.push({ severity: 'high', code: f.code, message: `${f.title}. ${f.evidence}` });
  for (const [k, name] of [['eye', 'Eye'], ['neck', 'Neck'], ['sleep', 'Sleep']]) {
    const prev = previousRisk?.[k]?.score;
    if (prev != null && risk[k].score - prev >= 15) {
      alerts.push({ severity: 'warn', code: `${k}_worse`, message: `${name} score rose from ${prev} to ${risk[k].score} since the last report.` });
    }
  }
  return { risk, findings, alerts, model: modelUsed };
}

/** The Guard's 7-day report (GuardBridge.report) as a check-up's measurements. */
export function guardSummary(rep, blinkBase) {
  const days = rep?.days || [];
  const t = { min: 0, faceMs: 0, blinks: 0, partials: 0, distSum: 0, distN: 0, nearFrames: 0, neckSum: 0, neckN: 0, breaks: 0, late: 0 };
  const perDay = [];
  for (const d of days) {
    const day = { min: 0, faceMs: 0, blinks: 0, neckSum: 0, neckN: 0, nearFrames: 0, distN: 0, late: 0 };
    for (const pkg of new Set([...Object.keys(d.usage || {}), ...Object.keys(d.apps || {})])) {
      const g = d.apps?.[pkg] || {};
      const min = d.usage?.[pkg] ?? g.min ?? 0;
      day.min += min;
      day.faceMs += g.faceMs || 0;
      day.blinks += g.blinks || 0;
      day.neckSum += g.neckSum || 0;
      day.neckN += g.neckN || 0;
      day.nearFrames += g.nearFrames || 0;
      day.distN += g.distN || 0;
      day.late += g.lateMin || 0;
      t.partials += g.partials || 0;
      t.distSum += g.distSum || 0;
      t.breaks += g.breaks || 0;
    }
    for (const k of ['min', 'faceMs', 'blinks', 'neckSum', 'neckN', 'nearFrames', 'distN', 'late']) t[k] += day[k];
    perDay.push({
      date: d.date, watchedMin: pyRound(day.min),
      blinkRate: day.faceMs > 60_000 ? pyRound((day.blinks * 60_000) / day.faceMs, 1) : null,
      neckDeg: day.neckN ? pyRound(day.neckSum / day.neckN, 1) : null,
      nearPct: day.distN ? pyRound((100 * day.nearFrames) / day.distN) : null,
      lateMin: pyRound(day.late),
    });
  }
  const n = Math.max(1, days.length);
  const neckDays = perDay.map((d) => d.neckDeg).filter((x) => x != null);
  const summary = {
    days: days.length,
    watchedMinPerDay: pyRound(t.min / n),
    blinkRate: t.faceMs > 60_000 ? pyRound((t.blinks * 60_000) / t.faceMs, 1) : null,
    blinkBase: blinkBase || 15,
    fullBlinkPct: t.blinks + t.partials >= 20 ? pyRound((100 * t.blinks) / (t.blinks + t.partials)) : null,
    nearPct: t.distN ? pyRound((100 * t.nearFrames) / t.distN) : null,
    distanceCm: t.distN ? pyRound(t.distSum / t.distN, 1) : null,
    neckDeg: t.neckN ? pyRound(t.neckSum / t.neckN, 1) : null,
    neckPeakDeg: neckDays.length ? Math.max(...neckDays) : null, // the worst day's average
    breaksPerHour: t.min >= 30 ? pyRound(t.breaks / (t.min / 60), 2) : null,
    lateNightMinPerDay: pyRound(t.late / n),
  };
  for (const k of Object.keys(summary)) if (summary[k] == null) delete summary[k];
  return { summary, days: perDay };
}

/** In a browser, without the Guard: the in-app game sessions of the last 7 days (engine.weeklySummary). */
export function sessionSummary(wk, blinkBase) {
  const summary = {
    days: 7, watchedMinPerDay: pyRound((wk.minutes || 0) / 7), blinkBase: blinkBase || 15,
    blinkRate: wk.blinkPerMin ?? null, distanceCm: wk.distanceCm ?? null, neckDeg: wk.neckDeg ?? null,
    breaksPerHour: wk.minutes >= 30 ? pyRound((wk.breaks || 0) / (wk.minutes / 60), 2) : null,
  };
  for (const k of Object.keys(summary)) if (summary[k] == null) delete summary[k];
  return { summary, days: [] };
}
