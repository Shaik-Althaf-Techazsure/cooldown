// Unit tests for the hands-free controls: where the eyes look, the shape of the mouth, and two fingers.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eyeGaze, totalGaze, GazeStick, mouthShape, MouthSense, twoFingers, Snap, Steady, DIRS } from '../js/arcade/gestures.js';

const W = 640;
const H = 480;
const noise = (() => {
  let s = 7; // repeatable
  return (k) => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * k;
})();

// A made-up face, in pixels of an unmirrored camera picture. look: how far the irises move, in eye widths.
function face({ look = [0, 0], tilt = 0, mouthW = 50, mouthOpen = 1 } = {}) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  const put = (i, x, y) => (lm[i] = { x: (320 + x * c - y * s) / W, y: (240 + x * s + y * c) / H });
  put(33, -45, 0);
  put(133, -15, 0);
  put(362, 15, 0);
  put(263, 45, 0);
  put(468, -30 + look[0] * 30, look[1] * 30);
  put(473, 30 + look[0] * 30, look[1] * 30);
  put(61, -mouthW / 2, 60);
  put(291, mouthW / 2, 60);
  put(13, 0, 60 - mouthOpen / 2);
  put(14, 0, 60 + mouthOpen / 2);
  return lm;
}

test('eye gaze: picture-right is the player’s left, and a tilted head is not a glance', () => {
  const mid = eyeGaze(face(), W, H);
  assert.ok(Math.abs(mid.x) < 1e-9 && Math.abs(mid.y) < 1e-9);
  assert.ok(eyeGaze(face({ look: [0.1, 0] }), W, H).x < -5, 'iris to the right of the picture: looking to the player’s left');
  assert.ok(eyeGaze(face({ look: [-0.1, 0] }), W, H).x > 5);
  assert.ok(eyeGaze(face({ look: [0, 0.1] }), W, H).y > 5, 'iris lower: looking down');
  const tilted = eyeGaze(face({ tilt: 0.4 }), W, H);
  assert.ok(Math.abs(tilted.x) < 1e-6 && Math.abs(tilted.y) < 1e-6);
  // The model's own scores point the same way.
  assert.ok(eyeGaze(face(), W, H, { eyeLookOutRight: 0.6, eyeLookInLeft: 0.6 }).x > 5);
  assert.ok(eyeGaze(face(), W, H, { eyeLookUpLeft: 0.6, eyeLookUpRight: 0.6 }).y < -5);
  assert.equal(eyeGaze(face().slice(0, 468), W, H), null, 'no irises, no gaze');
  assert.equal(eyeGaze(null, W, H), null);
});

test('turning the head while still looking at the same spot is not a glance', () => {
  // Head 20° to the left (positive yaw), eyes back to the right as they read in photos: still on the screen.
  assert.deepEqual(totalGaze({ gaze: { x: 18, y: 0 }, yaw: 20, pitch: 0 }), { x: 0, y: 0 });
  // Head 20° down, eyes back up.
  assert.deepEqual(totalGaze({ gaze: { x: 0, y: -13 }, yaw: 0, pitch: 20 }), { x: 0, y: 0 });
  assert.equal(totalGaze({ yaw: 3 }), null);
});

function readyStick(k = 1) {
  const st = new GazeStick();
  st.setMiddle(Array.from({ length: 30 }, () => ({ x: 2 + noise(k), y: -1 + noise(k) })));
  const far = { left: [-12, 0], right: [12, 0], up: [0, -7], down: [0, 8] };
  for (const d of DIRS) assert.ok(st.setReach(d, Array.from({ length: 30 }, () => ({ x: 2 + far[d][0] + noise(k), y: -1 + far[d][1] + noise(k) }))), d);
  return { st, far };
}

test('gaze stick: each glance turns once, and resting in the middle never turns', () => {
  const { st, far } = readyStick();
  for (let i = 0; i < 600; i++) assert.equal(st.update({ x: 2 + noise(3), y: -1 + noise(3) }), null);
  for (const d of ['up', 'right', 'down', 'left', 'left']) {
    const got = [];
    for (let i = 0; i < 12; i++) got.push(st.update({ x: 2 + far[d][0] + noise(1), y: -1 + far[d][1] + noise(1) }));
    for (let i = 0; i < 6; i++) got.push(st.update({ x: 2 + noise(1), y: -1 + noise(1) }));
    assert.deepEqual(got.filter(Boolean), [d]);
  }
  // One bad frame does nothing.
  assert.equal(st.update({ x: 30, y: 0 }), null);
  assert.equal(st.update({ x: 2, y: -1 }), null);
  assert.equal(st.update(null), null);
});

test('gaze stick: a direction that cannot be told from the middle is reported, and the middle follows slow drift', () => {
  const st = new GazeStick();
  st.setMiddle(Array.from({ length: 30 }, () => ({ x: noise(4), y: noise(4) })));
  assert.equal(st.setReach('up', Array.from({ length: 30 }, () => ({ x: noise(4), y: -1 + noise(2) }))), false);
  assert.equal(st.clear.up, false);
  // Its opposite fills in, so a weak reading one way does not stop the game.
  assert.ok(st.setReach('down', Array.from({ length: 30 }, () => ({ x: noise(1), y: 14 + noise(1) }))));
  assert.equal(st.settle(), 1);
  assert.equal(st.reach.up, st.reach.down);
  const { st: d } = readyStick();
  for (let i = 0; i < 1200; i++) assert.equal(d.update({ x: 2 + (i / 1200) * 8 + noise(0.5), y: -1 }), null, `frame ${i}`);
  assert.ok(d.cx > 7, `the middle moved to ${d.cx}`);
});

test('mouth: rest is not a blow; rounded lips are; a wide smile and an open mouth are not', () => {
  const m = (o, bs) => mouthShape(face(o), W, H, bs);
  const sense = new MouthSense();
  sense.setRest(Array.from({ length: 20 }, () => m({}, { mouthPucker: 0.1 })));
  const rest = m({}, { mouthPucker: 0.12 });
  const blow = m({ mouthW: 35, mouthOpen: 4 }, { mouthPucker: 0.8 });
  const open = m({ mouthW: 48, mouthOpen: 24 }, { mouthPucker: 0.05 });
  const smile = m({ mouthW: 62, mouthOpen: 6 }, { mouthPucker: 0 });
  assert.deepEqual([rest, blow, open, smile].map((x) => sense.blowing(x)), [false, true, false, false]);
  assert.deepEqual([rest, blow, open, smile].map((x) => sense.breathingIn(x)), [false, true, true, false]);
  assert.equal(sense.blowing(null), false);
  // It is relative to the player: a naturally small mouth at rest is not a blow.
  const small = new MouthSense();
  small.setRest([m({ mouthW: 37 }, { mouthPucker: 0.35 })]);
  assert.equal(small.blowing(m({ mouthW: 37 }, { mouthPucker: 0.35 })), false);
});

// A made-up hand with the index and middle fingers up; gap is the distance between their tips in pixels.
function hand({ gap = 50, at = [320, 200], up = true, size = 1 } = {}) {
  const p = Array.from({ length: 21 }, () => [0, 100]);
  Object.assign(p, {
    0: [0, 160], 4: [-25, 60], 5: [-22, 70], 6: [-24, 40], 7: [-25, 20], 8: [-gap / 2, 0],
    9: [0, 66], 10: [2, 34], 11: [3, 14], 12: [gap / 2, 0], 17: [36, 84],
  });
  if (!up) Object.assign(p, { 8: [-10, 85], 12: [5, 85] });
  return p.map(([x, y]) => ({ x: (at[0] + x * size) / W, y: (at[1] + y * size) / H }));
}

test('two fingers: the aim is mirrored like a selfie, and size does not change the gap', () => {
  const a = twoFingers(hand({ at: [160, 120] }), W, H);
  assert.ok(Math.abs(a.x - 0.75) < 1e-9 && Math.abs(a.y - 0.25) < 1e-9);
  assert.equal(a.ready, true);
  assert.ok(Math.abs(twoFingers(hand({ size: 0.5 }), W, H).gap - a.gap) < 1e-9);
  assert.equal(twoFingers(hand({ up: false }), W, H).ready, false, 'a fist does not aim');
  assert.equal(twoFingers([], W, H), null);
});

test('snap: fires once per close, not while held shut, and ignores small wobbles', () => {
  const s = new Snap();
  let t = 0;
  const feed = (gap, n) => Array.from({ length: n }, () => s.update(gap + noise(0.02), (t += 33))).filter(Boolean).length;
  assert.equal(feed(0.55, 20), 0);
  assert.equal(feed(0.2, 30), 1);
  assert.equal(feed(0.55, 10), 0);
  assert.equal(feed(0.47, 10), 0, 'a small wobble');
  assert.equal(feed(0.2, 3), 1);
  // A player who opens less, after a while, still shoots.
  feed(0.4, 400);
  assert.equal(feed(0.18, 5), 1);
  // Fingers that were never apart do not shoot.
  const c = new Snap();
  assert.equal(Array.from({ length: 60 }, (_, i) => c.update(0.2, i * 33)).filter(Boolean).length, 0);
});

test('steady aim: calms a still hand and keeps up with a fast one', () => {
  const f = new Steady();
  let t = 0;
  let p;
  const still = [];
  for (let i = 0; i < 90; i++) {
    p = f.update(0.5 + noise(0.02), 0.5, (t += 33));
    if (i > 30) still.push(p[0]);
  }
  assert.ok(Math.max(...still) - Math.min(...still) < 0.011, 'jitter at least halved');
  for (let i = 0; i < 6; i++) p = f.update(0.9, 0.5, (t += 33));
  assert.ok(p[0] > 0.82, `after 0.2 s it is at ${p[0]}`);
  assert.deepEqual(f.update(0.1, 0.2, t + 5000), [0.1, 0.2], 'a hand that comes back starts afresh');
});
