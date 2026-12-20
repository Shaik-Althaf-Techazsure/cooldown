import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRONT, SIDE, landmarks } from '../js/fit/figure.js';
import { toBody, viewOf, coverage, frontReading, sideReading, rollOf, settle, makeCheck, findings, compare, daily, previousDay, levelOf, MEASURES } from '../js/fit/posture.js';
import { MOVES, MOVE_IDS, MoveWatcher, RepCounter, demoPose, simPose, fixText } from '../js/fit/moves.js';
import { FORM } from '../js/fit/form.js';

const near = (a, b, e = 0.6) => assert.ok(Math.abs(a - b) <= e, `${a} is not near ${b}`);
const body = (pose, o = {}, roll = 0) => toBody(landmarks(pose, o), o.vw || 480, o.vh || 640, roll);

test('the front view gives level shoulders, hips and head, with the right sides', () => {
  const b = body(FRONT);
  assert.equal(viewOf(b), 'front');
  assert.equal(coverage(b), 'full');
  const r = frontReading(b);
  for (const k of ['shoulders', 'head', 'sway']) near(r[k], 0, 0.1);
  const t = frontReading(body({ ...FRONT, st: 6, et: 5 }));
  near(t.shoulders, 6);
  near(t.head, 5);
  assert.match(MEASURES.shoulders.off(t.shoulders), /left shoulder sits higher/);
  near(frontReading(body({ ...FRONT, t: 5 })).sway, 5); // to the right of the picture: the person's own left
});

test('the side view reads forward as positive, whichever way the person faces', () => {
  const pose = { ...SIDE, n: 22, t: 7, lL: [-6, -6], lR: [-6, -6] };
  const b = body(pose);
  assert.equal(viewOf(b), 'side');
  const r = sideReading(b);
  near(r.headFwd, 22);
  near(r.trunk, 7);
  near(r.hipShift, 6);
  near(r.knees, 0, 1);
  const lm = landmarks(pose).map((p) => ({ ...p, x: 1 - p.x })); // facing the other way
  const l = sideReading(toBody(lm, 480, 640));
  near(l.headFwd, 22);
  near(l.trunk, 7);
});

test('a phone that leans to one side does not tilt the person', () => {
  const a = 6 / (180 / Math.PI); // the phone rolled clockwise by 6°, so the person leans right in the picture
  const vw = 480;
  const vh = 640;
  const lm = landmarks(FRONT, { vw, vh }).map((p) => {
    const x = (p.x - 0.5) * vw;
    const y = (p.y - 0.5) * vh;
    return { ...p, x: (x * Math.cos(a) - y * Math.sin(a)) / vw + 0.5, y: (x * Math.sin(a) + y * Math.cos(a)) / vh + 0.5 };
  });
  near(frontReading(toBody(lm, vw, vh)).sway, 6);
  const roll = rollOf({ x: -9.81 * Math.sin(a), y: 9.81 * Math.cos(a) }); // what Android's sensor says then
  near(roll, -6, 0.01);
  near(frontReading(toBody(lm, vw, vh, roll)).sway, 0, 0.1);
  near(frontReading(toBody(lm, vw, vh, roll)).shoulders, 0, 0.1);
  near(rollOf({ x: 9.81 * Math.sin(a), y: -9.81 * Math.cos(a) }), -6, 0.01); // iOS: both signs flipped
  assert.equal(rollOf({ x: 0.2, y: 0.4 }), null); // lying flat
});

test('missing feet mean an upper-body check, and no body means none', () => {
  const lm = landmarks(SIDE);
  for (const i of [25, 26, 27, 28]) lm[i].y = 1.3;
  const b = toBody(lm, 480, 640);
  assert.equal(coverage(b), 'upper');
  const r = sideReading(b);
  assert.equal(r.hipShift, null);
  assert.equal(r.knees, null);
  const c = makeCheck({ front: null, side: r });
  assert.ok(c.score > 90 && !('hipShift' in c.values) && !('shoulders' in c.values));
  assert.equal(toBody([], 480, 640), null);
  assert.equal(makeCheck({ front: null, side: null }).score, null);
});

test('settle takes the middle of shaky frames and says how much they wandered', () => {
  const frames = Array.from({ length: 41 }, () => sideReading(body({ ...SIDE, n: 18 }, { noise: 0.004 })));
  frames[7].headFwd = 70; // one bad frame
  const { values, spread } = settle(frames);
  near(values.headFwd, 18, 1);
  assert.ok(spread.headFwd < 3);
  assert.equal(settle([{ a: null }, { a: null }, { a: 1 }]).values.a, null);
});

test('straighter posture scores higher, and the biggest finding comes first', () => {
  const read = (f, s) => makeCheck({ front: frontReading(body({ ...FRONT, ...f })), side: sideReading(body({ ...SIDE, ...s })) });
  const good = read({}, { n: 5 });
  const bad = read({ st: 6 }, { n: 32, t: 9 });
  assert.ok(good.score >= 98, `${good.score}`);
  assert.ok(bad.score < 60, `${bad.score}`);
  const f = findings(bad);
  assert.equal(f[0].key, 'headFwd');
  assert.equal(f[0].level, 'clear');
  assert.ok(findings(good).every((x) => x.level === 'ok'));
  assert.equal(levelOf('headFwd', -10), 'ok'); // held back over the shoulders is fine
});

test('daily change: one check a day, small changes are the same, big ones are better or worse', () => {
  const day = 864e5;
  const now = new Date(2026, 11, 20, 18).getTime();
  const mk = (at, headFwd, trunk) => makeCheck({ at, front: null, side: { headFwd, trunk } });
  const checks = [mk(now - 2 * day, 26, 8), mk(now - day, 24, 8), mk(now - day + 3600e3, 23, 8), mk(now, 16, 9)];
  assert.equal(daily(checks).length, 3);
  assert.equal(previousDay(checks, now).values.headFwd, 23);
  const c = Object.fromEntries(compare(checks[3], previousDay(checks, now)).map((x) => [x.key, x]));
  assert.equal(c.headFwd.kind, 'better');
  assert.equal(c.headFwd.delta, -7);
  assert.equal(c.trunk.kind, 'same');
  assert.deepEqual(compare(checks[0], null), []);
});

test('every exercise has what its screen needs', () => {
  for (const [id, m] of Object.entries(MOVES)) {
    assert.ok(m.name && m.part && m.why && m.steps.length === 3 && m.secs > 0, id);
    assert.ok(m.demo.length >= 2, id);
    assert.ok(['reps', 'hold', 'stretch'].includes(m.count), id);
    if (m.count === 'reps') assert.ok(m.metric.length && m.hi > m.lo && m.more, id);
    if (m.count === 'stretch') assert.ok(m.hold && m.say.length === 2 && m.more && m.turn, id);
    assert.ok(FORM[id].see.length && FORM[id].faults.length, `${id} has no form rules`);
  }
});

// The figure that shows each exercise is also watched by the counter: what the app shows must be what it counts.
test('the camera counts the reps the figure does, and only those', () => {
  for (const id of MOVE_IDS.filter((k) => MOVES[k].count === 'reps')) {
    const m = MOVES[id];
    const w = new MoveWatcher(id);
    const perLoop = m.demo.length > 2 ? 2 : 1;
    const loop = Math.min(m.secs, 6) * perLoop;
    const still = m.demo[0];
    let t = 0;
    for (; t < 1; t += 1 / 20) w.feed(body(still, { noise: 0.003 }), t * 1000);
    assert.equal(w.reps, 0, `${id} counted while standing still`);
    const events = [];
    for (let u = 0; u < loop * 4 + 0.3; u += 1 / 20) {
      const r = w.feed(body(demoPose(id, u), { noise: 0.003 }), (t + u) * 1000);
      if (r.lost || r.fault || r.event === 'bad') events.push(r.cue);
    }
    assert.deepEqual(events, [], `${id} lost the figure`);
    assert.equal(w.reps, 4 * perLoop, `${id} counted ${w.reps}`);
  }
});

test('marching seen from the side is counted too, even when the model mixes up the legs', () => {
  const w = new MoveWatcher('march');
  let n = 0;
  for (let t = 0; t < 8.4; t += 1 / 20) {
    const k = Math.max(0, Math.sin((t / 1.4) * Math.PI * 2)); // a knee up every 1.4 s
    const lm = landmarks({ ...SIDE, lL: [80 * k, 2 * k] });
    if (++n % 9 === 0) for (const [a, b] of [[23, 24], [25, 26], [27, 28]]) [lm[a], lm[b]] = [lm[b], lm[a]];
    w.feed(toBody(lm, 480, 640), t * 1000);
  }
  assert.equal(w.reps, 6);
});

test('a low shuffle is not a march, and standing still counts nothing', () => {
  const w = new MoveWatcher('march');
  for (let t = 0; t < 10; t += 1 / 20) {
    const k = Math.sin((t / 1.4) * Math.PI * 2);
    const up = (x) => 1 - 0.14 * Math.max(0, x); // the thigh only a little shorter: the foot barely leaves the floor
    w.feed(toBody(landmarks({ ...FRONT, tL: up(k), tR: up(-k) }, { noise: 0.004 }), 480, 640), t * 1000);
  }
  assert.equal(w.reps, 0);
});

test('half reps are not counted, and the second one brings a cue', () => {
  const w = new MoveWatcher('squat');
  const half = (u) => {
    const a = MOVES.squat.demo[0];
    const b = MOVES.squat.demo[1];
    const k = 0.62 * (0.5 - Math.cos(u * Math.PI) / 2);
    return { ...a, t: a.t + (b.t - a.t) * k, lL: a.lL.map((v, i) => v + (b.lL[i] - v) * k), lR: a.lR.map((v, i) => v + (b.lR[i] - v) * k) };
  };
  const cues = [];
  for (let t = 0; t < 9; t += 1 / 20) {
    const r = w.feed(body(half(t)), t * 1000);
    if (r.cue) cues.push(r.cue);
  }
  assert.equal(w.reps, 0);
  assert.ok(cues.includes('Go a little lower'), cues.join());
});

test('the plank timer runs only while the body is straight', () => {
  const run = (pose, secs) => {
    const w = new MoveWatcher('plank');
    let cue = null;
    for (let t = 0; t <= secs; t += 1 / 20) cue = w.feed(body(pose, { size: 0.6 }), t * 1000).cue;
    return { held: w.held / 1000, cue };
  };
  const p = MOVES.plank.demo[0];
  near(run(p, 5).held, 5, 0.2);
  const high = run({ ...p, t: 120, n: 118, lL: [-50, -52], lR: [-50, -52] }, 3);
  assert.equal(high.held, 0);
  assert.equal(high.cue, 'Lower your hips a little');
  const standing = run(SIDE, 3);
  assert.equal(standing.held, 0);
});

test('the watcher asks for what it cannot see', () => {
  const w = new MoveWatcher('squat');
  assert.match(w.ready(null), /Step into/);
  const lm = landmarks(FRONT);
  for (const i of [27, 28]) lm[i].visibility = 0.1;
  assert.match(w.ready(toBody(lm, 480, 640)), /see your feet/);
  assert.match(new MoveWatcher('wall_push_up').ready(body(FRONT)), /side-on/);
  assert.match(new MoveWatcher('wall_angel').ready(body(SIDE)), /face the phone/);
});

// ---------- the coach: mistakes are named, and reps with mistakes are not counted ----------
const ease = (u) => u * u * (3 - 2 * u);
/** Goes from pose a to pose b and back, n times: secs to get there, rest at the end. Returns what the coach said. */
function doReps(id, a, b, { n = 3, go = 1.1, rest = null, hook, o = {} } = {}) {
  const w = new MoveWatcher(id);
  if (MOVES[id].close) o = { ...o, size: 1.4, ground: 1.55 }; // head to hips, as the app asks for
  const stay = rest ?? (MOVES[id].holdMs ? MOVES[id].holdMs / 1000 + 0.7 : 0.4);
  const one = 2 * go + stay + 0.6;
  const said = new Set();
  const faults = new Set();
  for (let t = 0; t < 1.2 + n * one; t += 1 / 20) {
    const u = Math.max(0, t - 1.2) % one;
    const k = t < 1.2 ? 0 : u < go ? u / go : u < go + stay ? 1 : u < 2 * go + stay ? 1 - (u - go - stay) / go : 0;
    const lm = landmarks(Object.fromEntries(Object.entries(b).map(([key, y]) => {
      const x = a[key] ?? (Array.isArray(y) ? [0, 0] : 0);
      return [key, Array.isArray(y) && typeof y[0] === 'number' ? y.map((v, i) => x[i] + (v - x[i]) * ease(k)) : typeof y === 'number' ? x + (y - x) * ease(k) : y];
    })), { noise: 0.002, ...o });
    hook?.(lm, ease(k));
    const r = w.feed(toBody(lm, 480, 640), t * 1000);
    if (r.cue && !r.calm) said.add(r.cue);
    if (r.fault) faults.add(r.fault.id);
  }
  return { reps: w.reps, missed: w.missed, said: [...said], faults: [...faults] };
}
const F = (x = {}) => ({ ...FRONT, ...x });
const S = (x = {}) => ({ ...SIDE, ...x });
const end = (id, x = {}, i = 1) => ({ ...MOVES[id].demo[i], ...x });
const from = (id, x = {}) => ({ ...MOVES[id].demo[0], ...x });
const squatF = (x = {}) => F({ tL: 0.42, tR: 0.42, lL: [32, -8], lR: [-32, 8], ...x });

test('done well, every rep counts and nothing is corrected', () => {
  const good = [
    ...MOVE_IDS.filter((id) => MOVES[id].count === 'reps').map((id) => [id, from(id), end(id)]),
    ['squat', F(), squatF()],
  ];
  for (const [id, a, b] of good) {
    for (const o of [{}, { size: 0.6, cx: 0.45 }, { noise: 0.004 }]) {
      const r = doReps(id, a, b, { o, go: MOVES[id].quick ? 0.4 : 1.1, rest: MOVES[id].quick ? 0.1 : null });
      assert.deepEqual(r.faults, [], `${id} was corrected: ${r.said}`);
      assert.equal(r.reps, 3, `${id}: ${JSON.stringify(r)}`);
    }
  }
});

test('each mistake is named, and the rep is not counted', () => {
  const up = (who, by) => (lm, k) => who.forEach((i) => (lm[i].y -= by * k));
  const wrong = [
    ['squat', 'knees_in', F(), squatF({ lL: [-20, 14], lR: [20, -14] })],
    ['squat', 'shift', F(), squatF({ lL: [-30, -30], lR: [-38, -38] })],
    ['squat', 'foot', F(), F(), { hook: (lm, k) => [26, 28, 30, 32].forEach((i) => (lm[i].y -= (i === 26 ? 0.1 : 0.3) * k)) }],
    ['squat', 'side', F(), squatF(), { hook: (lm, k) => lm.forEach((p, i) => { if (i < 23) p.x += 0.12 * k; }) }],
    ['squat', 'chest', from('squat'), end('squat', { t: 66, n: 60 })],
    ['squat', 'heels', from('squat'), end('squat', { foot: 34 })],
    ['hip_hinge', 'knees', from('hip_hinge'), end('hip_hinge', { lL: [52, -34], lR: [50, -36] })],
    ['wall_push_up', 'sag', from('wall_push_up'), end('wall_push_up', { t: 2, n: 4, lL: [-32, -32], lR: [-32, -32] })],
    ['wall_push_up', 'pike', from('wall_push_up'), end('wall_push_up', { t: 48, n: 46, lL: [-10, -10], lR: [-10, -10], aL: [40, 150], aR: [38, 150] })],
    ['wall_angel', 'even', from('wall_angel'), end('wall_angel', { aR: from('wall_angel').aR })],
    ['wall_angel', 'lean', from('wall_angel', { t: 13 }), end('wall_angel', { t: 13 })],
    ['side_bend', 'hips', from('side_bend'), end('side_bend', { lL: [-16, -16], lR: [-16, -16] })],
    ['side_bend', 'forward', from('side_bend'), end('side_bend'), { hook: (lm, k) => [0, 7, 8, 11, 12, 13, 14, 15, 16].forEach((i) => (lm[i].y += 0.075 * k)) }],
    ['march', 'lean', from('march', { t: 18 }), end('march', { t: 18 }), { go: 0.4, rest: 0.1 }],
    ['step_jack', 'step', from('step_jack'), end('step_jack', { lL: [3, 1], lR: [-3, -1] }), { go: 0.5, rest: 0.2 }],
    ['chin_tuck', 'nod', from('chin_tuck'), end('chin_tuck', { nod: 34 })],
    ['chin_tuck', 'body', from('chin_tuck'), end('chin_tuck', { t: -12, n: -6 })],
    ['shoulder_squeeze', 'shrug', from('shoulder_squeeze'), end('shoulder_squeeze'), { hook: up([11, 12, 13, 14, 15, 16], 0.045) }],
    ['shoulder_squeeze', 'elbows', from('shoulder_squeeze'), end('shoulder_squeeze', { aL: [-36, -26], aR: [-38, -28] })],
    ['shoulder_squeeze', 'lean', from('shoulder_squeeze'), end('shoulder_squeeze', { t: -16 })],
    ['calf_raise', 'knees', from('calf_raise'), end('calf_raise', { lL: [14, -14], lR: [14, -14] })],
    ['calf_raise', 'lean', from('calf_raise'), end('calf_raise', { t: 16, n: 16 })],
    ['glute_bridge', 'feet', from('glute_bridge', { lL: [112, 62], lR: [112, 62] }), end('glute_bridge', { lL: [104, 66], lR: [104, 66] })],
    ['cat_cow', 'hands', from('cat_cow', { aL: [34, 34], aR: [36, 36] }), end('cat_cow', { aL: [34, 34], aR: [36, 36] })],
    ['cat_cow', 'hips', from('cat_cow', { lL: [38, -88], lR: [36, -88] }), end('cat_cow', { lL: [38, -88], lR: [36, -88] })],
  ];
  for (const [id, fault, a, b, opt] of wrong) {
    const r = doReps(id, a, b, opt);
    assert.ok(r.faults.includes(fault), `${id} ${fault}: ${JSON.stringify(r)}`);
    assert.ok(r.said.includes(fixText(id, fault)), `${id} ${fault} was not said: ${r.said}`);
    assert.equal(r.reps, 0, `${id} ${fault} was still counted`);
  }
  // Every rule that stops a rep has a case above or in the stretch test.
  const tried = new Set([...wrong.map((x) => `${x[0]}.${x[1]}`), ...MOVE_IDS.filter((id) => MOVES[id].count !== 'reps').flatMap((id) => FORM[id].faults.map((f) => `${id}.${f.id}`)), 'step_jack.even']);
  const all = MOVE_IDS.flatMap((id) => [...FORM[id].faults.filter((f) => !f.soft), ...(FORM[id].miss || [])].map((f) => `${id}.${f.id}`));
  assert.deepEqual(all.filter((x) => !tried.has(x)), []);
});

test('a small fault is said but the rep still counts, and a corrected rep counts again', () => {
  const r = doReps('hip_hinge', from('hip_hinge'), end('hip_hinge', { n: 118 }));
  assert.ok(r.said.includes(fixText('hip_hinge', 'neck')));
  assert.equal(r.reps, 3);
  const w = new MoveWatcher('squat');
  const feed = (pose, t) => w.feed(body(pose), t * 1000);
  let t = 0;
  const rep = (deep) => {
    const seen = [];
    for (let u = 0; u < 3; u += 1 / 20, t += 1 / 20) {
      const k = Math.max(0, Math.sin((u / 3) * Math.PI * 1.15));
      const mix = (a, b) => (Array.isArray(b) ? b.map((v, i) => a[i] + (v - a[i]) * k) : typeof b === 'number' ? a + (b - a) * k : b);
      seen.push(feed(Object.fromEntries(Object.entries(deep).map(([key, v]) => [key, mix(F()[key], v)])), t));
    }
    return seen.filter((x) => x.event).map((x) => x.event);
  };
  for (; t < 1; t += 1 / 20) feed(F(), t);
  assert.deepEqual([rep(squatF()), rep(squatF({ lL: [-20, 14], lR: [20, -14] })), rep(squatF())], [['rep'], ['bad'], ['rep']]);
  assert.deepEqual([w.reps, w.missed], [2, ['knees_in']]);
});

test('the start is taken once the body is still, and again after moving to another spot', () => {
  const w = new MoveWatcher('calf_raise');
  const still = from('calf_raise');
  let t = 0;
  const bad = new Set();
  const go = (pose, secs, o = {}) => {
    for (const e = t + secs; t < e; t += 1 / 20) {
      const r = w.feed(toBody(landmarks(pose(t), { noise: 0.002, ...o }), 480, 640), t * 1000);
      if (r.fault) bad.add(r.fault.id);
    }
  };
  const raise = (t0) => (x) => Object.fromEntries(Object.entries(end('calf_raise')).map(([k, y]) => {
    const u = (x - t0) % 2.4;
    const q = ease(u < 0.6 ? u / 0.6 : u < 1.4 ? 1 : u < 2 ? (2 - u) / 0.6 : 0);
    const z = still[k] ?? (Array.isArray(y) ? [0, 0] : 0);
    return [k, Array.isArray(y) && typeof y[0] === 'number' ? y.map((v, i) => z[i] + (v - z[i]) * q) : typeof y === 'number' ? z + (y - z) * q : y];
  }));
  go((x) => S({ t: 40 - 40 * x, n: 40 - 30 * x }), 1); // straightens up while it gets into place
  go(() => still, 1.2);
  go(raise(t), 7.2);
  assert.deepEqual([w.reps, [...bad]], [3, []]);
  for (let i = 0; i < 60; i++, t += 1 / 20) w.feed(null, t * 1000);
  go(() => still, 1.2, { size: 0.6, cx: 0.4 }); // comes back further from the phone
  go(raise(t), 4.8, { size: 0.6, cx: 0.4 });
  assert.deepEqual([w.reps, [...bad]], [5, []]);
  go(() => still, 20, { size: 0.68, cx: 0.4 }); // steps closer without leaving the picture
  const before = w.reps;
  go(raise(t), 7.2, { size: 0.68, cx: 0.4 });
  assert.ok(w.reps >= before + 2, `stuck at ${w.reps}`);
});

test('a held exercise has to be held', () => {
  const r = doReps('chin_tuck', from('chin_tuck'), end('chin_tuck'), { rest: 0.2, go: 0.5 });
  assert.equal(r.reps, 0);
  assert.ok(r.said.some((x) => /Hold it for 3 seconds/.test(x)), r.said.join());
});

/** Holds a pose for some seconds and says what the stretch timer did. */
function holdFor(w, pose, from, secs, hook) {
  const cues = new Set();
  let last;
  for (let t = from; t < from + secs; t += 1 / 20) {
    const lm = landmarks(pose, { noise: 0.002 });
    hook?.(lm);
    last = w.feed(toBody(lm, 480, 640), t * 1000);
    if (last.cue) cues.add(last.cue);
  }
  return { cues: [...cues], last };
}

test('stretches: the timer runs only in the right position, and asks for the other side', () => {
  const w = new MoveWatcher('neck_stretch');
  const [mid0, left, , right] = MOVES.neck_stretch.demo;
  holdFor(w, mid0, 0, 1);
  holdFor(w, left, 1, 10);
  assert.equal(w.reps, 0);
  holdFor(w, left, 11, 11);
  assert.equal(w.reps, 1);
  assert.ok(holdFor(w, left, 22, 25).cues.includes('Now the other side'));
  assert.equal(w.reps, 1, 'the same side twice does not count');
  holdFor(w, right, 47, 22);
  assert.equal(w.reps, 2);

  const c = new MoveWatcher('chest_stretch');
  holdFor(c, end('chest_stretch'), 0, 21);
  assert.equal(c.reps, 1);

  const h = new MoveWatcher('hip_flexor');
  const back = holdFor(h, MOVES.hip_flexor.demo[0], 0, 5);
  assert.equal(h.stretch.ms, 0);
  assert.ok(back.cues.includes(MOVES.hip_flexor.more), back.cues.join());
  holdFor(h, MOVES.hip_flexor.demo[1], 5, 21);
  assert.equal(h.reps, 1);
  holdFor(h, SIDE, 26, 3); // gets up to change legs
  holdFor(h, MOVES.hip_flexor.demo[1], 29, 21);
  assert.equal(h.reps, 2);
});

test('stretches: each mistake stops the timer and is named', () => {
  const wrong = [
    ['neck_stretch', 'shoulder', end('neck_stretch', { st: 16 })],
    ['neck_stretch', 'lean', end('neck_stretch', { t: 14, n: 34 })],
    ['neck_stretch', 'turn', end('neck_stretch'), (lm) => ((lm[0].x += 0.07), (lm[0].y += 0.02))],
    ['chest_stretch', 'low', end('chest_stretch', { aL: [55, 178], aR: [-55, -178] })],
    ['chest_stretch', 'high', end('chest_stretch', { aL: [135, 178], aR: [-135, -178] })],
    ['chest_stretch', 'hands', end('chest_stretch', { aL: [92, 92], aR: [-92, -92] })],
    ['chest_stretch', 'lean', end('chest_stretch', { t: 14 })],
    ['hip_flexor', 'chest', end('hip_flexor', { t: 30 })],
  ];
  for (const [id, fault, pose, hook] of wrong) {
    const w = new MoveWatcher(id);
    const r = holdFor(w, pose, 0, 5, hook);
    assert.equal(r.last.fault?.id, fault, `${id} ${fault}: ${r.cues}`);
    assert.ok(w.stretch.ms < 400, `${id} ${fault} kept the timer running: ${w.stretch.ms}`);
  }
});

test('demo mode does each exercise well enough to be counted', () => {
  for (const id of MOVE_IDS) {
    const m = MOVES[id];
    const w = new MoveWatcher(id);
    const bad = [];
    for (let t = 0; t < (m.count === 'stretch' ? 56 : 26); t += 1 / 20) {
      const r = w.feed(body(simPose(id, t), { noise: 0.002, size: Math.abs(m.demo[0].t) > 60 ? 0.55 : 0.78 }), t * 1000);
      if ((r.fault && r.fault.id !== 'low') || r.event === 'bad' || r.event === 'early') bad.push(r.cue); // 'low': arms down between two doorway stretches
    }
    assert.deepEqual([...new Set(bad)], [], id);
    assert.ok(m.count === 'hold' ? w.held > 20000 : w.reps >= 2, `${id}: ${w.reps}`);
  }
});

test('RepCounter needs the full way up and the full way back', () => {
  const c = new RepCounter({ lo: 0.2, hi: 0.8 });
  const feed = (xs, t0 = 0) => xs.map((x, i) => c.feed(x, t0 + i * 100)).filter(Boolean);
  feed([0, 0.3, 0.9, 0.9, 0.9, 0.5, 0.5, 0.5]); // never comes back
  assert.equal(c.count, 0);
  assert.deepEqual(feed([0.1, 0, 0], 900), ['rep']);
  assert.equal(c.count, 1);
});

test('a kick, a sideways dip or a hidden foot never counts as a squat, and real squats still do', () => {
  // Points as a real player's clip gave them: standing, then one foot far up and the body tipped over.
  const run = (low, n = 3) => {
    const w = new MoveWatcher('squat');
    const all = [];
    for (let t = 0; t < 3 + n * 4; t += 0.05) {
      const k = t < 3 ? 0 : 0.5 - 0.5 * Math.cos(((t - 3) * 2 * Math.PI) / 4);
      const lm = landmarks(FRONT, { size: 0.7 }).map((p) => ({ ...p }));
      low(lm, k);
      const r = w.feed(toBody(lm, 480, 640), t * 1000);
      if (r.event) all.push([r.event, r.fault?.id]);
    }
    return { all, reps: w.reps, missed: w.missed };
  };
  const down = (lm, k) => { for (let i = 0; i < 25; i++) lm[i].y += 0.13 * k; };
  const good = run(down);
  assert.equal(good.reps, 3, JSON.stringify(good));
  const kick = run((lm, k) => {
    for (const i of [28, 30, 32]) lm[i].y -= 0.3 * k;
    lm[26].y -= 0.1 * k;
  });
  assert.equal(kick.reps, 0, JSON.stringify(kick));
  assert.ok(kick.missed.length >= 2 && kick.missed.every((x) => x === 'foot'), JSON.stringify(kick));
  const dip = run((lm, k) => {
    down(lm, k);
    for (let i = 0; i < 23; i++) lm[i].x += 0.12 * k;
  });
  assert.equal(dip.reps, 0, JSON.stringify(dip));
  assert.ok(dip.missed.includes('side'), JSON.stringify(dip));
  const cut = run((lm, k) => {
    down(lm, k);
    for (const i of [27, 28, 29, 30, 31, 32]) lm[i].y = 0.995;
  });
  assert.equal(cut.reps, 0);
});

test('chin tucks are not judged from across the room', () => {
  const w = new MoveWatcher('chin_tuck');
  assert.match(w.ready(body(MOVES.chin_tuck.demo[0], { size: 0.55 })), /Come closer/);
});
