// Simulated signals, for trying Cooldown without a camera and for automated tests.
// The app labels every simulated reading as simulated.
import { drawVisionHud, ellipseMesh } from './overlay.js';

export class SimVision {
  constructor() {
    this.kind = 'sim';
    this.simulated = true;
    this.status = 'ready';
    this.delegate = 'Simulated';
    this.targetFps = 15;
    this.fNorm = null;
    this.mode = 'idle'; // play raises fatigue, cooldown lowers it
    this.task = null;
    this.running = false;
    this.listeners = new Set();
    this.last = null;
    this.lastLandmarks = null;
    this.stats = { fps: 0, inferMs: 0.3, frames: 0 };
    this.fatigue = 0;
    this._times = [];
    this._lastT = null;
    this._lastBlink = 0;
    this._blinkAt = -1e9;
    this._nextBlink = 3500;
    this._taskT0 = 0;
    this.poseTarget = null; // { yaw, pitch }: the head eases towards it (used by the Head Pilot game)
    this.eyeScript = null; // (t) => eye-closure score: stand-in eyelids (used by the Blink Coach game)
    this._pose = null;
    this.gazeTarget = null; // { x, y } in degrees: stand-in eyes (used by the Eye Snake game)
    this._gaze = { x: 0, y: 0 };
    this.mouthTarget = null; // 'in' or 'blow': a stand-in mouth (used by the Blow Up game)
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async load() {}
  async startCamera() {}

  stopCamera() {
    this.pause();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._loop();
  }

  pause() {
    this.running = false;
    clearTimeout(this._timer);
  }

  setTask(task) {
    this.task = task;
    this._taskT0 = performance.now();
  }

  calibrateDistance(cm) {
    this.fNorm = 0.714 * (cm / 40);
    return this.fNorm;
  }

  _loop() {
    if (!this.running) return;
    this._emit(performance.now());
    this._timer = setTimeout(() => this._loop(), 1000 / Math.max(1, this.targetFps));
  }

  _emit(t) {
    const dt = this._lastT == null ? 0 : (t - this._lastT) / 1000;
    this._lastT = t;
    if (this.mode === 'play') this.fatigue = Math.min(1, this.fatigue + dt / 70);
    else if (this.mode === 'cooldown') this.fatigue = Math.max(0, this.fatigue - dt / 40);
    const f = this.fatigue;
    const noise = (k) => (Math.random() - 0.5) * k;

    const rate = this.task === 'blink' ? 55 : 17 - 11 * f; // blinks a minute
    if (t - this._lastBlink > this._nextBlink) {
      this._lastBlink = t;
      this._blinkAt = t;
      this._nextBlink = (60000 / rate) * (0.6 + Math.random() * 0.8);
    }
    const s = { t, face: true, simulated: true };
    s.blink = this.eyeScript ? this.eyeScript(t) : t - this._blinkAt < 230 ? 0.86 : 0.08 + Math.random() * 0.05;
    s.distanceCm = 40 - 15 * f + noise(1.5);
    s.irisPx = 24 * (40 / s.distanceCm);
    s.pitch = 4 + 22 * f + noise(2);
    s.yaw = noise(3);
    s.roll = noise(2);
    s.tilt = 15 + 18 * f + noise(1.5);
    s.gazeAway = 0.1;
    if (Math.floor(t / 1000) !== Math.floor((t - dt * 1000) / 1000)) s.luma = 105 + noise(6);

    const since = t - this._taskT0;
    if (this.task === 'far' && since > 600) {
      s.yaw = 38 + noise(4);
      s.gazeAway = 0.8;
    } else if (this.task === 'neck' && since > 400) {
      const phase = ((since - 400) / 2600) % 1;
      s.pitch -= 28 * Math.max(0, Math.sin(phase * 2 * Math.PI));
    }

    if (this.poseTarget) {
      const p = (this._pose ||= { yaw: s.yaw, pitch: s.pitch });
      const k = Math.min(1, dt * 5);
      p.yaw += (this.poseTarget.yaw - p.yaw) * k;
      p.pitch += (this.poseTarget.pitch - p.pitch) * k;
      s.yaw = p.yaw + noise(1.2);
      s.pitch = p.pitch + noise(1.2);
    } else this._pose = null;

    const look = this.gazeTarget || { x: 0, y: 0 };
    const kg = Math.min(1, dt * 18);
    this._gaze.x += (look.x - this._gaze.x) * kg;
    this._gaze.y += (look.y - this._gaze.y) * kg;
    // Eyes that stay on the target while the head wobbles, as real ones do.
    s.gaze = { x: this._gaze.x + 0.9 * s.yaw + noise(1), y: this._gaze.y - 0.65 * s.pitch + noise(1) };
    s.mouth = this.mouthTarget === 'blow' ? { width: 0.38 + noise(0.02), open: 0.04, pucker: 0.75 + noise(0.1) }
      : this.mouthTarget === 'in' ? { width: 0.52, open: 0.2 + noise(0.02), pucker: 0.1 }
        : { width: 0.55 + noise(0.02), open: 0.01, pucker: 0.08 };

    this.last = s;
    this.stats.frames++;
    this._times.push(t);
    while (this._times.length && this._times[0] < t - 2000) this._times.shift();
    this.stats.fps = this._times.length / 2;
    for (const fn of this.listeners) fn(s);
  }

  // Draws a simple animated face, with the same overlay as the real camera, so the preview
  // shows what the simulator is doing. It always says it is simulated.
  drawPreview(canvas, { mesh = true, hud = {} } = {}) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const s = this.last || { blink: 0.1, yaw: 0, pitch: 0 };
    ctx.fillStyle = '#16293a';
    ctx.fillRect(0, 0, W, H);
    const small = W < 420;
    const cx = W / 2 - (s.yaw || 0) * (W / 260);
    const cy = H / 2 + ((s.pitch || 0) - 4) * (H / 300) + (small ? H * 0.04 : 0);
    const rx = Math.min(W, H) * (small ? 0.2 : 0.22);
    const ry = rx * 1.3;
    if (mesh) ellipseMesh(ctx, cx, cy, rx, ry);
    ctx.lineWidth = Math.max(2, W / 160);
    ctx.strokeStyle = '#3ccfe0';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    const open = Math.max(0.08, 1 - (s.blink || 0));
    for (const side of [-1, 1]) {
      const ex = cx + side * rx * 0.42;
      const ey = cy - ry * 0.18;
      ctx.strokeStyle = '#eef3f5';
      ctx.beginPath();
      ctx.ellipse(ex, ey, rx * 0.22, rx * 0.13 * open, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (open > 0.3) {
        ctx.strokeStyle = '#ff7a50';
        ctx.beginPath();
        ctx.arc(ex, ey, rx * 0.08, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (s.mouth && this.mouthTarget) {
      ctx.strokeStyle = '#ffc35a';
      ctx.beginPath();
      ctx.ellipse(cx, cy + ry * 0.5, rx * 0.7 * s.mouth.width, rx * (0.06 + 1.2 * s.mouth.open), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (mesh) {
      drawVisionHud(ctx, W, H, { x: cx - rx, y: cy - ry, w: 2 * rx, h: 2 * ry }, s, {
        ...hud, footer: 'Simulated signals', footerColor: '#ffd166',
      });
    }
    if (small || !mesh) {
      ctx.fillStyle = '#ffd166';
      ctx.font = `600 ${Math.max(12, Math.round(W / 16))}px Rubik, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('Simulated signals', W / 2, Math.max(6, H * 0.05));
    }
  }
}
