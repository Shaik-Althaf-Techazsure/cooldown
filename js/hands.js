// Finger tracking for the hands-free games: MediaPipe Hand Landmarker on the front camera, on this device.
// Like the face model, each frame is read in memory, turned into a few numbers, and dropped.
import { CDN } from './config.js';
import { Vision } from './vision.js';
import { twoFingers } from './arcade/gestures.js';

const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14],
  [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];

/** Draws a hand: lines for the bones, big dots on the two fingers that aim. P(i) gives a landmark's place. */
function drawHand(ctx, W, P) {
  ctx.lineWidth = Math.max(1.5, W / 90);
  ctx.strokeStyle = 'rgba(60,207,224,.85)';
  for (const [a, b] of BONES) {
    ctx.beginPath();
    ctx.moveTo(...P(a));
    ctx.lineTo(...P(b));
    ctx.stroke();
  }
  for (const i of [8, 12]) {
    ctx.fillStyle = '#ffc35a';
    ctx.beginPath();
    ctx.arc(...P(i), Math.max(3, W / 28), 0, Math.PI * 2);
    ctx.fill();
  }
}

export class HandVision extends Vision {
  _create(mod, fileset, delegate) {
    return mod.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: CDN.handModel, delegate },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }

  _toSample(res, t) {
    const lm = res?.landmarks?.[0] || null;
    this.lastLandmarks = lm;
    const f = twoFingers(lm, this.video.videoWidth, this.video.videoHeight);
    return f ? { t, hand: true, ...f } : { t, hand: false };
  }

  drawPreview(canvas) {
    const v = this.video;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#16293a';
    ctx.fillRect(0, 0, W, H);
    if (!v.videoWidth) return;
    const k = Math.max(W / v.videoWidth, H / v.videoHeight);
    const dw = v.videoWidth * k;
    const dh = v.videoHeight * k;
    const ox = (W - dw) / 2;
    const oy = (H - dh) / 2;
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(v, ox, oy, dw, dh);
    const lm = this.lastLandmarks;
    if (lm) drawHand(ctx, W, (i) => [ox + lm[i].x * dw, oy + lm[i].y * dh]);
    ctx.restore();
  }
}

/** Stand-in fingers for demo mode and tests. The game sets target (0 to 1) and calls snap(). */
export class SimHands {
  constructor() {
    this.kind = 'sim';
    this.simulated = true;
    this.targetFps = 30;
    this.listeners = new Set();
    this.target = { x: 0.5, y: 0.5 };
    this.p = { x: 0.5, y: 0.6 };
    this.snapAt = -1e9;
    this.gap = 0.55;
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  snap() {
    this.snapAt = performance.now();
  }

  start() {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const t = performance.now();
      const noise = () => (Math.random() - 0.5) * 0.008;
      this.p.x += (this.target.x - this.p.x) * 0.2;
      this.p.y += (this.target.y - this.p.y) * 0.2;
      const since = t - this.snapAt;
      this.gap = since < 200 ? 0.2 : 0.55;
      const s = { t, hand: true, simulated: true, x: this.p.x + noise(), y: this.p.y + noise(), gap: this.gap + noise(), thumb: 0.25, ready: true };
      for (const fn of this.listeners) fn(s);
    }, 1000 / this.targetFps);
  }

  stopCamera() {
    clearInterval(this.timer);
  }

  drawPreview(canvas) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#16293a';
    ctx.fillRect(0, 0, W, H);
    const s = H * 0.5;
    const spread = this.gap * 0.5;
    const pts = [[0, 0.5], [0.22, 0.36], [0.3, 0.2], [0.22, 0.08], [0.12, 0.05]];
    for (const [k, x] of [[0, 0.16], [1, 0.04], [2, -0.07], [3, -0.17]]) {
      const tip = k === 0 ? spread : k === 1 ? -spread + 0.2 : x;
      const len = k < 2 ? [-0.18, -0.32, -0.46] : [-0.1, -0.02, 0.04];
      pts.push([x, 0], [x + (tip - x) * 0.4, len[0]], [x + (tip - x) * 0.7, len[1]], [tip, len[2]]);
    }
    drawHand(ctx, W, (i) => [this.p.x * W + pts[i][0] * s, this.p.y * H * 0.6 + H * 0.3 + pts[i][1] * s]);
    ctx.fillStyle = '#ffd166';
    ctx.font = `600 ${Math.max(12, Math.round(W / 16))}px Rubik, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Simulated signals', W / 2, H * 0.04);
  }
}
