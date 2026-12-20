// Unit tests for the camera tracker's safety net: a graphics driver that runs the model but never finds anything.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vision } from '../js/vision.js';

const FACE = { faceLandmarks: [[{ x: 0.5, y: 0.5 }]], faceBlendshapes: [], facialTransformationMatrixes: [] };
const NONE = { faceLandmarks: [] };
const model = (sees) => {
  const m = { closed: false, calls: 0, stamps: [] };
  m.detectForVideo = (_, ts) => {
    m.calls++;
    m.stamps.push(ts);
    return sees() ? FACE : NONE;
  };
  m.close = () => (m.closed = true);
  return m;
};
function tracker(gpuSees, cpuSees) {
  const v = new Vision({ readyState: 4, videoWidth: 640, videoHeight: 480 });
  const made = [];
  v._luma = () => 100;
  v.landmarker = model(gpuSees);
  v.delegate = 'GPU';
  v.running = true;
  v._onCpu = async () => (made.push(model(cpuSees)), made.at(-1));
  return { v, made, gpu: v.landmarker };
}
// Plays seconds of 15-a-second frames on a made-up clock.
async function play(v, seconds) {
  const real = performance.now;
  let t = (v._clock ??= 1000);
  performance.now = () => t;
  try {
    for (let i = 0; i < seconds * 15; i++) {
      t += 66;
      v._process();
      await new Promise((r) => setImmediate(r));
    }
  } finally {
    v._clock = t;
    performance.now = real;
  }
}

test('a GPU that never finds a face hands over to the processor, once the processor does', async () => {
  const { v, made, gpu } = tracker(() => false, () => true);
  await play(v, 2);
  assert.equal(made.length, 0, 'it waits a little first');
  await play(v, 2);
  assert.equal(v.delegate, 'CPU');
  assert.equal(made.length, 1);
  assert.equal(gpu.closed, true);
  assert.equal(made[0].closed, false);
  assert.equal(v.last.face, true);
  const ts = made[0].stamps;
  assert.ok(ts.every((x, i) => !i || x > ts[i - 1]), 'frame times only go forward');
});

test('a GPU that works is never doubted, even when the player looks away later', async () => {
  let there = true;
  const { v, made } = tracker(() => there, () => true);
  await play(v, 1);
  there = false;
  await play(v, 20);
  assert.equal(made.length, 0);
  assert.equal(v.delegate, 'GPU');
});

test('with nobody in the picture, it checks a few times and stops', async () => {
  const { v, made } = tracker(() => false, () => false);
  await play(v, 60);
  assert.equal(made.length, 5);
  assert.ok(made.every((m) => m.closed));
  assert.equal(v.delegate, 'GPU');
});
