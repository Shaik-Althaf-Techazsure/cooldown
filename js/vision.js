// Front-camera vision. MediaPipe Face Landmarker runs on this device (WebGL or WASM).
// Each frame is read in memory, turned into a few numbers, and dropped. No frame is stored or sent.
import { CDN, IRIS_MM, DEFAULT_FNORM } from './config.js';
import { drawVisionHud } from './overlay.js';
import { eyeGaze, mouthShape } from './arcade/gestures.js';

// Face oval landmark indices, for drawing the outline in previews.
const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149,
  150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
// Eye outlines, each a closed loop around the eyelids.
const EYES = [
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
];
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const DEG = 180 / Math.PI;

export class Vision {
  constructor(video) {
    this.video = video;
    this.kind = 'real';
    this.simulated = false;
    this.landmarker = null;
    this.stream = null;
    this.running = false;
    this.targetFps = 15;
    this.fNorm = null;
    this.delegate = null;
    this.status = 'idle';
    this.mode = 'idle'; // play | cooldown | idle (used by the simulator only)
    this.listeners = new Set();
    this.last = null;
    this.lastLandmarks = null;
    this.stats = { fps: 0, inferMs: 0, frames: 0 };
    this._times = [];
    this._lastTs = 0;
    this._lastRun = 0;
    this._lumaAt = 0;
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setTask() {
    /* used by the simulator only */
  }

  // Loads once; calls made while it is loading share the same promise.
  load() {
    if (!this._loading) {
      this._loading = this._load().catch((err) => {
        this._loading = null;
        this.status = 'error';
        throw err;
      });
    }
    return this._loading;
  }

  async _load() {
    if (this.landmarker) return;
    // MediaPipe reads camera frames through WebGL, even when the model itself runs on the processor.
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) {
      throw Object.assign(new Error('WebGL is turned off in this browser'), { name: 'NoWebGLError' });
    }
    this.status = 'loading';
    const mod = await import(`${CDN.tasksVision}/vision_bundle.mjs`);
    const fileset = await mod.FilesetResolver.forVisionTasks(`${CDN.tasksVision}/wasm`);
    this._onCpu = () => this._create(mod, fileset, 'CPU');
    try {
      this.landmarker = await this._create(mod, fileset, 'GPU');
      this.delegate = 'GPU';
    } catch (err) {
      console.warn('GPU delegate failed, using CPU', err);
      this.landmarker = await this._onCpu();
      this.delegate = 'CPU';
    }
    this.status = 'ready';
  }

  _create(mod, fileset, delegate) {
    return mod.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: CDN.faceModel, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  }

  async startCamera() {
    if (this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('No camera API'), { name: 'NotSupportedError' });
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    if (!this.video.videoWidth) await new Promise((r) => this.video.addEventListener('loadedmetadata', r, { once: true }));
  }

  stopCamera() {
    this.pause();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.lastLandmarks = null;
  }

  start() {
    if (this.running || !this.landmarker || !this.stream) return;
    this.running = true;
    this._emptySince = null;
    this._tries = 0;
    this._schedule();
  }

  pause() {
    this.running = false;
  }

  _schedule() {
    if (!this.running) return;
    const v = this.video;
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback((now) => this._frame(now));
    else requestAnimationFrame((now) => this._frame(now));
  }

  _frame(now) {
    if (!this.running) return;
    if (now - this._lastRun >= 1000 / this.targetFps - 2) {
      this._lastRun = now;
      this._process();
    }
    this._schedule();
  }

  _process() {
    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth) return;
    let ts = performance.now();
    if (ts <= this._lastTs) ts = this._lastTs + 1;
    this._lastTs = ts;
    let result;
    const t0 = performance.now();
    try {
      result = this.landmarker.detectForVideo(v, ts);
      this.errors = 0;
    } catch (err) {
      // Report the failure as a no-face sample, so screens can say so instead of waiting forever.
      this.errors = (this.errors || 0) + 1;
      this.lastError = err;
      if (this.errors === 1) console.warn('detect failed', err);
      const s = { t: ts, face: false, error: true };
      this.last = s;
      for (const fn of this.listeners) fn(s);
      return;
    }
    if ((result.faceLandmarks || result.landmarks)?.length) this._proved = true;
    else if (!this._proved && this.delegate === 'GPU') this._doubt(ts);
    const dt = performance.now() - t0;
    this.stats.inferMs = this.stats.inferMs ? this.stats.inferMs * 0.9 + dt * 0.1 : dt;
    this.stats.frames++;
    this._times.push(ts);
    while (this._times.length && this._times[0] < ts - 2000) this._times.shift();
    this.stats.fps = this._times.length / 2;
    const sample = this._toSample(result, ts);
    this.last = sample;
    for (const fn of this.listeners) fn(sample);
  }

  // Some graphics drivers run the model without an error but never find anything. While the GPU has not found a
  // single face (or hand), the processor looks at a frame now and then; if it finds one, it takes over.
  async _doubt(ts) {
    this._emptySince ??= ts;
    this._tries ??= 0;
    if (this._checking || this._tries >= 5 || ts - this._emptySince < 2500) return;
    this._checking = true;
    this._tries++;
    let cpu = null;
    try {
      cpu = await this._onCpu();
      if (this._proved || !this.running || !this.video.videoWidth) return;
      const r = cpu.detectForVideo(this.video, ++this._lastTs);
      if (!(r.faceLandmarks || r.landmarks)?.length) return;
      console.warn('The GPU finds nothing, but the processor does: using the processor');
      const gpu = this.landmarker;
      this.landmarker = cpu;
      this.delegate = 'CPU';
      cpu = null;
      gpu.close();
    } catch (err) {
      console.warn('Processor check failed', err);
    } finally {
      cpu?.close();
      this._emptySince = null;
      this._checking = false;
    }
  }

  _toSample(res, t) {
    const v = this.video;
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    const s = { t, face: false };
    if (t - this._lumaAt > 1000) {
      this._lumaAt = t;
      s.luma = this._luma();
    }
    const lm = res?.faceLandmarks?.[0];
    this.lastLandmarks = lm || null;
    if (!lm) return s;
    s.face = true;

    const bs = {};
    for (const c of res.faceBlendshapes?.[0]?.categories || []) bs[c.categoryName] = c.score;
    s.blink = ((bs.eyeBlinkLeft ?? 0) + (bs.eyeBlinkRight ?? 0)) / 2;
    s.gazeAway = Math.max(
      bs.eyeLookOutLeft ?? 0, bs.eyeLookOutRight ?? 0, bs.eyeLookInLeft ?? 0,
      bs.eyeLookInRight ?? 0, bs.eyeLookUpLeft ?? 0, bs.eyeLookUpRight ?? 0,
    );

    s.gaze = eyeGaze(lm, vw, vh, bs);
    s.mouth = mouthShape(lm, vw, vh, bs);

    // Viewing distance from the iris: its width is nearly the same in everyone (about 11.7 mm).
    if (lm.length > 477) {
      const px = (a, b) => Math.hypot((lm[a].x - lm[b].x) * vw, (lm[a].y - lm[b].y) * vh);
      s.irisPx = (px(469, 471) + px(474, 476)) / 2;
      if (s.irisPx > 1) {
        const f = (this.fNorm || DEFAULT_FNORM) * Math.max(vw, vh);
        s.distanceCm = (f * IRIS_MM) / s.irisPx / 10;
      }
    }

    // Head pose from the facial transformation matrix (4x4). The face looks along +Z; Y is up.
    // Pitch is positive when the head tips down. The translation sits in the last column, so its
    // position tells us whether the array is column-major or row-major.
    const m = res.facialTransformationMatrixes?.[0]?.data;
    if (m && m.length >= 16) {
      const colMajor = Math.abs(m[12]) + Math.abs(m[13]) + Math.abs(m[14]) >= Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11]);
      const at = (r, c) => (colMajor ? m[c * 4 + r] : m[r * 4 + c]);
      const n = Math.hypot(at(0, 2), at(1, 2), at(2, 2)) || 1;
      const fx = at(0, 2) / n;
      const fy = at(1, 2) / n;
      const fz = at(2, 2) / n;
      s.pitch = -Math.asin(Math.max(-1, Math.min(1, fy))) * DEG;
      s.yaw = Math.atan2(fx, fz) * DEG;
      s.roll = Math.atan2(at(1, 0), at(0, 0)) * DEG;
    }
    return s;
  }

  _luma() {
    try {
      const c = (this._lc ||= Object.assign(document.createElement('canvas'), { width: 32, height: 24 }));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(this.video, 0, 0, 32, 24);
      const d = ctx.getImageData(0, 0, 32, 24).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      return sum / (d.length / 4);
    } catch {
      return null;
    }
  }

  // Sets the focal length from the iris size while the player holds the phone at a known distance.
  calibrateDistance(cm, irisPx) {
    const v = this.video;
    if (!irisPx || !v.videoWidth) return null;
    this.fNorm = (cm * 10 * irisPx) / IRIS_MM / Math.max(v.videoWidth, v.videoHeight);
    return this.fNorm;
  }

  // Draws the camera view, mirrored like a selfie, with what the model sees: the face outline,
  // a light mesh of landmarks, the eyelids and irises, and live tags from the latest reading.
  drawPreview(canvas, { mesh = true, hud = {}, lips = null } = {}) {
    const v = this.video;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    if (!v.videoWidth) {
      ctx.fillStyle = '#16293a';
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const scale = Math.max(W / v.videoWidth, H / v.videoHeight);
    const dw = v.videoWidth * scale;
    const dh = v.videoHeight * scale;
    const ox = (W - dw) / 2;
    const oy = (H - dh) / 2;
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(v, ox, oy, dw, dh);
    const lm = this.lastLandmarks;
    let box = null;
    if (mesh && lm) {
      const P = (i) => [ox + lm[i].x * dw, oy + lm[i].y * dh];
      const lw = Math.max(1.2, W / 260);
      // Darken the frame a little so the overlay reads clearly.
      ctx.fillStyle = 'rgba(11,21,29,.28)';
      ctx.fillRect(0, 0, W, H);
      // A light mesh: every fourth landmark as a dot.
      ctx.fillStyle = 'rgba(60,207,224,.55)';
      const r = Math.max(0.8, W / 420);
      for (let i = 0; i < Math.min(468, lm.length); i += 4) {
        const [x, y] = P(i);
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
      ctx.lineWidth = lw;
      ctx.strokeStyle = 'rgba(60,207,224,.85)';
      const loop = (ids) => {
        ctx.beginPath();
        ids.forEach((i, k) => {
          const [x, y] = P(i);
          if (k) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        });
        ctx.closePath();
        ctx.stroke();
      };
      loop(FACE_OVAL);
      ctx.strokeStyle = '#eef3f5';
      EYES.forEach(loop);
      if (lips) {
        ctx.strokeStyle = lips; // the breathing game: the mouth, in a colour that shows what it sees
        ctx.lineWidth = lw * 2.2;
        loop(LIPS);
        ctx.lineWidth = lw;
      }
      if (lm.length > 477) {
        ctx.strokeStyle = '#ff7a50';
        for (const [c, a, b] of [[468, 469, 471], [473, 474, 476]]) {
          const [cx, cy] = P(c);
          const rr = Math.hypot(P(a)[0] - P(b)[0], P(a)[1] - P(b)[1]) / 2;
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(2, rr), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      // The face box, flipped back into screen coordinates for the tags.
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const i of FACE_OVAL) {
        const [x, y] = P(i);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      box = { x: W - x1, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    ctx.restore();
    if (mesh) drawVisionHud(ctx, W, H, box, this.last, hud);
  }
}
