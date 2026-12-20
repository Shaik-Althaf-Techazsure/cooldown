// Posture from the body model's points: plain angles, with no camera or screen code, so every number can be tested.
// The limits are this app's own working limits for "worth a look". They are not clinical cut-offs.

const IDX = { nose: 0, earL: 7, earR: 8, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16, hipL: 23, hipR: 24, knL: 25, knR: 26, anL: 27, anR: 28, heelL: 29, heelR: 30, toeL: 31, toeR: 32 };
const DEG = 180 / Math.PI;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

/** Lean of the line from low to high, degrees from straight up. Positive is towards the right of the picture. */
export const lean = (high, low) => Math.atan2(high.x - low.x, low.y - high.y) * DEG;
/** The angle at b, in degrees: 180 is straight. */
export function bend(a, b, c) {
  const u = [a.x - b.x, a.y - b.y];
  const w = [c.x - b.x, c.y - b.y];
  const n = Math.hypot(...u) * Math.hypot(...w);
  return n ? Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1]) / n))) * DEG : 180;
}

/**
 * How far the phone is rolled to one side, in degrees, from its motion sensor (acceleration including gravity).
 * Upright is 0. Android and iOS report opposite signs, so the sign of y, which is the big one when upright, settles it.
 */
export function rollOf(g) {
  if (!g || g.x == null || g.y == null || Math.hypot(g.x, g.y) < 4) return null; // lying flat: no roll to speak of
  const k = g.y < 0 ? -1 : 1;
  return Math.atan2(k * g.x, k * g.y) * DEG;
}

/**
 * The model's 33 points as named points in one unit (frame heights), turned so that up is really up.
 * The front camera sees the phone's right on the left of its picture, so "up" in the picture is (-sin roll, cos roll).
 */
export function toBody(lm, vw, vh, roll = 0) {
  if (!lm?.length) return null;
  const r = (roll || 0) / DEG;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const b = {};
  for (const [k, i] of Object.entries(IDX)) {
    const q = lm[i];
    const x = ((q.x - 0.5) * vw) / vh;
    const y = q.y - 0.5;
    const inFrame = q.x > -0.02 && q.x < 1.02 && q.y > -0.02 && q.y < 1.02;
    b[k] = { x: x * c - y * s, y: x * s + y * c, v: inFrame ? q.visibility ?? 1 : 0 };
  }
  b.ear = mid(b.earL, b.earR);
  b.sh = mid(b.shL, b.shR);
  b.hip = mid(b.hipL, b.hipR);
  b.kn = mid(b.knL, b.knR);
  b.an = mid(b.anL, b.anR);
  b.torso = dist(b.sh, b.hip);
  return b;
}

const ok = (b, names, min = 0.5) => names.every((n) => b[n].v >= min);
/** In the side view one side hides the other, so one of each pair is enough. */
const either = (b, name, min = 0.5) => Math.max(b[`${name}L`].v, b[`${name}R`].v) >= min;

/** 'front', 'side', or 'turned' (in between), from how wide the shoulders look next to the trunk. */
export function viewOf(b) {
  if (!b || !b.torso) return null;
  const w = Math.abs(b.shL.x - b.shR.x) / b.torso;
  return w > 0.5 ? 'front' : w < 0.32 ? 'side' : 'turned';
}

/** What can be seen: 'full' (head to ankles), 'upper' (head to hips) or null. */
export function coverage(b) {
  if (!b) return null;
  const upper = either(b, 'ear') && either(b, 'sh') && either(b, 'hip');
  if (!upper) return null;
  return either(b, 'an') && either(b, 'kn') ? 'full' : 'upper';
}

/** One frame of the front view, in degrees. Positive means the person's own left is higher, or they lean to their left. */
export function frontReading(b) {
  if (!b || !ok(b, ['shL', 'shR', 'hipL', 'hipR'])) return null; // the hips are for the lean
  const tilt = (l, r) => Math.atan2(r.y - l.y, l.x - r.x) * DEG;
  return {
    shoulders: tilt(b.shL, b.shR),
    head: ok(b, ['earL', 'earR']) ? tilt(b.earL, b.earR) : null,
    sway: lean(b.sh, b.hip),
  };
}

/** One frame of the side view, in degrees. Positive means forward, whichever way the person faces. */
export function sideReading(b) {
  if (!b || !either(b, 'ear') || !either(b, 'sh') || !either(b, 'hip')) return null;
  const near = (n) => (b[`${n}L`].v >= b[`${n}R`].v ? b[`${n}L`] : b[`${n}R`]);
  // The middle of both when both are seen: it stays on the body's centre line if the person is not quite sideways.
  const at = (n) => (Math.min(b[`${n}L`].v, b[`${n}R`].v) >= 0.5 ? mid(b[`${n}L`], b[`${n}R`]) : near(n));
  const ear = at('ear');
  const dir = Math.sign(b.nose.x - ear.x) || 1;
  const sh = at('sh');
  const hip = at('hip');
  const full = either(b, 'an') && either(b, 'kn');
  return {
    headFwd: lean(ear, sh) * dir,
    trunk: lean(sh, hip) * dir,
    hipShift: full ? lean(hip, at('an')) * dir : null,
    knees: full ? 180 - bend(hip, at('kn'), at('an')) : null,
  };
}

// Tried on a drawn figure with known angles, the body model follows changes in these closely, but reads the head about
// 8 degrees further forward than drawn, so that limit is a wide one. It did not see a tilted hip line at all, so the
// app does not report one.
// Each measure: the size up to which it counts as straight, the size at which it counts as clearly off, its share of
// the score, and what it means. `dir` picks the words for a positive or a negative number.
export const MEASURES = {
  headFwd: { view: 'side', name: 'Head position', ok: 15, bad: 32, weight: 32, icon: 'bi-person',
    off: (v) => (v > 0 ? 'Your head sits in front of your shoulders' : 'Your head is pulled back'), straight: 'Your head sits over your shoulders',
    why: 'The further forward the head sits, the harder the neck muscles work to hold it up.' },
  trunk: { view: 'side', name: 'Upper body', ok: 5, bad: 14, weight: 20, icon: 'bi-person-standing',
    off: (v) => (v > 0 ? 'Your upper body leans forward' : 'Your upper body leans back'), straight: 'Your shoulders sit over your hips',
    why: 'Leaning keeps the back muscles switched on all day, so they tire.' },
  hipShift: { view: 'side', name: 'Hips over feet', ok: 5, bad: 12, weight: 12, icon: 'bi-arrow-down-up',
    off: (v) => (v > 0 ? 'Your hips push forward of your feet' : 'Your hips sit behind your feet'), straight: 'Your hips sit over your feet',
    why: 'Standing with the hips pushed forward hangs on the lower back.' },
  shoulders: { view: 'front', name: 'Shoulder level', ok: 3, bad: 8, weight: 20, icon: 'bi-distribute-horizontal',
    off: (v) => `Your ${v > 0 ? 'left' : 'right'} shoulder sits higher`, straight: 'Your shoulders are level',
    why: 'Often a habit: a bag, or the phone, always on the same side.' },
  head: { view: 'front', name: 'Head tilt', ok: 5, bad: 12, weight: 8, icon: 'bi-emoji-neutral',
    off: (v) => `Your head tilts to the ${v > 0 ? 'right' : 'left'}`, straight: 'Your head is straight',
    why: 'A tilt loads one side of the neck more than the other.' },
  sway: { view: 'front', name: 'Side lean', ok: 3, bad: 8, weight: 6, icon: 'bi-slash-lg',
    off: (v) => `You lean to the ${v > 0 ? 'left' : 'right'}`, straight: 'You stand centred',
    why: 'Often from standing with the weight on one leg.' },
};
// Two checks a minute apart differ by about this much, so a smaller change is not called a change.
export const NOISE_DEG = 3;

export function levelOf(key, v) {
  const m = MEASURES[key];
  if (v == null || !m) return null;
  const a = Math.abs(key === 'headFwd' ? Math.max(0, v) : v); // a head held back over the shoulders is fine
  return a <= m.ok ? 'ok' : a < (m.ok + m.bad) / 2 ? 'mild' : 'clear';
}

/** The middle reading of many frames, and how much they wandered (median distance from the middle). */
export function settle(frames) {
  const out = {};
  const spread = {};
  for (const k of Object.keys(frames[0] || {})) {
    const xs = frames.map((f) => f[k]).filter((x) => x != null);
    if (xs.length < Math.max(3, frames.length / 2)) {
      out[k] = null;
      continue;
    }
    out[k] = Math.round(median(xs) * 10) / 10;
    spread[k] = Math.round(median(xs.map((x) => Math.abs(x - out[k]))) * 10) / 10;
  }
  return { values: out, spread };
}

/** One check from the two views: its measures, a level for each, and a score out of 100 over what was measured. */
export function makeCheck({ front, side, coverage: cover = 'full', simulated = false, at = Date.now(), id }) {
  const values = {};
  for (const [k, m] of Object.entries(MEASURES)) {
    const v = (m.view === 'front' ? front : side)?.[k];
    if (v != null && Number.isFinite(v)) values[k] = v;
  }
  let lost = 0;
  let total = 0;
  const levels = {};
  for (const [k, v] of Object.entries(values)) {
    const m = MEASURES[k];
    const a = Math.abs(k === 'headFwd' ? Math.max(0, v) : v);
    levels[k] = levelOf(k, v);
    total += m.weight;
    lost += m.weight * Math.max(0, Math.min(1, (a - m.ok) / (m.bad - m.ok)));
  }
  return { id, at, values, levels, knees: side?.knees ?? null, coverage: cover, score: total ? Math.round(100 - (100 * lost) / total) : null, ...(simulated ? { simulated: true } : {}) };
}

/** What stands out, biggest first: [{ key, value, level, text, why }]. */
export function findings(check) {
  const share = (k) => (Math.abs(check.values[k]) - MEASURES[k].ok) / (MEASURES[k].bad - MEASURES[k].ok);
  return Object.keys(check.values)
    .map((key) => ({ key, value: check.values[key], level: check.levels[key], name: MEASURES[key].name, icon: MEASURES[key].icon, why: MEASURES[key].why,
      text: check.levels[key] === 'ok' ? MEASURES[key].straight : MEASURES[key].off(check.values[key]) }))
    .sort((a, b) => (a.level === 'ok') - (b.level === 'ok') || share(b.key) - share(a.key));
}

/** The change in each measure between two checks: negative is straighter. Small ones are 'same'. */
export function compare(now, before) {
  if (!now || !before) return [];
  return Object.keys(now.values).filter((k) => before.values[k] != null).map((key) => {
    const size = (v) => Math.abs(key === 'headFwd' ? Math.max(0, v) : v);
    const delta = Math.round((size(now.values[key]) - size(before.values[key])) * 10) / 10;
    return { key, name: MEASURES[key].name, delta, kind: Math.abs(delta) < NOISE_DEG ? 'same' : delta < 0 ? 'better' : 'worse' };
  });
}

const dayOf = (t) => new Date(t).toDateString();
/** The last check of each day, oldest first: what the daily chart shows. */
export function daily(checks) {
  const by = new Map();
  for (const c of [...checks].sort((a, b) => a.at - b.at)) by.set(dayOf(c.at), c);
  return [...by.values()];
}
/** The last check from an earlier day, to compare today's with. */
export const previousDay = (checks, at) => daily(checks).filter((c) => c.at < at && dayOf(c.at) !== dayOf(at)).pop() || null;
