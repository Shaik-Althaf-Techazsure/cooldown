// Turns face and hand landmarks into game controls: where the eyes look, the shape of the mouth, and what two
// fingers are doing. Plain maths with no browser calls, so tests/gestures.test.mjs can check it.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const med = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

// ---------- eyes ----------
// An eye is about 30 mm wide between its corners and turns on a radius of about 12 mm, so when the iris moves by
// one eye width the gaze has turned by about 30 / 12 radians. Rough, which is why each player calibrates first.
const DEG_PER_WIDTH = (30 / 12) * (180 / Math.PI);
const DEG_PER_LOOK = 35; // a face-model "look" score of 1 is roughly this far

/**
 * Where the eyes point inside the head, in rough degrees: x grows to the player's right, y grows downwards.
 * lm: face landmarks (478, with irises), from an unmirrored front camera. bs: the face model's blendshape scores.
 */
export function eyeGaze(lm, vw, vh, bs = {}) {
  if (!lm || lm.length < 478) return null;
  const p = (i) => [lm[i].x * vw, lm[i].y * vh];
  const [ax, ay] = p(33); // the player's right eye, outer corner: on the left of the picture
  const [bx, by] = p(263);
  const span = Math.hypot(bx - ax, by - ay);
  if (span < 8) return null;
  const ux = (bx - ax) / span; // along the eyes, so a tilted head does not read as a glance
  const uy = (by - ay) / span;
  let h = 0;
  let v = 0;
  for (const [outer, inner, iris] of [[33, 133, 468], [263, 362, 473]]) {
    const [ox, oy] = p(outer);
    const [nx, ny] = p(inner);
    const [ix, iy] = p(iris);
    const w = Math.hypot(nx - ox, ny - oy) || 1;
    const dx = ix - (ox + nx) / 2;
    const dy = iy - (oy + ny) / 2;
    h += (dx * ux + dy * uy) / w / 2;
    v += (dy * ux - dx * uy) / w / 2;
  }
  const b = (k) => bs[k] ?? 0;
  // The picture is not mirrored: the player's left is the picture's right.
  const lookRight = (b('eyeLookOutRight') + b('eyeLookInLeft') - b('eyeLookOutLeft') - b('eyeLookInRight')) / 2;
  const lookDown = (b('eyeLookDownLeft') + b('eyeLookDownRight') - b('eyeLookUpLeft') - b('eyeLookUpRight')) / 2;
  return {
    x: 0.5 * -h * DEG_PER_WIDTH + 0.5 * lookRight * DEG_PER_LOOK,
    y: 0.5 * v * DEG_PER_WIDTH + 0.5 * lookDown * DEG_PER_LOOK,
  };
}

// When the head turns and the eyes stay on the same spot, the reading above moves back by this share of the turn:
// the most common value over 1,855 photos of open-eyed faces with the head turned by various amounts.
const COUNTER = { yaw: 0.9, pitch: 0.65 };

/** Eyes plus head, so turning the head while still looking at the screen is not a glance. */
export function totalGaze(s) {
  if (!s?.gaze) return null;
  return { x: s.gaze.x - COUNTER.yaw * (s.yaw ?? 0), y: s.gaze.y + COUNTER.pitch * (s.pitch ?? 0) };
}

export const DIRS = ['left', 'right', 'up', 'down'];
const along = (d, x, y) => (d === 'left' ? -x : d === 'right' ? x : d === 'up' ? -y : y);

/** A joystick made of glances, set up for one player: their middle, and how far they look each way. */
export class GazeStick {
  constructor() {
    this.cx = 0;
    this.cy = 0;
    this.noise = 1;
    this.reach = { left: 8, right: 8, up: 8, down: 8 };
    this.clear = { left: false, right: false, up: false, down: false };
    this.dir = null;
    this.pull = { left: 0, right: 0, up: 0, down: 0 };
    this._cand = null;
    this._n = 0;
  }

  /** points: [{ x, y }] while the player looks at the middle. */
  setMiddle(points) {
    this.cx = med(points.map((p) => p.x)) ?? 0;
    this.cy = med(points.map((p) => p.y)) ?? 0;
    const off = points.map((p) => Math.hypot(p.x - this.cx, p.y - this.cy));
    this.noise = clamp(med(off) ?? 1, 0.4, 4);
  }

  /** points while the player looks one way. True if it stands out clearly from the middle. */
  setReach(dir, points) {
    const far = points.map((p) => along(dir, p.x - this.cx, p.y - this.cy)).sort((a, b) => b - a);
    const peak = med(far.slice(0, Math.max(3, Math.ceil(far.length / 2)))) ?? 0; // the far half: the hold, not the way there
    const ok = peak >= Math.max(3, 3 * this.noise);
    this.clear[dir] = ok;
    if (ok) this.reach[dir] = clamp(peak, 3, 30);
    return ok;
  }

  /** A direction that could not be read borrows from its opposite. Returns how many were read. */
  settle() {
    for (const [a, b] of [['left', 'right'], ['up', 'down']]) {
      if (this.clear[a] && !this.clear[b]) this.reach[b] = this.reach[a];
      if (this.clear[b] && !this.clear[a]) this.reach[a] = this.reach[b];
    }
    return DIRS.filter((d) => this.clear[d]).length;
  }

  /** One reading. Returns a direction once, when a glance begins; null otherwise. */
  update(p) {
    if (!p) return null;
    const dx = p.x - this.cx;
    const dy = p.y - this.cy;
    let best = null;
    for (const d of DIRS) {
      this.pull[d] = clamp(along(d, dx, dy) / (0.6 * this.reach[d]), 0, 1.5);
      if (this.pull[d] >= 1 && (!best || this.pull[d] > this.pull[best])) best = d;
    }
    if (!best) {
      // Back near the middle: ready for the next glance. The middle follows slow changes in how the phone is held.
      if (Math.max(...DIRS.map((d) => this.pull[d])) < 0.65) {
        this.dir = null;
        this.cx += dx * 0.012;
        this.cy += dy * 0.012;
      }
      this._cand = null;
      this._n = 0;
      return null;
    }
    this._n = best === this._cand ? this._n + 1 : 1;
    this._cand = best;
    if (this._n < 2 || best === this.dir) return null; // two readings in a row, so one bad frame does nothing
    this.dir = best;
    return best;
  }
}

// ---------- mouth ----------
/** Mouth width and opening, as shares of the distance between the outer eye corners, with the lip scores. */
export function mouthShape(lm, vw, vh, bs = {}) {
  if (!lm || lm.length < 468) return null;
  const d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * vw, (lm[a].y - lm[b].y) * vh);
  const span = d(33, 263);
  if (span < 8) return null;
  return { width: d(61, 291) / span, open: d(13, 14) / span, pucker: Math.max(bs.mouthPucker ?? 0, bs.mouthFunnel ?? 0) };
}

/** Reads breathing from the mouth. The camera sees lips, not air; the game also listens for air if it may. */
export class MouthSense {
  constructor() {
    this.base = { width: 0.55, open: 0.01, pucker: 0.1 };
  }

  setRest(list) {
    for (const k of ['width', 'open', 'pucker']) this.base[k] = med(list.map((m) => m[k])) ?? this.base[k];
  }

  /** 0 to 1: how rounded the lips are, compared with this player at rest. */
  round(m) {
    if (!m) return 0;
    const narrow = (1 - m.width / this.base.width) / 0.25;
    const lips = (m.pucker - this.base.pucker) / 0.45;
    return clamp(0.5 * clamp(narrow, 0, 1.2) + 0.5 * clamp(lips, 0, 1.2), 0, 1);
  }

  blowing(m) {
    return !!m && this.round(m) >= 0.45 && m.open < 0.22;
  }

  /** Mouth open, or lips rounded as if sucking through a straw: both are ways to breathe in. */
  breathingIn(m) {
    return !!m && (m.open > this.base.open + 0.08 || this.round(m) >= 0.45);
  }
}

// ---------- fingers ----------
/**
 * What the index and middle fingers are doing. lm: 21 hand landmarks from an unmirrored camera.
 * x, y: the point between the two fingertips, mirrored like a selfie, 0 to 1. gap: how far apart the tips are;
 * thumb: how far the thumb stands from the hand. Both in palm lengths.
 */
export function twoFingers(lm, vw, vh) {
  if (!lm || lm.length < 21) return null;
  const d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * vw, (lm[a].y - lm[b].y) * vh);
  const palm = Math.max(d(0, 9), 1.4 * d(5, 17)); // whichever is less foreshortened
  if (palm < 10) return null;
  const straight = (tip, pip, mcp) => d(0, tip) > 1.12 * d(0, pip) && d(mcp, tip) > 0.45 * palm;
  return {
    x: 1 - (lm[8].x + lm[12].x) / 2,
    y: (lm[8].y + lm[12].y) / 2,
    gap: d(8, 12) / palm,
    thumb: d(4, 5) / palm,
    ready: straight(8, 6, 5) && straight(12, 10, 9),
  };
}

/**
 * Fires once each time a gap that was open snaps shut. It learns how wide this player opens it, so big hands, small
 * hands and distance do not matter.
 */
export class Snap {
  constructor({ min = 0.32, start = 0.5, shut = 0.62 } = {}) {
    this.min = min;
    this.shut = shut;
    this.open = start;
    this.armed = false;
    this.t = null;
    this.last = -1e9;
  }

  update(gap, t) {
    const dt = this.t == null ? 0 : Math.min(0.2, (t - this.t) / 1000);
    this.t = t;
    if (gap > this.open) this.open += (gap - this.open) * 0.5;
    else this.open += (gap - this.open) * Math.min(1, dt / 8); // forgets an old, wider hold slowly
    this.open = clamp(this.open, this.min, 1.1);
    if (gap >= Math.max(this.min, 0.78 * this.open)) {
      this.armed = true;
      return false;
    }
    if (this.armed && gap < this.shut * this.open && t - this.last > 160) {
      this.armed = false;
      this.last = t;
      return true;
    }
    return false;
  }

  /** 1 when open, 0 when shut. */
  level(gap) {
    return clamp((gap / this.open - 0.5) / 0.4, 0, 1);
  }
}

/** Smooths a moving point: steady when the hand is still, quick when it moves (the "1 euro" filter, Casiez 2012). */
export class Steady {
  constructor({ still = 1.4, quick = 6 } = {}) {
    this.still = still;
    this.quick = quick;
    this.p = null;
    this.v = [0, 0];
  }

  update(x, y, t) {
    if (!this.p || t - this.t > 400) {
      this.p = [x, y];
      this.v = [0, 0];
      this.t = t;
      return this.p;
    }
    const dt = Math.max(0.001, (t - this.t) / 1000);
    this.t = t;
    const k = (hz) => 1 / (1 + 1 / (2 * Math.PI * hz * dt));
    this.p = this.p.map((old, i) => {
      const now = i ? y : x;
      this.v[i] += ((now - old) / dt - this.v[i]) * k(1);
      return old + (now - old) * k(this.still + this.quick * Math.abs(this.v[i]));
    });
    return this.p;
  }
}
