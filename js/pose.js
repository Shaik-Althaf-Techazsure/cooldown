// Body tracking for the posture coach: MediaPipe Pose Landmarker on the front camera, on this device.
// Like the face and hand models, each frame is read in memory, turned into a few numbers, and dropped.
import { CDN } from './config.js';
import { Vision } from './vision.js';
import { landmarks, SIDE, between } from './fit/figure.js';

const BONES = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [7, 11], [8, 12]];
const DOTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

const JOINT = { nose: [0], ear: [7, 8], sh: [11, 12], el: [13, 14], wr: [15, 16], hip: [23, 24], kn: [25, 26], an: [27, 28], heel: [29, 30] };

/** Draws the joints over the picture. bad: joints to show in red, because they need fixing. plumb adds the line from ear to ankle, and a true vertical to compare it with. */
function drawBody(ctx, lm, P, W, { color = '#3ccfe0', plumb = null, bad = null } = {}) {
  const red = new Set((bad || []).flatMap((n) => JOINT[n] || []));
  const seen = (i) => (lm[i].visibility ?? 1) >= 0.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, W / 90);
  for (const [a, b] of BONES) {
    if (!seen(a) || !seen(b)) continue;
    const off = red.has(a) || red.has(b);
    ctx.strokeStyle = off ? '#ff5d5d' : color;
    ctx.lineWidth = Math.max(2.5, W / 90) * (off ? 1.7 : 1);
    ctx.beginPath();
    ctx.moveTo(...P(a));
    ctx.lineTo(...P(b));
    ctx.stroke();
  }
  ctx.fillStyle = '#eef3f5';
  for (const i of DOTS) {
    if (!seen(i)) continue;
    ctx.beginPath();
    ctx.arc(...P(i), Math.max(3, W / 95), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#ff5d5d';
  ctx.lineWidth = Math.max(3, W / 110);
  for (const i of red) {
    if (!seen(i)) continue;
    ctx.beginPath();
    ctx.arc(...P(i), Math.max(9, W / 26) * (1 + 0.16 * Math.sin(performance.now() / 110)), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (!plumb) return;
  const m = (a, b) => [(P(a)[0] + P(b)[0]) / 2, (P(a)[1] + P(b)[1]) / 2];
  const line = [m(7, 8), m(11, 12), m(23, 24), ...(seen(27) || seen(28) ? [m(27, 28)] : [])];
  ctx.strokeStyle = plumb;
  ctx.lineWidth = Math.max(3, W / 80);
  ctx.beginPath();
  line.forEach((q, i) => (i ? ctx.lineTo(...q) : ctx.moveTo(...q)));
  ctx.stroke();
  const foot = line[line.length - 1];
  ctx.setLineDash([W / 60, W / 45]);
  ctx.strokeStyle = 'rgba(255,255,255,.75)';
  ctx.lineWidth = Math.max(1.5, W / 220);
  ctx.beginPath();
  ctx.moveTo(foot[0], foot[1]);
  ctx.lineTo(foot[0], line[0][1] - W / 12);
  ctx.stroke();
  ctx.setLineDash([]);
}

export class PoseVision extends Vision {
  constructor(video) {
    super(video);
    this.targetFps = 20;
  }

  _create(mod, fileset, delegate) {
    return mod.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: CDN.poseModel, delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }

  _toSample(res, t) {
    const lm = res?.landmarks?.[0] || null;
    this.lastLandmarks = lm;
    return { t, lm, world: res?.worldLandmarks?.[0] || null, vw: this.video.videoWidth, vh: this.video.videoHeight }; // world: the same points in metres, in 3D
  }

  /** The camera picture, mirrored like a selfie, with the joints on top. */
  drawPreview(canvas, opts = {}) {
    const v = this.video;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#0a141c';
    ctx.fillRect(0, 0, W, H);
    if (!v.videoWidth) return;
    // All of the picture, not a crop: the player needs to see whether their feet are in it.
    const k = Math.min(W / v.videoWidth, H / v.videoHeight);
    const dw = v.videoWidth * k;
    const dh = v.videoHeight * k;
    const ox = (W - dw) / 2;
    const oy = (H - dh) / 2;
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(v, ox, oy, dw, dh);
    const lm = this.lastLandmarks;
    if (lm) drawBody(ctx, lm, (i) => [ox + lm[i].x * dw, oy + lm[i].y * dh], Math.min(dw, dh), opts);
    ctx.restore();
  }
}

/** Stand-in body for demo mode and tests: a figure that does whatever `act` says. act(seconds) returns a pose. */
export class SimPose {
  constructor() {
    this.kind = 'sim';
    this.simulated = true;
    this.targetFps = 20;
    this.listeners = new Set();
    this.act = () => SIDE;
    this.at = performance.now();
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Changes what the figure does, easing over from what it was doing. */
  play(act) {
    this.from = this.pose;
    this.act = act;
    this.at = performance.now();
  }

  start() {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const t = performance.now();
      const s = (t - this.at) / 1000;
      const to = this.act(s);
      this.pose = this.from && s < 0.5 && this.from.view === to.view ? between(this.from, to, s / 0.5) : to;
      this.lastLandmarks = landmarks(this.pose, { noise: 0.002, size: Math.abs(this.pose.t) > 60 ? 0.55 : 0.78 }) /* lying poses are wide */;
      for (const fn of this.listeners) fn({ t, lm: this.lastLandmarks, vw: 480, vh: 640, simulated: true });
    }, 1000 / this.targetFps);
  }

  pause() {
    clearInterval(this.timer);
  }

  stopCamera() {
    clearInterval(this.timer);
  }

  drawPreview(canvas, opts = {}) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#16293a';
    ctx.fillRect(0, 0, W, H);
    const k = Math.min(W / 480, H / 640);
    const dw = 480 * k;
    const dh = 640 * k;
    const lm = this.lastLandmarks;
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    if (lm) {
      const P = (i) => [(W - dw) / 2 + lm[i].x * dw, (H - dh) / 2 + lm[i].y * dh];
      drawBody(ctx, lm, P, dw, opts);
      const head = [(P(7)[0] + P(8)[0]) / 2, (P(7)[1] + P(8)[1]) / 2];
      ctx.strokeStyle = opts.color || '#3ccfe0';
      ctx.lineWidth = Math.max(2.5, dw / 90);
      ctx.beginPath();
      ctx.arc(...head, dh * 0.045, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = '#ffd166';
    ctx.font = `600 ${Math.max(12, Math.round(W / 26))}px Rubik, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Simulated signals', W / 2, H * 0.84); // clear of the bar at the bottom
  }
}
