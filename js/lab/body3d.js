// The body in 3D: the body model's points in metres, turned upright, with how hard the neck, lower back and knees are
// working to hold the pose. Plain maths, no camera or screen code.

export const P = { nose: 0, earL: 7, earR: 8, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16, inL: 19, inR: 20, hipL: 23, hipR: 24, knL: 25, knR: 26, anL: 27, anR: 28, heelL: 29, heelR: 30, toeL: 31, toeR: 32 };
const NAMES = Object.keys(P);
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => mul(a, 1 / (len(a) || 1e-9));
export const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** Turns the points so that up is really up, from the phone's motion sensor. A phone leaning back would tilt the body. */
export function upright(g) {
  if (!g || g.x == null || Math.hypot(g.x, g.y, g.z || 0) < 5) return (q) => q;
  const s = g.y < 0 ? -1 : 1; // some browsers report gravity the other way round
  // The sensor's axes are the phone's; the front camera's picture has its right on the phone's left.
  // In this file y is up, x is to the right of the mirrored picture and z is towards the phone.
  const up = unit([s * g.x, s * g.y, -s * (g.z || 0)]);
  if (up[1] < 0.5) return (q) => q; // lying flat or on its side: leave it
  const axis = cross(up, [0, 1, 0]);
  const c = up[1];
  return (q) => add(add(mul(q, c), cross(axis, q)), mul(axis, dot(axis, q) / (1 + c)));
}

/** The model's 33 points in metres -> named joints, mirrored like a selfie, y up, z towards the phone. */
export function joints3(world, turn = (q) => q) {
  const j = { v: {} };
  for (const n of NAMES) {
    const w = world[P[n]];
    j[n] = turn([-w.x, -w.y, -w.z]);
    j.v[n] = w.visibility ?? 1;
  }
  return complete(j);
}
/** Adds the middle points. */
export function complete(j) {
  for (const n of ['ear', 'sh', 'hip', 'kn', 'an']) j[n] = lerp(j[`${n}L`], j[`${n}R`], 0.5);
  return j;
}

/** Steadies a moving point without making it lag: smooth when slow, quick when fast (the "one euro" filter). */
export class Steady {
  constructor({ min = 1.2, beta = 1.6 } = {}) {
    Object.assign(this, { min, beta, x: null, dx: [0, 0, 0], t: 0 });
  }

  feed(p, t) {
    const dt = (t - this.t) / 1000;
    this.t = t;
    if (!this.x || dt > 0.6 || dt <= 0) return (this.x = p);
    const a = (f) => 1 / (1 + 1 / (2 * Math.PI * f * dt));
    this.dx = lerp(this.dx, mul(sub(p, this.x), 1 / dt), a(1));
    return (this.x = lerp(this.x, p, a(this.min + this.beta * len(this.dx))));
  }
}
export class SteadyBody {
  constructor() {
    this.f = Object.fromEntries(NAMES.map((n) => [n, new Steady()]));
  }

  feed(j, t) {
    const out = { v: j.v };
    for (const n of NAMES) out[n] = this.f[n].feed(j[n], t);
    return complete(out);
  }
}

/**
 * One camera sees left-right and up-down well, but guesses depth, and it tends to see a straight person as leaning, with the
 * shins sloping back. So the person stands tall for a moment first, and this takes the slopes it saw then out of every later
 * picture. It only changes depth, and only as far as the person faces the phone: from the side, a lean is plain to see and
 * needs no correction.
 */
export class Tall {
  constructor() {
    Object.assign(this, { list: [], trunk: 0, neck: 0, thigh: 0, shin: 0, learned: false, done: false, since: null, legsAt: null });
  }

  /** True once it has seen a second of standing tall and still, or given up for now. It keeps looking until it has. */
  learn(j, t) {
    if (this.learned) return true;
    this.since ??= t;
    const legs = Math.min(j.v.knL, j.v.knR, j.v.anL, j.v.anR) > 0.5;
    if (legs) this.legsAt ??= t;
    const s = { trunk: slope(j.hip, j.sh), neck: slope(j.sh, j.ear), thigh: slope(j.hip, j.kn), shin: slope(j.kn, j.an) };
    const up = sub(j.sh, j.hip);
    const last = this.list[this.list.length - 1];
    const still = !last || len(sub(j.nose, last.nose)) < 0.03;
    const fine = legs && still && facing(j) > 0.8 && up[1] > 0.3 && Math.abs(up[0] / up[1]) < 0.12 && Object.values(s).every((x) => Math.abs(x) < 0.75) && j.wrL[1] < j.sh[1] && j.wrR[1] < j.sh[1];
    this.list = fine ? [...this.list, { t, nose: j.nose, ...s }] : [];
    if (this.list.length > 8 && t - this.list[0].t > 1100) {
      for (const k of Object.keys(s)) this[k] = this.list.map((x) => x[k]).sort((a, b) => a - b)[this.list.length >> 1];
      this.learned = this.done = true;
    } else if (t - this.since > 20000 || (this.legsAt != null && t - this.legsAt > 9000)) this.done = true;
    return this.done;
  }

  fix(j) {
    if (!this.learned) return j;
    const k = facing(j) ** 2;
    const out = { v: j.v };
    // Facing the phone, a lean away from it is nearly always the model's mistake (arms up do it), so it counts as upright.
    const lean = (from, to, s) => {
      const real = to[2] - from[2] - k * s * Math.abs(to[1] - from[1]);
      return Math.max(real, (1 - k) * real) - (to[2] - from[2]);
    };
    const trunk = lean(j.hip, j.sh, this.trunk);
    const neck = lean(j.sh, j.ear, this.neck);
    for (const n of NAMES) {
      const side = n.slice(-1);
      let d = /^(nose|ear)/.test(n) ? trunk + neck : trunk; // the arms move with the shoulders
      if (/^hip/.test(n)) d = 0;
      else if (/^(kn|an|heel|toe)/.test(n)) {
        const [hip, kn, an] = ['hip', 'kn', 'an'].map((q) => j[q + side]);
        d = -k * this.thigh * Math.abs(hip[1] - kn[1]) - (n.startsWith('kn') ? 0 : k * this.shin * Math.abs(kn[1] - an[1]));
      }
      out[n] = [j[n][0], j[n][1], j[n][2] + d];
    }
    return complete(out);
  }
}
/** How far b is nearer to the phone than a, for each metre of height between them. */
const slope = (a, b) => (b[2] - a[2]) / Math.max(0.02, Math.abs(b[1] - a[1]));
/** 1 when the shoulders face the phone, 0 from the side. */
export const facing = (j) => {
  const s = sub(j.shL, j.shR);
  return Math.abs(s[0]) / (Math.hypot(s[0], s[2]) || 1e-9);
};

/** The angle at b between a and c, in degrees. 180 is straight. */
export const angle = (a, b, c) => (Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(a, b)), unit(sub(c, b)))))) * 180) / Math.PI;
export function angles(j) {
  const o = {};
  for (const s of ['L', 'R']) {
    o[`elbow${s}`] = angle(j[`sh${s}`], j[`el${s}`], j[`wr${s}`]);
    o[`arm${s}`] = angle(j[`hip${s}`], j[`sh${s}`], j[`el${s}`]);
    o[`hip${s}`] = angle(j[`sh${s}`], j[`hip${s}`], j[`kn${s}`]);
    o[`knee${s}`] = angle(j[`hip${s}`], j[`kn${s}`], j[`an${s}`]);
  }
  return o;
}

// Share of the body's mass in each part, and where along it the mass sits. From D. A. Winter, "Biomechanics and Motor
// Control of Human Movement" (tables of Dempster's measurements).
const HEAD = 0.081;
const CHEST = 0.355; // chest and belly
const CHEST_AT = 0.37; // up from the lower back
const UPARM = 0.028;
const FOREARM = 0.022; // with the hand
const PELVIS = 0.142;
const THIGH = 0.1;
const SHANK = 0.061; // with the foot
const flat = (a) => [a[0], 0, a[2]];

function parts(j) {
  const list = [[HEAD, j.ear], [CHEST, lerp(j.hip, j.sh, CHEST_AT)]];
  for (const s of ['L', 'R']) list.push([UPARM, lerp(j[`sh${s}`], j[`el${s}`], 0.436)], [FOREARM, lerp(j[`el${s}`], j[`wr${s}`], 0.682)]);
  return list;
}
const legs = (j) => ['L', 'R'].flatMap((s) => [[THIGH, lerp(j[`hip${s}`], j[`kn${s}`], 0.433)], [SHANK, lerp(j[`kn${s}`], j[`an${s}`], 0.6)]]);
/** Where the weight of all these parts together sits. */
export function centre(list) {
  const m = list.reduce((a, [w]) => a + w, 0);
  return list.reduce((a, [w, p]) => add(a, mul(p, w / m)), [0, 0, 0]);
}
export const massCentre = (j) => centre([...parts(j), [PELVIS, j.hip], ...legs(j)]);

/**
 * How hard three places work to hold this pose: the turning force (weight x sideways distance) of everything above them.
 * 1 means as much as in a reference pose of the same body: for the neck, the head held level; for the lower back, the
 * upper body bent level with the arms hanging; for the knees, a squat with the thighs level. It is a still-picture
 * estimate, without speed, anything carried, or muscle strength.
 */
export function loads(j) {
  const neckLen = len(sub(j.ear, j.sh));
  const trunk = len(sub(j.sh, j.hip));
  const moment = (list, at) => len(list.reduce((a, [w, p]) => add(a, mul(flat(sub(p, at)), w)), [0, 0, 0]));
  const neck = len(flat(sub(j.ear, j.sh))) / neckLen;
  const back = moment(parts(j), j.hip) / (HEAD * (trunk + neckLen) + CHEST * CHEST_AT * trunk + 2 * (UPARM + FOREARM) * trunk);
  // The knees work when the weight above them sits behind them, seen along the thigh.
  const above = centre([...parts(j), [PELVIS, j.hip], [THIGH, lerp(j.hipL, j.knL, 0.433)], [THIGH, lerp(j.hipR, j.knR, 0.433)]]);
  const thigh = flat(sub(j.kn, j.hip));
  const thighLen = (len(sub(j.knL, j.hipL)) + len(sub(j.knR, j.hipR))) / 2;
  const knees = Math.max(0, dot(sub(j.kn, above), thigh) / Math.max(len(thigh), 0.06)) / (0.5 * thighLen);
  return { neck, back, knees };
}

/**
 * How the weight is shared between the feet: 0 is all on the left, 1 all on the right. It uses the flat picture (points from
 * 0 to 1, and its size), because there left and right are exact, while a few centimetres of wrong depth would swamp them.
 * null with the feet closer than about 15 cm or one foot up; from the side, the caller must not ask.
 */
export function balance(lm, vw, vh, g = null) {
  const size = Math.hypot((lm[P.shL].x + lm[P.shR].x - lm[P.hipL].x - lm[P.hipR].x) * vw, (lm[P.shL].y + lm[P.shR].y - lm[P.hipL].y - lm[P.hipR].y) * vh) / 2;
  if (!size) return null;
  const k = 0.5 / size; // picture points to about metres: hip to shoulder is about half a metre
  const j = joints3(lm.map((p) => ({ x: p.x * vw * k, y: p.y * vh * k, z: 0, visibility: p.visibility })), upright(g && { x: g.x, y: g.y, z: 0 }));
  const span = j.anR[0] - j.anL[0];
  if (Math.abs(span) < 0.15 || Math.abs(j.anL[1] - j.anR[1]) > 0.1) return null;
  return Math.max(0, Math.min(1, (massCentre(j)[0] - j.anL[0]) / span));
}
