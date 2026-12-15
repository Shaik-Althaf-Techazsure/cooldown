// Morning readiness: a reaction test built on the psychomotor vigilance test (PVT).
// The validated brief version, PVT-B, runs 3 minutes with 1-4 s gaps and counts 355 ms or slower as a lapse.
// The 60-second quick check uses the same rules. It is a wellness hint, not a diagnosis.
import { PVT_LAPSE_MS } from './config.js';
import { mean, median, round } from './engine.js';

export function scorePVT(rts, falseStarts = 0, durationS = 60) {
  const valid = rts.filter((r) => r >= 100); // under 100 ms is an anticipation, so a false start
  const fs = falseStarts + (rts.length - valid.length);
  const lapses = valid.filter((r) => r >= PVT_LAPSE_MS).length;
  const speed = valid.length ? mean(valid.map((r) => 1000 / r)) : 0; // responses per second
  // Touchscreens add about 50-100 ms over a lab button, so the scale is set for phones:
  // speed 1.8/s (about 555 ms) scores 0 and 3.8/s (about 263 ms) scores 100, before lapse and early-tap penalties.
  let score = Math.round((100 * (speed - 1.8)) / 2) - 4 * lapses - 2 * fs;
  score = Math.max(0, Math.min(100, score));
  return {
    trials: rts.length,
    meanRT: round(mean(valid)),
    medianRT: round(median(valid)),
    speed: round(speed, 2),
    lapses,
    falseStarts: fs,
    score,
    durationS,
  };
}

export function vsUsual(result, history) {
  const prev = history.slice(-10).map((h) => h.speed).filter(Boolean);
  if (prev.length < 3) return null;
  const base = median(prev);
  return round((100 * (result.speed - base)) / base, 1);
}

export function readinessLabel(score) {
  if (score == null) return 'Not tested today';
  if (score >= 75) return 'Sharp';
  if (score >= 55) return 'Good';
  if (score >= 35) return 'A bit slow';
  return 'Tired';
}

// The two-hour window in which this player's matches went best, once there is enough history.
export function bestHours(sessions) {
  const buckets = new Map();
  for (const s of sessions) {
    for (const m of s.matches || []) {
      const h = new Date(m.startedAt || s.startedAt).getHours();
      const b = Math.floor(h / 2) * 2;
      const strain = (m.flags?.length || 0) * 20 + Math.max(0, m.rtDriftPct || 0);
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(strain);
    }
  }
  const total = [...buckets.values()].reduce((a, v) => a + v.length, 0);
  if (total < 6 || buckets.size < 3) return null;
  let best = null;
  for (const [b, v] of buckets) {
    if (v.length < 2) continue;
    const m = mean(v);
    if (!best || m < best.m) best = { b, m };
  }
  if (!best) return null;
  const f = (h) => {
    const hh = h % 24;
    const ap = hh < 12 ? 'am' : 'pm';
    return `${hh % 12 || 12} ${ap}`;
  };
  return `${f(best.b)} – ${f(best.b + 2)}`;
}

export class PVTRunner {
  constructor({ area, counter, hint, seconds = 60, onTick, onDone, haptic }) {
    Object.assign(this, { area, counter, hint, seconds, onTick, onDone, haptic: haptic || (() => {}) });
    this.rts = [];
    this.falseStarts = 0;
    this.state = 'idle';
    this._onDown = (e) => this._tap(e);
  }

  start() {
    this.t0 = performance.now();
    this.endAt = this.t0 + this.seconds * 1000;
    this.area.addEventListener('pointerdown', this._onDown);
    this._wait();
    this._tickTimer = setInterval(() => this.onTick?.(Math.max(0, this.endAt - performance.now())), 250);
  }

  cancel() {
    this._cleanup();
    this.state = 'cancelled';
  }

  _cleanup() {
    clearTimeout(this._timer);
    clearInterval(this._tickTimer);
    cancelAnimationFrame(this._raf);
    this.area.removeEventListener('pointerdown', this._onDown);
  }

  _wait() {
    if (performance.now() >= this.endAt) return this._finish();
    this.state = 'wait';
    this.area.classList.remove('stim', 'early');
    this.counter.textContent = '';
    this.hint.textContent = 'Wait for the counter…';
    const isi = 1000 + Math.random() * 3000;
    this._timer = setTimeout(() => this._stim(), isi);
  }

  _stim() {
    this.state = 'stim';
    this.stimAt = performance.now();
    this.area.classList.add('stim');
    this.hint.textContent = 'Tap!';
    const draw = () => {
      if (this.state !== 'stim') return;
      const ms = performance.now() - this.stimAt;
      this.counter.textContent = String(Math.floor(ms));
      if (ms > 10000) return this._respond(10000);
      this._raf = requestAnimationFrame(draw);
    };
    draw();
  }

  _tap(e) {
    e.preventDefault();
    if (this.state === 'stim') {
      const now = e.timeStamp && e.timeStamp > 1 ? e.timeStamp : performance.now();
      this._respond(now - this.stimAt);
    } else if (this.state === 'wait') {
      this.falseStarts++;
      clearTimeout(this._timer);
      this.state = 'early';
      this.area.classList.add('early');
      this.hint.textContent = 'Too soon. Wait for the counter.';
      this.haptic([40, 40, 40]);
      this._timer = setTimeout(() => this._wait(), 900);
    }
  }

  _respond(rt) {
    cancelAnimationFrame(this._raf);
    this.rts.push(Math.round(rt));
    this.state = 'feedback';
    this.area.classList.remove('stim');
    this.counter.textContent = `${Math.round(rt)}`;
    this.hint.textContent = rt >= PVT_LAPSE_MS ? 'ms · a bit slow' : 'ms';
    this.haptic(15);
    this._timer = setTimeout(() => this._wait(), 650);
  }

  _finish() {
    this._cleanup();
    this.state = 'done';
    this.onDone?.(scorePVT(this.rts, this.falseStarts, this.seconds), this.rts);
  }
}
