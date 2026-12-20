import test from 'node:test';
import assert from 'node:assert/strict';
import { PulseReader, FS, NEED_S } from '../js/lab/pulse.js';
import { joints3, upright, loads, angles, balance, facing, SteadyBody, Tall, P } from '../js/lab/body3d.js';

// ---------- pulse ----------
/** A repeatable random number, so a failing case can be looked at again. */
function rng(seed) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}
/** Skin as a camera sees it: base colour x light, plus a pulse that is strongest in green, plus sensor noise. Looks once a second, as the app does. */
function film(reader, { bpm = 72, amp = 0.004, noise = 0.06, light = 0.004, sway = 0, fps = 30, secs = 40, seed = 1, skin = [190, 140, 115] } = {}) {
  const n = rng(seed);
  let walk = 0;
  let phase = 0;
  let looked = 0;
  reader.last = { ok: false, why: 'short' };
  for (let k = 0; k < secs * fps; k++) {
    const t = (k / fps) * 1000 + n() * 2;
    const rate = bpm * (1 + 0.02 * Math.sin((2 * Math.PI * k) / fps / 11)); // a heart is never a metronome
    phase += (2 * Math.PI * rate) / 60 / fps;
    const beat = Math.sin(phase) + 0.35 * Math.sin(2 * phase + 0.8);
    walk = 0.995 * walk + light * 0.1 * n();
    const glow = 1 + walk + sway * Math.sin((2 * Math.PI * k) / fps / 3.1);
    reader.add(t, [1, 0.9, 0.8, 0.9].map((q) => skin.map((c, ch) => c * glow * (1 + amp * [0.33, 0.77, 0.53][ch] * beat * q) + noise * n())));
    if (reader.seconds >= 30 && t - looked > 990 && !reader.last.ok) {
      looked = t;
      reader.last = reader.result();
    }
  }
  return reader;
}

test('finds the pulse from 48 to 165 beats a minute, for light and dark skin', () => {
  for (const bpm of [48, 57, 66, 72, 84, 97, 118, 140, 165]) {
    for (const skin of [[210, 165, 140], [150, 100, 78], [92, 62, 50]]) {
      const r = film(new PulseReader(), { bpm, skin, seed: bpm }).last;
      assert.ok(r.ok, `${bpm} ${skin}: ${JSON.stringify(r)}`);
      assert.ok(Math.abs(r.bpm - bpm) <= 3, `${bpm} ${skin} read as ${r.bpm}`);
    }
  }
});

test('changing room light and small sways do not hide it, nor does a camera that slows to 15 frames', () => {
  for (const o of [{ light: 0.02 }, { sway: 0.015 }, { fps: 15 }, { fps: 24, light: 0.01, sway: 0.01 }]) {
    const r = film(new PulseReader(), { bpm: 76, amp: 0.005, seed: 5, ...o }).last;
    assert.ok(r.ok && Math.abs(r.bpm - 76) <= 4, `${JSON.stringify(o)}: ${JSON.stringify(r)}`);
  }
});

test('with no pulse in the picture it gives no number', () => {
  let wrong = 0;
  for (let seed = 1; seed <= 60; seed++) if (film(new PulseReader(), { amp: 0, noise: 0.1, seed }).last.ok) wrong++;
  assert.ok(wrong <= 1, `${wrong} of 60 recordings of nothing gave a pulse`);
});

/** Harder: colour drift of its own on every patch, sudden jumps, head sway, and 75 seconds of trying, as in the app. */
function tries(bpm, seed, amp = 0.004) {
  const n = rng(seed);
  const r = new PulseReader();
  const own = [0, 1, 2, 3].map(() => [0, 0, 0]);
  const all = [0, 0, 0];
  let [jump, next, phase] = [0, 8, 0];
  for (let k = 0; k < 75 * 30; k++) {
    const t = k / 30;
    phase += (2 * Math.PI * bpm) / 60 / 30;
    const beat = bpm ? Math.sin(phase) + 0.35 * Math.sin(2 * phase + 0.8) : 0;
    if (t > next) {
      jump += 0.015 * n();
      next = t + 11;
    }
    for (let c = 0; c < 3; c++) all[c] = 0.97 * all[c] + 0.0003 * n();
    r.add(t * 1000, own.map((o, p) => [150, 100, 78].map((s, c) => {
      o[c] = 0.97 * o[c] + 0.0002 * n();
      return s * (1 + jump * [1, 0.9, 0.8][c] + 0.007 * Math.sin(t * 1.7) * [1, 0.97, 0.94][c] + all[c] + o[c]) * (1 + amp * [0.33, 0.77, 0.53][c] * beat * [1, 0.9, 0.8, 0.9][p]) + 0.04 * n();
    })));
    if (t > 30 && k % 30 === 0) {
      const x = r.result();
      if (x.ok) return x.bpm;
    }
  }
  return null;
}
test('jumps, drifting light and many tries do not turn noise into a pulse, nor hide a real one', () => {
  const wrong = Array.from({ length: 24 }, (_, i) => tries(0, 400 + i)).filter((x) => x != null);
  assert.ok(wrong.length <= 1, `no pulse, but read ${wrong}`);
  for (const bpm of [54, 68, 83, 110]) assert.ok(Math.abs(tries(bpm, bpm) - bpm) <= 4, `${bpm}`);
});

test('too short, too slow, or with a gap: no result', () => {
  assert.equal(film(new PulseReader(), { secs: 15 }).result().why, 'short');
  assert.equal(film(new PulseReader(), { fps: 8 }).result().why, 'slow');
  const r = film(new PulseReader(), {});
  r.add(r.t[r.t.length - 1] + 1500, r.c[0]);
  assert.equal(r.t.length, 1);
  assert.ok(NEED_S * FS > 500);
});

// ---------- the body in 3D ----------
/** A standing body in the model's own axes (x to the right of the picture, y down, z away), hips in the middle. */
function world(o = {}) {
  const w = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  // bend: the upper body forward; knee: how far the thighs go forward; head: the head forward of the neck, all degrees.
  const { bend = 0, knee = 0, head = 0, shift = 0, armDown = true, feet = 0.15 } = o;
  const R = Math.PI / 180;
  const set = (n, x, y, z) => Object.assign(w[P[n]], { x, y, z });
  const up = (q, deg, l) => [q[0], q[1] - Math.cos(deg * R) * l, q[2] - Math.sin(deg * R) * l]; // forward is towards the phone
  const sh = up([0, 0, 0], bend, 0.5);
  const ear = up(sh, bend + head, 0.2);
  for (const [s, k] of [['L', 1], ['R', -1]]) {
    set(`hip${s}`, k * 0.1 + shift, 0, 0);
    set(`sh${s}`, k * 0.18 + shift, sh[1], sh[2]);
    set(`ear${s}`, k * 0.07 + shift, ear[1], ear[2]);
    set(`el${s}`, k * 0.2 + shift, sh[1] + (armDown ? 0.28 : 0), sh[2] - (armDown ? 0 : 0.28));
    set(`wr${s}`, k * 0.2 + shift, sh[1] + (armDown ? 0.53 : 0), sh[2] - (armDown ? 0 : 0.53));
    const kn = [k * feet, Math.cos(knee * R) * 0.42, -Math.sin(knee * R) * 0.42];
    set(`kn${s}`, kn[0], kn[1], kn[2]);
    const an = [k * feet, kn[1] + Math.cos(knee * 0.4 * R) * 0.42, kn[2] + Math.sin(knee * 0.4 * R) * 0.42];
    set(`an${s}`, ...an);
    set(`heel${s}`, an[0], an[1] + 0.05, an[2] + 0.04);
    set(`toe${s}`, an[0], an[1] + 0.06, an[2] - 0.16);
    set(`in${s}`, k * 0.2 + shift, w[P[`wr${s}`]].y + 0.08, w[P[`wr${s}`]].z);
  }
  set('nose', shift, ear[1], ear[2] - 0.1);
  return w;
}

test('loads: almost nothing when standing, the full amount in each reference pose, and more the further you go', () => {
  const at = (o) => loads(joints3(world(o)));
  const stand = at({});
  assert.ok(stand.neck < 0.05 && stand.back < 0.05 && stand.knees < 0.05, JSON.stringify(stand));
  assert.ok(Math.abs(at({ bend: 90 }).back - 1) < 0.05);
  assert.ok(Math.abs(at({ head: 90 }).neck - 1) < 0.01);
  assert.ok(Math.abs(at({ head: 30 }).neck - 0.5) < 0.01);
  const squat = at({ knee: 90, bend: 40 });
  assert.ok(squat.knees > 0.6 && squat.knees < 1.6, JSON.stringify(squat));
  let before = -1;
  for (const bend of [0, 15, 30, 45, 60, 75, 90]) {
    const b = at({ bend }).back;
    assert.ok(b > before);
    before = b;
  }
  assert.ok(at({ armDown: false }).back > stand.back + 0.1, 'arms held out in front load the back');
});

test('angles are real 3D angles, whichever way the person turns', () => {
  const turn = (deg) => (q) => [q[0] * Math.cos(deg) + q[2] * Math.sin(deg), q[1], -q[0] * Math.sin(deg) + q[2] * Math.cos(deg)];
  for (const a of [0, 0.5, 1.2, 2.5]) {
    const x = angles(joints3(world({ knee: 60 }), turn(a)));
    assert.ok(Math.abs(x.kneeL - 96) < 1 && Math.abs(x.kneeR - 96) < 1, JSON.stringify(x));
    assert.ok(x.elbowL > 175);
  }
});

test('a phone that leans back does not make the person lean', () => {
  const tilt = (20 * Math.PI) / 180;
  // What the camera of a phone leaning back by 20 degrees sees of someone standing straight.
  const w = world().map((p) => ({ ...p, y: p.y * Math.cos(tilt) + p.z * Math.sin(tilt), z: -p.y * Math.sin(tilt) + p.z * Math.cos(tilt) }));
  const g = { x: 0, y: 9.81 * Math.cos(tilt), z: 9.81 * Math.sin(tilt) };
  const raw = loads(joints3(w)).back;
  const fixed = loads(joints3(w, upright(g))).back;
  assert.ok(raw > 0.2, `${raw}`);
  assert.ok(fixed < 0.05, `${fixed}`);
  assert.ok(loads(joints3(w, upright({ x: 0, y: -g.y, z: -g.z }))).back < 0.05, 'the other sign convention');
});

test('standing tall first takes out the lean that one camera imagines, and real moves still count', () => {
  // The camera sees everyone 20 degrees forward when they face it.
  const lean = (o) => world(o).map((p) => ({ ...p, z: p.z + 0.36 * Math.min(0, p.y) }));
  const tall = new Tall();
  const first = joints3(lean({}));
  assert.ok(loads(first).back > 0.25);
  let t = 0;
  for (; !tall.done; t += 50) tall.learn(first, t);
  assert.ok(t < 1500, `${t}`);
  const s = loads(tall.fix(first));
  assert.ok(s.back < 0.06 && s.neck < 0.06, JSON.stringify(s));
  const bent = loads(tall.fix(joints3(lean({ bend: 50 })))).back;
  assert.ok(Math.abs(bent - loads(joints3(world({ bend: 50 }))).back) < 0.12, `${bent}`);
  // From the side nothing is changed.
  const turn = (q) => [q[2], q[1], -q[0]];
  assert.ok(Math.abs(loads(tall.fix(joints3(world({ bend: 60 }), turn))).back - loads(joints3(world({ bend: 60 }))).back) < 0.02);
  // Bent over, arms up or moving: it waits, then goes on without.
  const other = new Tall();
  assert.equal(other.learn(joints3(world({ bend: 70 })), 0), false);
  for (t = 0; t < 8000; t += 50) assert.equal(other.learn(joints3(world({ bend: 70 })), t), false);
  assert.equal(other.learn(joints3(world({ bend: 70 })), 9500), true);
  assert.equal(other.trunk, 0);
});

test('balance follows the weight from foot to foot', () => {
  // As in the flat picture: a person about 1.6 m tall fills 80% of a picture 640 high.
  const flat = (o, roll = 0) => world(o).map((p) => {
    const [x, y] = [p.x * Math.cos(roll) - p.y * Math.sin(roll), p.x * Math.sin(roll) + p.y * Math.cos(roll)];
    return { x: 0.5 + (x * 320) / 480, y: 0.5 + (y * 320) / 640, visibility: 1 };
  });
  const at = (shift) => balance(flat({ shift }), 480, 640);
  assert.ok(Math.abs(at(0) - 0.5) < 0.02);
  assert.ok(at(0.06) < 0.4 && at(-0.06) > 0.6, `${at(0.06)} ${at(-0.06)}`); // the left side is at positive x in the picture
  assert.equal(balance(flat({ feet: 0.06 }), 480, 640), null, 'feet together: no reading');
  const r = (5 * Math.PI) / 180;
  const leaning = [1, -1].map((s) => balance(flat({}, r), 480, 640, { x: 9.81 * Math.sin(r) * s, y: 9.81 * Math.cos(r), z: 0 }));
  assert.ok(leaning.some((x) => Math.abs(x - 0.5) < 0.03), `${leaning}`);
});

test('steadying removes the shake and keeps up with a fast move', () => {
  const n = rng(3);
  const s = new SteadyBody();
  const still = [];
  let t = 0;
  for (; t < 2000; t += 40) still.push(s.feed(joints3(world().map((p) => ({ ...p, x: p.x + 0.01 * n() }))), t).wrL[0]);
  const tail = still.slice(20);
  const spread = Math.max(...tail) - Math.min(...tail);
  assert.ok(spread < 0.03, `${spread}`);
  let last;
  for (let k = 0; k < 10; k++, t += 40) last = s.feed(joints3(world({ bend: 60 })), t);
  assert.ok(Math.abs(last.sh[2] - Math.sin(Math.PI / 3) * 0.5) < 0.04, `${last.sh[2]}`);
});
