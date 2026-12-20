// A jointed figure made from limb angles. The same figure shows how to do each exercise, draws the player's own
// posture after a check, and stands in for a person in demo mode and in the tests.

// Lengths as a share of body height, from shoulder joint to hip joint and so on.
export const LEN = { head: 0.062, neck: 0.15, torso: 0.29, upper: 0.17, fore: 0.155, thigh: 0.245, shin: 0.245, foot: 0.075 };
const R = Math.PI / 180;
const down = ([x, y], a, l) => [x + Math.sin(a * R) * l, y + Math.cos(a * R) * l];
const up = ([x, y], a, l) => [x + Math.sin(a * R) * l, y - Math.cos(a * R) * l];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

// Standing straight. t: trunk and n: neck, degrees from straight up. Arms and legs: [upper part, lower part], degrees
// from straight down. Positive leans to the right of the picture, which is forward in the side view. "L" is the
// person's own left, on the right of the picture when they face the camera. tL and tR: how long each thigh looks, less
// than 1 when the knee comes up towards the camera.
export const FRONT = { view: 'front', t: 0, n: 0, aL: [9, 5], aR: [-9, -5], lL: [3, 1], lR: [-3, -1], sw: 0.105, hw: 0.055, st: 0, ht: 0, et: 0, foot: 0, curve: 0, tL: 1, tR: 1 };
export const SIDE = { ...FRONT, view: 'side', aL: [2, 12], aR: [-4, 8], lL: [0, 0], lR: [0, 0], sw: 0.012, hw: 0.01 };

/** The pose between two poses, k from 0 to 1. */
export function between(a, b, k) {
  const out = { ...a };
  for (const key of Object.keys(b)) {
    const x = a[key] ?? 0;
    const y = b[key];
    out[key] = Array.isArray(y) ? y.map((v, i) => (x[i] ?? 0) + (v - (x[i] ?? 0)) * k) : typeof y === 'number' ? x + (y - x) * k : y;
  }
  return out;
}

/** Every joint of a pose, with the lowest one on the ground at y = 0 and the hips near x = 0. Up is negative. */
export function joints(p) {
  const L = LEN;
  const hip = [0, 0];
  const sh = up(hip, p.t, L.torso);
  const ear = up(sh, p.n, L.neck);
  const across = (c, half, tilt) => [[c[0] + Math.cos(tilt * R) * half, c[1] - Math.sin(tilt * R) * half], [c[0] - Math.cos(tilt * R) * half, c[1] + Math.sin(tilt * R) * half]];
  // Shoulders turn with the trunk, so a side bend tips them too.
  const [shL, shR] = across(sh, p.sw, p.st - (p.view === 'front' ? p.t : 0));
  const [hipL, hipR] = across(hip, p.hw, p.ht);
  const [earL, earR] = across(ear, p.view === 'front' ? 0.045 : 0.006, p.et - (p.view === 'front' ? p.n : 0));
  const face = p.view === 'side' ? 0.075 : 0;
  const look = p.nod ?? p.n; // which way the nose points: with the neck, unless the pose says otherwise
  const j = {
    nose: [ear[0] + Math.cos(look * R) * face + (p.view === 'front' ? Math.sin(p.n * R) * -0.01 : 0), ear[1] + Math.sin(look * R) * face + 0.012],
    earL, earR, shL, shR, hipL, hipR, sh, hip, ear,
  };
  for (const s of ['L', 'R']) {
    const out = s === 'L' ? 1 : -1;
    j[`el${s}`] = down(j[`sh${s}`], p[`a${s}`][0], L.upper);
    j[`wr${s}`] = down(j[`el${s}`], p[`a${s}`][1], L.fore);
    j[`kn${s}`] = down(j[`hip${s}`], p[`l${s}`][0], L.thigh * p[`t${s}`]);
    j[`an${s}`] = down(j[`kn${s}`], p[`l${s}`][1], L.shin);
    // The foot points forward (side view) or a little outward (front view), at right angles to the shin unless lifted.
    const flat = p.kneel?.includes(s) ? -90 : 0;
    const a = (p.view === 'side' ? 90 + flat : 35 * out) - p.foot;
    j[`toe${s}`] = down(j[`an${s}`], a, p.view === 'side' ? L.foot : 0.05);
    if (p.view === 'side' && !flat) j[`toe${s}`][1] += 0.03;
    j[`heel${s}`] = down(j[`an${s}`], p.view === 'side' ? -35 - p.foot : 0, 0.03);
  }
  const low = Math.max(...Object.values(j).map((q) => q[1]));
  for (const k of Object.keys(j)) j[k] = [j[k][0] + (p.x || 0), j[k][1] - low];
  return j;
}

const INDEX = { nose: 0, earL: 7, earR: 8, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16, hipL: 23, hipR: 24, knL: 25, knR: 26, anL: 27, anR: 28, heelL: 29, heelR: 30, toeL: 31, toeR: 32 };

/** The pose as the body model would report it: 33 points, 0 to 1 across a frame vw wide and vh high. */
export function landmarks(p, { vw = 480, vh = 640, size = 0.8, ground = 0.93, cx = 0.5, noise = 0 } = {}) {
  const j = joints(p);
  const jit = () => (noise ? (Math.random() - 0.5) * 2 * noise : 0);
  const at = ([x, y]) => ({ x: cx + ((x + jit()) * size * vh) / vw, y: ground + (y + jit()) * size, z: 0, visibility: 0.98 });
  const lm = Array.from({ length: 33 }, () => at(j.nose));
  for (const [k, i] of Object.entries(INDEX)) lm[i] = at(j[k]);
  return lm;
}

/**
 * Draws the figure standing at (x, y) in the canvas, h pixels tall. color is the near side; the far side is dimmer.
 * ghost draws a thin outline instead, for "this is straight".
 */
export function drawFigure(ctx, p, { x, y, h, color = '#3ccfe0', far = '#2b7f8f', ghost = false, mark = null } = {}) {
  const j = joints(p);
  const P = ([a, b]) => [x + a * h, y + b * h];
  const line = (pts, w, c) => {
    ctx.strokeStyle = c;
    ctx.lineWidth = Math.max(1, w * h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((q, i) => (i ? ctx.lineTo(...P(q)) : ctx.moveTo(...P(q))));
    ctx.stroke();
  };
  if (ghost) {
    ctx.save();
    ctx.setLineDash([4, 5]);
    line([mid(j.anL, j.anR), mid(j.knL, j.knR), j.hip, j.sh, j.ear], 0.004, color);
    ctx.restore();
    return j;
  }
  const limb = (s, c) => {
    line([j[`hip${s}`], j[`kn${s}`], j[`an${s}`]], 0.062, c);
    line([j[`an${s}`], j[`toe${s}`]], 0.036, c);
  };
  const arm = (s, c) => line([j[`sh${s}`], j[`el${s}`], j[`wr${s}`]], 0.044, c);
  const side = p.view === 'side';
  limb('R', side ? far : color);
  if (side) arm('R', far);
  else limb('L', color);
  // Trunk: a tapered shape from shoulders to hips, or a thick curve in the side view.
  ctx.fillStyle = color;
  if (side) {
    const m = mid(j.sh, j.hip);
    const n = [Math.cos(p.t * R), Math.sin(p.t * R)];
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.1 * h;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(...P(j.sh));
    ctx.quadraticCurveTo(...P([m[0] + n[0] * p.curve * 2, m[1] + n[1] * p.curve * 2]), ...P(j.hip));
    ctx.stroke();
  } else {
    ctx.beginPath();
    [j.shL, j.hipL, j.hipR, j.shR].forEach((q, i) => (i ? ctx.lineTo(...P(q)) : ctx.moveTo(...P(q))));
    ctx.closePath();
    ctx.lineWidth = 0.055 * h;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fill();
  }
  line([j.sh, j.ear], 0.045, color);
  ctx.beginPath();
  ctx.ellipse(...P(j.ear), LEN.head * h * (side ? 0.95 : 0.82), LEN.head * h * 1.15, (p.nod ?? p.n) * R, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (side) {
    line([j.ear, j.nose], 0.022, color); // the nose, so it is clear which way the figure faces
    limb('L', color);
    arm('L', '#8fe6ef');
  } else {
    arm('R', '#8fe6ef');
    arm('L', '#8fe6ef');
  }
  if (mark) {
    ctx.fillStyle = mark.color;
    ctx.beginPath();
    ctx.arc(...P(j[mark.at]), 0.026 * h, 0, Math.PI * 2);
    ctx.fill();
  }
  return j;
}
