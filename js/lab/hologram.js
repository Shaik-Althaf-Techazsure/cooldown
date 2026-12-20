// Draws a body made of points of light, from the 3D joints of the person in front of the camera. WebGL, no libraries.
import { add, sub, mul, dot, cross, unit, len, lerp } from './body3d.js';

const VS = `attribute vec3 p; attribute vec4 c; attribute float s; uniform mat4 m; uniform float k; varying vec4 v;
void main(){ gl_Position = m * vec4(p, 1.0); gl_PointSize = clamp(s * k / gl_Position.w, 1.0, 40.0); v = c; }`;
const FS = `precision mediump float; varying vec4 v; uniform float dot_; uniform float glow;
void main(){ float a = 1.0; if (dot_ > 0.5) { float d = length(gl_PointCoord - 0.5) * 2.0; a = smoothstep(1.0, 0.15, d); } gl_FragColor = vec4(v.rgb * v.a * a * glow, 1.0); }`;

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Limbs: from, to, thickness at each end in metres, how many points, and how much each end belongs to a knee.
const LIMBS = [];
for (const s of ['L', 'R']) {
  LIMBS.push([`sh${s}`, `el${s}`, 0.05, 0.037, 330], [`el${s}`, `wr${s}`, 0.037, 0.026, 280], [`wr${s}`, `in${s}`, 0.03, 0.02, 120]);
  LIMBS.push([`hip${s}`, `kn${s}`, 0.082, 0.054, 560, 'up'], [`kn${s}`, `an${s}`, 0.054, 0.034, 430, 'down'], [`heel${s}`, `toe${s}`, 0.034, 0.026, 150]);
}
const TORSO = 1700;
const HEAD = 620;
const NECK = 150;
const COOL = [0.12, 0.72, 0.95];
const WARM = [1.0, 0.62, 0.12];
const HOT = [1.0, 0.16, 0.14];
/** From calm blue through amber to red as the load grows. */
export const heat = (x) => (x < 0.55 ? lerp(COOL, WARM, smooth(0.22, 0.55, x)) : lerp(WARM, HOT, smooth(0.55, 0.9, x)));

export class Hologram {
  constructor(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw Object.assign(new Error('WebGL is turned off'), { name: 'NoWebGLError' });
    Object.assign(this, { canvas, gl, yaw: 0, pitch: 0.12, n: 0 });
    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const pr = gl.createProgram();
    gl.attachShader(pr, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(pr, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || 'shader');
    gl.useProgram(pr);
    this.u = { m: gl.getUniformLocation(pr, 'm'), k: gl.getUniformLocation(pr, 'k'), dot: gl.getUniformLocation(pr, 'dot_'), glow: gl.getUniformLocation(pr, 'glow') };
    this.data = new Float32Array(10000 * 8);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    for (const [name, size, at] of [['p', 3, 0], ['c', 4, 3], ['s', 1, 7]]) {
      const l = gl.getAttribLocation(pr, name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, 32, at * 4);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    // Every point keeps its own place on the body, so the skin does not flicker.
    const r = () => Math.random();
    this.seed = Array.from({ length: LIMBS.reduce((a, l) => a + l[4], 0) + TORSO + NECK + HEAD }, () => [r(), r() * Math.PI * 2, 0.9 + 0.1 * Math.sqrt(r()), r()]);
  }

  put(p, c, a, s) {
    const i = this.n * 8;
    if (i + 8 > this.data.length) return;
    this.data.set([p[0], p[1], p[2], c[0], c[1], c[2], a, s], i);
    this.n++;
  }

  /** Draws the points put so far: as lines between pairs (strength `lines`), as dots of light (`dots`), or both. */
  flush(lines, dots) {
    const { gl } = this;
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.n * 8), gl.DYNAMIC_DRAW);
    for (const [mode, glow, dot] of [[gl.LINES, lines, 0], [gl.POINTS, dots, 1]]) {
      if (!glow) continue;
      gl.uniform1f(this.u.dot, dot);
      gl.uniform1f(this.u.glow, glow);
      gl.drawArrays(mode, 0, this.n);
    }
    this.n = 0;
  }

  /** Sets up the eye: it circles the body at `yaw`, looking slightly down. */
  aim(W, H) {
    const f = 1 / Math.tan((36 * Math.PI) / 360);
    const asp = W / H;
    const far = Math.max(3.55, 1.95 / asp + 1); // a narrow screen steps back so that stretched arms still fit
    const [cy, sy, cp, sp] = [Math.cos(this.yaw), Math.sin(this.yaw), Math.cos(this.pitch), Math.sin(this.pitch)];
    // rows of rotation (yaw, then pitch), around a point at hip height
    const rx = [cy, 0, sy];
    const ry = [sy * sp, cp, -cy * sp];
    const rz = [-sy * cp, sp, cy * cp];
    const at = [0, 0.93, 0];
    const tx = -dot(rx, at);
    const ty = -dot(ry, at);
    const tz = -dot(rz, at) - far;
    const A = f / asp;
    const [n, z] = [0.1, 12];
    const q = (z + n) / (n - z);
    const w = (2 * z * n) / (n - z);
    this.m = [A * rx[0], f * ry[0], q * rz[0], -rz[0], A * rx[1], f * ry[1], q * rz[1], -rz[1], A * rx[2], f * ry[2], q * rz[2], -rz[2], A * tx, f * ty, q * tz + w, -tz];
    this.eye = rz; // from the body to the eye
    this.gl.uniformMatrix4fv(this.u.m, false, new Float32Array(this.m));
    this.gl.uniform1f(this.u.k, H * f * 0.5);
  }

  /** Where a point in the room lands on the canvas, in canvas pixels. */
  project(p) {
    const m = this.m;
    const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return [(x / w * 0.5 + 0.5) * this.canvas.width, (0.5 - y / w * 0.5) * this.canvas.height];
  }

  /**
   * j: joints with the floor at y = 0. load: { neck, back, knees }. centre: the weight centre. trails: lists of past
   * points of a hand or foot. fade: 0 to 1, for a body coming into view.
   */
  draw({ j, load, centre = null, level = null, trails = [], t = 0, fade = 1 }) {
    const { gl, canvas } = this;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.016, 0.043, 0.066, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.aim(canvas.width, canvas.height);

    for (let i = -6; i <= 6; i++) {
      for (const [a, b] of [[[i * 0.2, 0, -1.2], [i * 0.2, 0, 1.2]], [[-1.2, 0, i * 0.2], [1.2, 0, i * 0.2]]]) {
        const edge = 0.3 * (1 - Math.abs(i) / 7);
        const mid = lerp(a, b, 0.5);
        this.put(a, COOL, 0, 1);
        this.put(mid, COOL, edge, 1);
        this.put(mid, COOL, edge, 1);
        this.put(b, COOL, 0, 1);
      }
    }
    this.flush(1, 0);
    if (!j) return;

    const scan = ((t / 3200) % 1) * 2.3 - 0.15;
    const at = { neck: heat(load.neck), back: heat(load.back), knees: heat(load.knees) };
    let k = 0;
    const skin = (p, n, col, seen, size = 0.0145) => {
      const s = this.seed[k % this.seed.length];
      const rim = 1 - Math.abs(dot(n, this.eye)); // edges glow, as on a hologram
      const line = Math.exp(-(((p[1] - scan) / 0.028) ** 2));
      const a = (0.24 + 0.95 * rim * rim + 0.6 * line + 0.12 * Math.sin(t / 300 + s[3] * 40)) * (0.12 + 0.88 * seen) * fade;
      this.put(p, col, Math.max(0.02, a), size);
    };
    const seenOf = (...names) => smooth(0.3, 0.7, Math.min(...names.map((n) => j.v[n] ?? 1)));
    const side = (d) => {
      const u = unit(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]));
      return [u, cross(d, u)];
    };
    for (const [from, to, r0, r1, count, knee] of LIMBS) {
      const a = j[from];
      const d = sub(j[to], a);
      const dir = unit(d);
      const [u, w] = side(dir);
      const seen = seenOf(from, to);
      for (let i = 0; i < count; i++, k++) {
        const [f, th, r] = this.seed[k];
        const n = add(mul(u, Math.cos(th)), mul(w, Math.sin(th)));
        const belly = knee ? 1 + 0.16 * Math.sin(Math.PI * Math.min(1, f * (knee === 'up' ? 1.1 : 1.6))) : 1;
        const near = knee === 'up' ? smooth(0.55, 0.95, f) : knee === 'down' ? 1 - smooth(0.05, 0.45, f) : 0;
        skin(add(add(a, mul(d, f)), mul(n, (r0 + (r1 - r0) * f) * r * belly)), n, near ? lerp(COOL, at.knees, near) : COOL, seen);
      }
    }
    // The trunk: a soft box from the shoulders to the hips that twists with both.
    const spine = sub(j.hip, j.sh);
    const ws = len(sub(j.shL, j.shR)) / 2 + 0.028;
    const wh = len(sub(j.hipL, j.hipR)) / 2 + 0.062;
    const trunkSeen = seenOf('shL', 'shR');
    const left0 = unit(sub(j.shL, j.shR));
    const left1 = unit(sub(j.hipL, j.hipR));
    const down = unit(spine);
    for (let i = 0; i < TORSO; i++, k++) {
      const [f0, th, r] = this.seed[k];
      const f = -0.07 + 1.2 * f0;
      const end = f < 0.03 ? Math.sqrt(Math.max(0, 1 - ((0.03 - f) / 0.1) ** 2)) : f > 1 ? Math.sqrt(Math.max(0, 1 - ((f - 1) / 0.14) ** 2)) : 1;
      const left = unit(lerp(left0, left1, Math.max(0, Math.min(1, f))));
      const front = unit(cross(left, down));
      const half = (ws + (wh - ws) * Math.max(0, Math.min(1, f))) * (1 - 0.15 * Math.sin(Math.PI * Math.max(0, Math.min(1, f))));
      const c = Math.sign(Math.cos(th)) * Math.abs(Math.cos(th)) ** 0.7;
      const n = unit(add(mul(left, Math.cos(th)), mul(front, Math.sin(th) * 1.3)));
      const p = add(add(j.sh, mul(spine, f)), add(mul(left, c * half * end * r), mul(front, Math.sin(th) * 0.11 * end * r)));
      skin(p, n, lerp(COOL, at.back, smooth(0.3, 0.85, f)), trunkSeen);
    }
    // Neck and head
    const earLeft = unit(sub(j.earL, j.earR));
    const ahead = unit(sub(sub(j.nose, j.ear), mul(earLeft, dot(sub(j.nose, j.ear), earLeft))));
    const top = unit(cross(ahead, earLeft)[1] > 0 ? cross(ahead, earLeft) : mul(cross(ahead, earLeft), -1));
    const head = add(j.ear, add(mul(top, 0.035), mul(ahead, 0.012)));
    const headSeen = seenOf('nose');
    const nd = sub(j.ear, j.sh);
    const [nu, nw] = side(unit(nd));
    for (let i = 0; i < NECK; i++, k++) {
      const [f, th, r] = this.seed[k];
      const n = add(mul(nu, Math.cos(th)), mul(nw, Math.sin(th)));
      skin(add(add(j.sh, mul(nd, f * 0.8)), mul(n, 0.055 * r)), n, at.neck, headSeen);
    }
    for (let i = 0; i < HEAD; i++, k++) {
      const [f, th, r] = this.seed[k];
      const y = 2 * f - 1;
      const ring = Math.sqrt(1 - y * y);
      const n = unit(add(add(mul(earLeft, ring * Math.cos(th)), mul(top, y)), mul(ahead, ring * Math.sin(th))));
      const jaw = y < 0 ? 1 + 0.18 * y : 1;
      skin(add(head, add(add(mul(earLeft, ring * Math.cos(th) * 0.077 * r * jaw), mul(top, y * 0.118 * r)), mul(ahead, ring * Math.sin(th) * 0.096 * r))), n, lerp(COOL, at.neck, 0.75 * smooth(0.45, -0.7, y)), headSeen);
    }
    this.flush(0.16, 0.85); // a faint web over the body, and the dots on top
    for (const tr of trails) {
      // Only a moving hand leaves light behind: on a still one all the points would pile up into a white dot.
      const far = tr.reduce((a, p) => Math.max(a, len(sub(p, tr[0]))), 0);
      const glow = 0.5 * fade * smooth(0.12, 0.45, far);
      if (glow > 0.01) tr.forEach((p, i) => this.put(p, [0.75, 0.95, 1], ((i + 1) / tr.length) ** 2 * glow, 0.006 + 0.016 * (i / tr.length)));
    }
    // Where the weight lands between the feet
    if (centre) {
      const col = level == null ? COOL : Math.abs(level - 0.5) < 0.12 ? [0.2, 0.95, 0.5] : WARM;
      for (let i = 0; i < 26; i++) this.put([centre[0], (centre[1] * i) / 26, centre[2]], col, 0.22 * fade, 0.008);
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * Math.PI * 2;
        for (const r of [0.055, 0.1 + 0.03 * ((t / 1400) % 1)]) this.put([centre[0] + Math.cos(a) * r, 0.002, centre[2] + Math.sin(a) * r], col, (r < 0.06 ? 0.55 : 0.4 * (1 - ((t / 1400) % 1))) * fade, 0.011);
      }
      this.put(centre, col, 0.9 * fade, 0.05);
    }
    this.flush(0, 1);
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
