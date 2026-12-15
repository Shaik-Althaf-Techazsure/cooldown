// The between-match cooldown. Each step is checked by the camera:
// a far look (eyes away from the screen), a neck reset (look up and back) and slow blinks.
// If the camera can't confirm a step, the player can report it themselves, and the report says so.
import { BlinkCounter, median } from './engine.js';

export function buildSteps(length = 'full') {
  const full = length !== 'short';
  return [
    { id: 'far', target: full ? 20 : 10, unit: 's', icon: 'bi-binoculars' },
    { id: 'neck', target: full ? 5 : 3, unit: 'reps', icon: 'bi-arrow-up-circle' },
    { id: 'blink', target: full ? 10 : 5, unit: 'blinks', icon: 'bi-eye' },
  ];
}

const READY_MS = 2200; // time to read the instruction; the camera learns where "looking at the screen" is

export class CooldownRoutine {
  constructor({ vision, steps, blinkOpen = 0.1, onUpdate, onDone, onStep, haptic }) {
    this.vision = vision;
    this.steps = steps;
    this.blinkOpen = blinkOpen;
    this.onUpdate = onUpdate;
    this.onDone = onDone;
    this.onStep = onStep;
    this.haptic = haptic || (() => {});
    this.results = [];
    this.i = -1;
    this.cur = null;
    this.finished = false;
  }

  start() {
    this.startedAt = Date.now();
    this.t0 = performance.now();
    this.unsub = this.vision.on((s) => this._sample(s));
    this._next();
  }

  _next() {
    clearTimeout(this._selfTimer);
    this.i++;
    if (this.i >= this.steps.length) return this._finish(false);
    const st = this.steps[this.i];
    this.cur = {
      ...st, index: this.i, total: this.steps.length, phase: 'ready', progress: 0, readyUntil: performance.now() + READY_MS,
      ref: { pitch: [], yaw: [] }, state: 'in', seen: false, face: false, away: false, allowSelf: false, startedAt: performance.now(),
      lastT: null, bc: new BlinkCounter(this.blinkOpen),
    };
    this.vision.setTask?.('ready');
    this.onStep?.(this.cur);
    const selfAfter = st.id === 'far' ? (st.target + 12) * 1000 : 18000;
    this._selfTimer = setTimeout(() => {
      if (this.cur && this.cur.index === this.i) {
        this.cur.allowSelf = true;
        this._emit();
      }
    }, READY_MS + selfAfter);
    this._emit();
  }

  _sample(s) {
    const c = this.cur;
    if (!c || this.finished || s.error) return; // a failed frame proves nothing either way
    c.face = s.face;
    const now = performance.now();
    if (c.phase === 'ready') {
      if (s.face && s.pitch != null) {
        c.ref.pitch.push(s.pitch);
        c.ref.yaw.push(s.yaw ?? 0);
      }
      if (now >= c.readyUntil) {
        c.phase = 'active';
        c.pitch0 = median(c.ref.pitch) ?? s.pitch ?? 0;
        c.yaw0 = median(c.ref.yaw) ?? s.yaw ?? 0;
        c.lastT = s.t;
        this.vision.setTask?.(c.id);
      }
      return this._emit();
    }
    const dt = c.lastT == null ? 0 : Math.min(300, Math.max(0, s.t - c.lastT));
    c.lastT = s.t;

    if (c.id === 'far') {
      const turned = s.face && (Math.abs((s.yaw ?? 0) - c.yaw0) > 20 || Math.abs((s.pitch ?? 0) - c.pitch0) > 20);
      c.away = !s.face || turned || (s.gazeAway ?? 0) > 0.55;
      if (c.away) c.progress += dt / 1000;
    } else if (c.id === 'neck') {
      if (!s.face || s.pitch == null) {
        if (c.seen) c.state = 'out';
      } else {
        c.seen = true;
        const d = Math.abs(s.pitch - c.pitch0);
        if (c.state === 'in' && d > 15) c.state = 'out';
        else if (c.state === 'out' && d < 7) {
          c.state = 'in';
          c.progress++;
          this.haptic(30);
        }
      }
    } else if (c.id === 'blink' && s.face) {
      const ev = c.bc.push(s.blink, s.t);
      if (ev) {
        c.progress++;
        this.haptic(20);
      }
    }

    if (c.progress >= c.target) {
      c.progress = c.target;
      this._complete('camera');
    } else this._emit();
  }

  _complete(verified) {
    const c = this.cur;
    if (!c) return;
    this.results.push({ id: c.id, verified, target: c.target, seconds: Math.round((performance.now() - c.startedAt) / 100) / 10 });
    this.haptic([60]);
    this._next();
  }

  selfReport() {
    if (this.cur?.allowSelf) this._complete('self');
  }

  skip() {
    if (this.cur) this.results.push({ id: this.cur.id, verified: 'skipped', target: this.cur.target, seconds: 0 });
    for (let k = this.i + 1; k < this.steps.length; k++) this.results.push({ id: this.steps[k].id, verified: 'skipped', target: this.steps[k].target, seconds: 0 });
    this._finish(true);
  }

  stop() {
    this.finished = true;
    clearTimeout(this._selfTimer);
    this.unsub?.();
    this.vision.setTask?.(null);
  }

  _finish(skipped) {
    if (this.finished) return;
    this.stop();
    this.cur = null;
    this.onDone?.({
      startedAt: this.startedAt,
      durationS: Math.round((performance.now() - this.t0) / 1000),
      skipped,
      steps: this.results,
    });
  }

  _emit() {
    if (this.cur) this.onUpdate?.(this.cur);
  }
}
