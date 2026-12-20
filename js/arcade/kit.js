// Shared pieces for the Body Check games: sound effects, a particle layer and small helpers.

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export function sd(a) {
  const m = mean(a);
  return a.length > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) : null;
}
export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};
export const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export class Aborted extends Error {
  constructor() {
    super('Aborted');
    this.name = 'AbortError';
  }
}

// A sleep that ends early, with an error, when the player quits.
export function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Aborted());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Aborted());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Resolves on the next pointerdown on any of the given elements (or a timeout), with the element tapped.
export function nextTap(els, { signal, timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const list = Array.isArray(els) ? els : [els];
    let t = 0;
    const done = (v) => {
      list.forEach((el) => el.removeEventListener('pointerdown', onTap));
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(t);
      resolve(v);
    };
    const onTap = (e) => {
      e.preventDefault();
      done({ el: e.currentTarget, t: performance.now(), x: e.clientX, y: e.clientY });
    };
    const onAbort = () => {
      list.forEach((el) => el.removeEventListener('pointerdown', onTap));
      clearTimeout(t);
      reject(new Aborted());
    };
    if (signal?.aborted) return onAbort();
    list.forEach((el) => el.addEventListener('pointerdown', onTap));
    signal?.addEventListener('abort', onAbort, { once: true });
    if (timeout) t = setTimeout(() => done(null), timeout);
  });
}

// Taps an element the way a finger would, for the demo bot.
export function botTap(el) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
}

// ---------- sound ----------
export class Sfx {
  constructor() {
    this.on = true;
    this.ctx = null;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  tone(freq, { dur = 0.12, type = 'sine', gain = 0.1, at = 0, slide = null } = {}) {
    if (!this.on) return;
    const c = this.unlock();
    if (!c) return;
    const t = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  hit(combo = 0) {
    this.tone(523 * 2 ** (Math.min(combo, 14) / 12), { dur: 0.1, type: 'triangle', gain: 0.09 });
  }
  miss() {
    this.tone(200, { dur: 0.2, type: 'sawtooth', gain: 0.05, slide: 110 });
  }
  tick() {
    this.tone(880, { dur: 0.05, type: 'square', gain: 0.035 });
  }
  count() {
    this.tone(660, { dur: 0.09, type: 'triangle', gain: 0.08 });
  }
  go() {
    this.tone(784, { dur: 0.1, type: 'triangle', gain: 0.09 });
    this.tone(1175, { dur: 0.22, type: 'triangle', gain: 0.09, at: 0.09 });
  }
  // A short burst of noise, for shots, pops and crunches.
  noise({ dur = 0.15, gain = 0.2, from = 4000, to = 300, at = 0 } = {}) {
    if (!this.on) return;
    const c = this.unlock();
    if (!c) return;
    if (!this._noise) {
      this._noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const d = this._noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = c.currentTime + at;
    const s = c.createBufferSource();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    s.buffer = this._noise;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(c.destination);
    s.start(t, Math.random() * 0.5, dur + 0.05);
  }
  shot() {
    this.noise({ dur: 0.18, gain: 0.35, from: 6000, to: 250 });
    this.tone(170, { dur: 0.14, type: 'sine', gain: 0.28, slide: 45 });
  }
  pop() {
    this.noise({ dur: 0.07, gain: 0.3, from: 8000, to: 1200 });
    this.tone(900, { dur: 0.08, type: 'triangle', gain: 0.1, slide: 300 });
  }
  eat() {
    this.noise({ dur: 0.05, gain: 0.12, from: 3000, to: 900 });
    this.tone(440, { dur: 0.09, type: 'triangle', gain: 0.1, slide: 880 });
  }
  win() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, { dur: 0.2, type: 'triangle', gain: 0.08, at: i * 0.09 }));
  }
  note(i) {
    const scale = [392, 440, 523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760, 2093, 2349, 2637, 3136];
    this.tone(scale[i % scale.length], { dur: 0.22, type: 'sine', gain: 0.1 });
  }
}

// ---------- particles and floating text over the game ----------
export class Fx {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.parts = [];
    this.texts = [];
    this.rings = [];
    this.raf = 0;
    this._loop = this._loop.bind(this);
  }

  _size() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(innerWidth * dpr);
    const h = Math.round(innerHeight * dpr);
    if (this.c.width !== w || this.c.height !== h) {
      this.c.width = w;
      this.c.height = h;
    }
    this.dpr = dpr;
  }

  _kick() {
    if (!this.raf) {
      this._size();
      this.last = performance.now();
      this.raf = requestAnimationFrame(this._loop);
    }
  }

  burst(x, y, color = '#3ccfe0', n = 18, power = 1) {
    if (reduceMotion()) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(120, 420) * power;
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.45, 0.9), age: 0, r: rand(2, 4.5), color });
    }
    this._kick();
  }

  ring(x, y, color = '#3ccfe0', max = 70) {
    if (reduceMotion()) return;
    this.rings.push({ x, y, color, max, age: 0, life: 0.5 });
    this._kick();
  }

  float(x, y, text, color = '#ffffff', size = 22) {
    this.texts.push({ x, y, text, color, size, age: 0, life: 0.9 });
    this._kick();
  }

  // Burst from the middle of an element.
  burstAt(el, color, n, power) {
    const r = el.getBoundingClientRect();
    this.burst(r.left + r.width / 2, r.top + r.height / 2, color, n, power);
  }

  clear() {
    this.parts = [];
    this.texts = [];
    this.rings = [];
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.g.clearRect(0, 0, this.c.width, this.c.height);
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const g = this.g;
    const d = this.dpr;
    g.clearRect(0, 0, this.c.width, this.c.height);
    this.parts = this.parts.filter((p) => (p.age += dt) < p.life);
    for (const p of this.parts) {
      p.vy += 520 * dt;
      p.vx *= 0.985;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      g.globalAlpha = 1 - p.age / p.life;
      g.fillStyle = p.color;
      g.beginPath();
      g.arc(p.x * d, p.y * d, p.r * d, 0, Math.PI * 2);
      g.fill();
    }
    this.rings = this.rings.filter((r) => (r.age += dt) < r.life);
    for (const r of this.rings) {
      const k = r.age / r.life;
      g.globalAlpha = 1 - k;
      g.strokeStyle = r.color;
      g.lineWidth = 3 * d * (1 - k) + d;
      g.beginPath();
      g.arc(r.x * d, r.y * d, (12 + r.max * k) * d, 0, Math.PI * 2);
      g.stroke();
    }
    this.texts = this.texts.filter((t) => (t.age += dt) < t.life);
    g.textAlign = 'center';
    for (const t of this.texts) {
      const k = t.age / t.life;
      g.globalAlpha = 1 - k * k;
      g.fillStyle = t.color;
      g.font = `700 ${t.size * d}px Rubik, sans-serif`;
      g.fillText(t.text, t.x * d, (t.y - 46 * k) * d);
    }
    g.globalAlpha = 1;
    if (this.parts.length || this.texts.length || this.rings.length) this.raf = requestAnimationFrame(this._loop);
    else {
      this.raf = 0;
      g.clearRect(0, 0, this.c.width, this.c.height);
    }
  }
}

// Sizes a canvas to its box on screen and returns [context, width, height] in CSS pixels.
export function fitCanvas(c, dpr = Math.min(2, window.devicePixelRatio || 1)) {
  const w = Math.round(c.clientWidth * dpr);
  const h = Math.round(c.clientHeight * dpr);
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [g, c.clientWidth, c.clientHeight];
}

// Draws the tracker's camera view into a small canvas.
export function drawCam(v, cam, opts) {
  if (!cam.clientWidth) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(cam.clientWidth * dpr);
  const h = Math.round(cam.clientHeight * dpr);
  if (cam.width !== w || cam.height !== h) {
    cam.width = w;
    cam.height = h;
  }
  v.drawPreview(cam, opts);
}

// Shakes an element briefly, for a miss.
export function shake(el) {
  if (!el || reduceMotion()) return;
  el.classList.remove('arc-shake');
  void el.offsetWidth;
  el.classList.add('arc-shake');
}
