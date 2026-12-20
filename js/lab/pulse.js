// Pulse from the front camera. With every heartbeat a little more blood runs through the skin of the face, and its colour
// changes by less than one percent. This turns the average colour of four areas of skin into a pulse signal with the
// POS method (Wang, den Brinker, Stuijk and de Haan, "Algorithmic Principles of Remote PPG", IEEE TBME 2017), then looks
// for the one rhythm that stands out. No camera or screen code here, so it can be tested with known signals.

export const FS = 30; // samples a second after evening out the camera's timing
const FIRST_S = 30; // seconds of still, clear signal before the first look for a rhythm
const MAX_S = 62;
const LO = 42;
const HI = 180;
const STEP = 1;
// ratio: how far the rhythm must stand out from the next best one. agree: areas of skin, of 4, that show it by themselves.
// halves: beats between the first and the second half. keep: seconds in a row all of that must hold, with the same number.
// Checked on 480 made-up recordings with no pulse (drifting colour, jumps, sway): in 75 seconds of trying, 7 gave a number.
// Of 160 with a pulse, 157 were read and all of those were right to within 5 beats. One real person, filmed by the app,
// read 90 to 91 throughout, and the wall behind them gave no number.
export const LIMITS = { ratio: 3, agree: 3, halves: 5, keep: 8 };
export const NEED_S = FIRST_S + LIMITS.keep; // the shortest time to a result

/** Evenly spaced samples from camera frames, which come a little early or late. */
export function resample(t, x, from, n) {
  const out = new Float64Array(n);
  let i = 0;
  for (let k = 0; k < n; k++) {
    const at = from + (k * 1000) / FS;
    while (i < t.length - 2 && t[i + 1] < at) i++;
    const span = t[i + 1] - t[i] || 1;
    out[k] = x[i] + (x[i + 1] - x[i]) * Math.max(0, Math.min(1, (at - t[i]) / span));
  }
  return out;
}

/** POS: projects the colour change onto the plane where light and movement cancel out, in short overlapping windows. */
export function pos(r, g, b) {
  const n = r.length;
  const L = Math.round(1.6 * FS);
  const out = new Float64Array(n);
  const X = new Float64Array(L);
  const Y = new Float64Array(L);
  for (let s = 0; s + L <= n; s++) {
    let mr = 0;
    let mg = 0;
    let mb = 0;
    for (let i = s; i < s + L; i++) {
      mr += r[i];
      mg += g[i];
      mb += b[i];
    }
    mr = mr / L || 1;
    mg = mg / L || 1;
    mb = mb / L || 1;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < L; i++) {
      const R = r[s + i] / mr;
      const G = g[s + i] / mg;
      const B = b[s + i] / mb;
      mx += X[i] = G - B;
      my += Y[i] = G + B - 2 * R;
    }
    mx /= L;
    my /= L;
    let vx = 0;
    let vy = 0;
    for (let i = 0; i < L; i++) {
      vx += (X[i] - mx) ** 2;
      vy += (Y[i] - my) ** 2;
    }
    const a = Math.sqrt(vx / (vy || 1e-12));
    for (let i = 0; i < L; i++) out[s + i] += X[i] - mx + a * (Y[i] - my);
  }
  return out;
}

/**
 * Takes out slow drift and brings every moment to the same strength. Without this, one jump (a nod, a lamp switched on)
 * is so much larger than a heartbeat that its echo alone looks like a slow pulse.
 */
export function level(x) {
  const n = x.length;
  const R = Math.round(0.75 * FS);
  const W = Math.round(1.5 * FS);
  const sum = (a) => a.reduce((s, v) => (s.push(s[s.length - 1] + v), s), [0]);
  const c = sum(x);
  const y = x.map((v, i) => {
    const [a, b] = [Math.max(0, i - R), Math.min(n, i + R + 1)];
    return v - (c[b] - c[a]) / (b - a);
  });
  const q = sum(y.map((v) => v * v));
  const rms = y.map((_, i) => {
    const [a, b] = [Math.max(0, i - W), Math.min(n, i + W + 1)];
    return Math.sqrt((q[b] - q[a]) / (b - a));
  });
  return y.map((v, i) => Math.max(-2.2, Math.min(2.2, v / (rms[i] || 1e-12))));
}

/**
 * Power of the signal at each rate from LO to HI beats a minute. Light and colour drift more slowly than they flicker, so
 * noise is strongest at low rates and would look like a slow pulse: each rate is weighed by itself to even that out.
 */
export function spectrum(x) {
  const n = x.length;
  const mean = x.reduce((a, b) => a + b, 0) / n;
  const w = x.map((v, i) => (v - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))));
  const out = [];
  for (let bpm = LO; bpm <= HI; bpm += STEP) {
    // Goertzel: one frequency at a time.
    const k = 2 * Math.cos((2 * Math.PI * bpm) / 60 / FS);
    let a = 0;
    let b = 0;
    for (let i = 0; i < n; i++) {
      const c = w[i] + k * a - b;
      b = a;
      a = c;
    }
    out.push((a * a + b * b - k * a * b) * bpm);
  }
  return out;
}

/** The strongest rhythm, and how much of all the rhythm in the signal is that one (with its first overtone). */
export function peak(p) {
  let i = 0;
  for (let k = 1; k < p.length; k++) if (p[k] > p[i]) i = k;
  const total = p.reduce((a, b) => a + b, 0) || 1;
  const around = (c, r) => {
    let s = 0;
    for (let k = Math.max(0, c - r); k <= Math.min(p.length - 1, c + r); k++) s += p[k];
    return s;
  };
  const r = Math.round(5 / STEP);
  const over = Math.round((2 * (LO + i * STEP) - LO) / STEP);
  const share = (around(i, r) + (over < p.length ? around(over, r) : 0)) / total;
  const [a, b, c] = [p[i - 1] ?? 0, p[i], p[i + 1] ?? 0];
  const shift = a + c - 2 * b ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
  return { bpm: LO + (i + Math.max(-0.5, Math.min(0.5, shift))) * STEP, share };
}

/** Collects the colour of a few areas of skin and reads the pulse from them. */
export class PulseReader {
  constructor() {
    this.clear();
  }

  clear() {
    this.t = [];
    this.c = []; // for each moment, the colour [r, g, b] of each area
    this.run = null; // { from, at, bpm }: since when the same number has held
  }

  get seconds() {
    return this.t.length > 1 ? (this.t[this.t.length - 1] - this.t[0]) / 1000 : 0;
  }

  get fps() {
    return this.seconds ? (this.t.length - 1) / this.seconds : 0;
  }

  add(t, areas) {
    if (this.t.length && t - this.t[this.t.length - 1] > 700) this.clear(); // the face was gone: a gap can't be bridged
    this.t.push(t);
    this.c.push(areas);
    while (this.t[0] < t - MAX_S * 1000) {
      this.t.shift();
      this.c.shift();
    }
  }

  /** The pulse signal of each area over the last `secs` seconds. */
  signals(secs = MAX_S) {
    const end = this.t[this.t.length - 1];
    const span = Math.min(secs, this.seconds);
    const n = Math.floor(span * FS);
    const from = end - (n * 1000) / FS;
    return this.c[0].map((_, p) => level(pos(...[0, 1, 2].map((ch) => resample(this.t, this.c.map((c) => c[p][ch]), from, n)))));
  }

  /** The rhythm in the recording so far, and whether it stands out enough to be a pulse; null when there is too little. */
  look() {
    if (this.seconds < 15 || this.fps < 12) return null;
    const s = this.signals();
    // The heart beats in all of the skin at once, noise does not: adding the areas up makes the beat stand out.
    const sum = s[0].map((_, i) => s.reduce((a, x) => a + x[i], 0));
    const p = spectrum(sum);
    const best = peak(p);
    const near = (a, b, w) => Math.abs(a - b) <= w;
    let next = 0;
    p.forEach((v, i) => {
      const f = LO + i * STEP;
      if (!near(f, best.bpm, 9) && !near(f, 2 * best.bpm, 9)) next = Math.max(next, v);
    });
    const ratio = p[Math.round((best.bpm - LO) / STEP)] / (next || 1e-12);
    const agree = s.filter((x) => near(peak(spectrum(x)).bpm, best.bpm, 4)).length;
    const half = sum.length >> 1;
    const halves = Math.max(...[sum.slice(0, half), sum.slice(-half)].map((x) => Math.abs(peak(spectrum(x)).bpm - best.bpm)));
    return { bpm: best.bpm, share: best.share, ratio, agree, halves, ok: ratio >= LIMITS.ratio && agree >= LIMITS.agree && halves <= LIMITS.halves };
  }

  /**
   * The result: { ok, bpm, quality } or { ok: false, why }. Call it about once a second. It is only ok when one rhythm
   * stands out, the areas of skin and both halves of the recording agree on it, and that has held for a while.
   * Otherwise it says so, and gives no number.
   */
  result() {
    if (this.seconds < FIRST_S - 0.5) return { ok: false, why: 'short' };
    if (this.fps < 12) return { ok: false, why: 'slow' };
    const x = this.look();
    const now = this.t[this.t.length - 1];
    if (!x.ok) this.run = null;
    else if (!this.run || now - this.run.at > 3000 || Math.abs(this.run.bpm - x.bpm) > 3) this.run = { from: now, at: now, bpm: x.bpm };
    else this.run.at = now;
    const ok = !!this.run && now - this.run.from >= LIMITS.keep * 1000 - 100;
    return { ...x, ok, bpm: Math.round(x.bpm), quality: x.ratio >= 4 && x.agree >= 4 ? 'clear' : 'fair', why: ok ? null : 'unclear' };
  }

  /** The last seconds of the pulse signal for the screen, smoothed and scaled to about -1..1. */
  wave(secs = 6) {
    if (this.seconds < 3) return [];
    const s = this.signals(Math.min(this.seconds, secs + 1.6));
    const n = s[0].length;
    const sum = Array.from({ length: n }, (_, i) => s.reduce((a, x) => a + x[i], 0));
    const out = sum.map((_, i) => {
      let a = 0;
      let k = 0;
      for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++, k++) a += sum[j];
      return a / k;
    }).slice(Math.round(0.8 * FS), n - Math.round(0.5 * FS));
    const rms = Math.sqrt(out.reduce((a, b) => a + b * b, 0) / (out.length || 1)) || 1;
    return out.map((v) => Math.max(-1, Math.min(1, v / rms / 2.4)));
  }
}

/**
 * Four areas of skin that beards, hair and glasses rarely cover, as boxes in picture pixels: forehead, both cheeks and the
 * bridge of the nose. As large as the face allows: the more skin is averaged, the less the camera's noise matters.
 */
export function patches(lm, vw, vh) {
  const p = (i) => [lm[i].x * vw, lm[i].y * vh];
  const width = Math.hypot(p(454)[0] - p(234)[0], p(454)[1] - p(234)[1]);
  const box = (ids, w, h) => {
    const c = ids.map(p).reduce((a, q) => [a[0] + q[0] / ids.length, a[1] + q[1] / ids.length], [0, 0]);
    return { x: c[0] - (w * width) / 2, y: c[1] - (h * width) / 2, w: w * width, h: h * width };
  };
  return { width, boxes: [box([10, 151, 9], 0.6, 0.23), box([50, 101, 36], 0.25, 0.3), box([280, 330, 266], 0.25, 0.3), box([5, 195], 0.2, 0.28)] };
}
