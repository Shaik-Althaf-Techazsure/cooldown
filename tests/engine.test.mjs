// Unit tests for the fatigue engine, readiness scoring and the coach. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, DEFAULT_PROFILE } from '../js/config.js';
import {
  BlinkCounter, neckAngle, FatigueEngine, evaluateMatch, nextBreakPlan, summarizeSession, weeklySummary, median, percentile,
} from '../js/engine.js';
import { scorePVT, vsUsual, readinessLabel, bestHours } from '../js/readiness.js';
import { writeReport, factsFromSession, stepText } from '../js/coach.js';
import { buildSteps } from '../js/cooldown.js';
import { startFromReadiness, energyNow, drain, chargeForBreak, maxBreakCharge, energyTone, dayKey } from '../js/energy.js';
import { levelStart, levelFor, xpForSession, xpForTests, streakFor, computeProgress, progressGains, earnedMap } from '../js/progress.js';

const settings = () => structuredClone(DEFAULT_SETTINGS);
const profile = (over = {}) => ({ ...structuredClone(DEFAULT_PROFILE), blinkBaseline: 16, pitch0: 4, tilt0: 15, ...over });

// Synthetic camera samples at a given rate for a given length, with blinks at a given rate.
function* samples({ seconds, fps = 15, blinksPerMin, distance = 40, pitch = 4, face = true, t0 = 0 }) {
  const step = 1000 / fps;
  const gap = 60000 / blinksPerMin;
  for (let t = t0; t < t0 + seconds * 1000; t += step) {
    const inBlink = (t - t0) % gap < 200;
    yield { t, face, blink: inBlink ? 0.9 : 0.08, distanceCm: distance, pitch, yaw: 0 };
  }
}

test('median and percentile', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
});

test('BlinkCounter counts short closures as blinks and long ones separately', () => {
  const bc = new BlinkCounter(0.1);
  const seq = [[0.08, 0], [0.9, 100], [0.9, 200], [0.08, 300], [0.08, 400], [0.9, 500], [0.9, 1500], [0.08, 1600]];
  const events = seq.map(([s, t]) => bc.push(s, t)).filter(Boolean);
  assert.deepEqual(events, ['blink', 'long']);
  assert.equal(bc.count, 1);
  assert.equal(bc.long, 1);
});

test('BlinkCounter thresholds adapt to a high open-eye level', () => {
  const bc = new BlinkCounter(0.4); // someone whose eyes read as partly closed when open
  assert.ok(bc.hi > 0.6 && bc.hi <= 0.75);
  assert.equal(bc.push(0.55, 0), null); // a normal open reading must not count
});

test('BlinkCounter follows the live open-eye level', () => {
  // Calibrated at 0.32, but the eyes now read 0.06 open and blinks only reach 0.45 (as in the Pixel 9a field test).
  const low = new BlinkCounter(0.32);
  for (let i = 0; i < 600; i++) low.push(i % 60 === 10 || i % 60 === 11 ? 0.45 : 0.06, i * 100);
  assert.equal(low.count, 10);
  assert.ok(low.open < 0.1 && low.hi < 0.4);
  // Calibrated at 0.1, but the open eyes now read 0.42 (looking down): blinks must still end and count.
  const high = new BlinkCounter(0.1);
  for (let i = 0; i < 600; i++) high.push(i % 60 === 10 || i % 60 === 11 ? 0.95 : 0.42, i * 100);
  assert.ok(high.count >= 9, `counted ${high.count}`);
  // A long closure stays a closure.
  const shut = new BlinkCounter(0.1);
  const evs = [];
  for (let i = 0; i < 100; i++) evs.push(shut.push(i >= 20 && i < 50 ? 0.9 : 0.06, i * 100));
  assert.deepEqual(evs.filter(Boolean), ['long']);
});

test('neckAngle adds phone lean and head pitch relative to calibration', () => {
  const p = profile();
  assert.equal(neckAngle({ pitch: 4 }, 15, p), 0);
  assert.equal(neckAngle({ pitch: 14 }, 35, p), 30);
  assert.equal(neckAngle({ pitch: -20 }, 15, p), 0); // clamped at 0
  assert.equal(neckAngle({ pitch: null }, null, p), null);
  assert.equal(neckAngle({ pitch: 14, tilt: 25 }, null, p), 20); // simulator supplies its own lean
});

test('FatigueEngine: a relaxed match raises no flags', () => {
  const s = settings();
  const p = profile();
  const eng = new FatigueEngine(p, s);
  eng.startMatch(0);
  for (const smp of samples({ seconds: 60, blinksPerMin: 16, distance: 40, pitch: 6 })) eng.pushVision(smp, 18);
  for (let i = 0; i < 30; i++) eng.addReaction(300);
  const st = eng.endMatch({ hits: 30, misses: 2, timeouts: 0, fpsAvg: 59.8, frameP95: 17.2 }, 60000);
  assert.ok(Math.abs(st.blinkPerMin - 16) < 1.5, `blink rate ${st.blinkPerMin}`);
  assert.equal(st.distanceCm, 40);
  assert.equal(st.neckDeg, 5);
  assert.equal(st.rtMean, 300);
  assert.equal(st.rtDriftPct, 0);
  assert.equal(st.faceSeenPct, 100);
  assert.ok(st.detectFps > 14 && st.detectFps <= 15.1);
  const ev = evaluateMatch(st, { settings: s, profile: p });
  assert.equal(ev.needs, false);
  assert.deepEqual(ev.flags, []);
});

test('FatigueEngine: a tired, hunched, close match raises eye, neck, distance and reaction flags', () => {
  const s = settings();
  const p = profile();
  const eng = new FatigueEngine(p, s);
  eng.startMatch(0);
  for (const smp of samples({ seconds: 60, blinksPerMin: 16 })) eng.pushVision(smp, 18);
  for (let i = 0; i < 30; i++) eng.addReaction(300);
  eng.endMatch({}, 60000); // first match sets the session's reaction baseline

  eng.startMatch(100000);
  for (const smp of samples({ seconds: 60, blinksPerMin: 5, distance: 24, pitch: 20, t0: 100000 })) eng.pushVision(smp, 40);
  for (let i = 0; i < 30; i++) eng.addReaction(350);
  const st = eng.endMatch({}, 160000);
  assert.equal(st.rtBase, 300);
  assert.ok(st.rtDriftPct > 16 && st.rtDriftPct < 17);
  const ev = evaluateMatch(st, { settings: s, profile: p });
  const keys = ev.flags.map((f) => f.key).sort();
  assert.deepEqual(keys, ['blink', 'near', 'neck', 'reaction']);
  assert.equal(ev.needs, true);
  assert.equal(ev.score, 95);
});

test('evaluateMatch ignores blink readings when the face was rarely seen', () => {
  const s = settings();
  const st = { blinkPerMin: 3, closurePct: 20, detectFps: 15, faceSeenPct: 30, nearPct: 0, neckHighPct: 0 };
  const ev = evaluateMatch(st, { settings: s, profile: profile() });
  assert.equal(ev.flags.length, 0);
});

test('family mode forces a break and tightens limits', () => {
  const s = settings();
  s.family.enabled = true;
  const st = { blinkPerMin: 16, detectFps: 15, faceSeenPct: 100, distanceCm: 33, nearPct: 60, neckHighPct: 0 };
  const ev = evaluateMatch(st, { settings: s, profile: profile(), matchesSinceBreak: 3 });
  const keys = ev.flags.map((f) => f.key);
  assert.ok(keys.includes('family'));
  assert.ok(keys.includes('near'));
  assert.equal(ev.flags.find((f) => f.key === 'near').limit, 35);
  assert.equal(nextBreakPlan(ev, s).matches, 2);
});

test('dark room is information only and never forces a break', () => {
  const ev = evaluateMatch({ luma: 20, detectFps: 15, faceSeenPct: 100 }, { settings: settings(), profile: profile() });
  assert.deepEqual(ev.flags.map((f) => f.key), ['dark']);
  assert.equal(ev.needs, false);
});

test('scorePVT follows the PVT-B rules', () => {
  const good = scorePVT([250, 260, 240, 255, 245, 250], 0, 60);
  assert.equal(good.lapses, 0);
  assert.ok(good.score >= 75, `score ${good.score}`);
  const tired = scorePVT([380, 420, 360, 300, 500, 410], 1, 60);
  assert.equal(tired.lapses, 5);
  assert.equal(tired.score, 18); // speed 2.59/s gives 40, minus 4 per lapse, minus 2 per early tap
  assert.ok(tired.score < good.score);
  const phone = scorePVT([300, 290, 310, 305, 295, 300], 0, 60); // a rested player on a touchscreen
  assert.ok(phone.score >= 55, `a rested 300 ms touch run should read Good or better, got ${phone.score}`);
  const anticipations = scorePVT([80, 250, 90], 0, 60);
  assert.equal(anticipations.falseStarts, 2);
  assert.equal(anticipations.trials, 3);
  assert.equal(readinessLabel(80), 'Sharp');
  assert.equal(readinessLabel(null), 'Not tested today');
});

test('vsUsual compares speed with the last tests', () => {
  const hist = [{ speed: 4 }, { speed: 4 }, { speed: 4 }];
  assert.equal(vsUsual({ speed: 3.6 }, hist), -10);
  assert.equal(vsUsual({ speed: 3.6 }, hist.slice(0, 2)), null);
});

test('bestHours needs enough history and picks the calmest window', () => {
  assert.equal(bestHours([]), null);
  const at = (h) => new Date(2026, 11, 10, h, 0).getTime();
  const mk = (h, flags) => ({ startedAt: at(h), matches: [{ startedAt: at(h), flags, rtDriftPct: 0 }, { startedAt: at(h), flags, rtDriftPct: 0 }] });
  const sessions = [mk(18, []), mk(22, ['blink', 'neck']), mk(14, ['near'])];
  assert.equal(bestHours(sessions), '6 pm – 8 pm');
});

test('session summary, report text in three languages, and weekly totals', () => {
  const s = settings();
  const p = profile();
  const m = (i, rt, blink, flags) => ({
    index: i, startedAt: Date.now(), durationS: 60, hits: 30, misses: 2, timeouts: 0, accuracy: 94, rtMean: rt,
    blinkPerMin: blink, closurePct: 3, distanceCm: 30, nearPct: 45, neckDeg: 32, neckHighPct: 60, luma: 90,
    detectFps: 15, gameFps: 60, flags,
  });
  const ss = {
    startedAt: Date.now(),
    matches: [m(1, 300, 15, []), m(2, 345, 7, ['blink', 'near', 'neck', 'reaction'])],
    breaks: [{ skipped: false, steps: [{ id: 'far', verified: 'camera' }, { id: 'neck', verified: 'camera' }, { id: 'blink', verified: 'self' }] }],
    plan: { matches: 2, minutes: 5 },
  };
  ss.summary = summarizeSession(ss);
  assert.equal(ss.summary.matches, 2);
  assert.equal(ss.summary.minutes, 2);
  assert.equal(ss.summary.rtFirst, 300);
  assert.equal(ss.summary.rtLast, 345);
  assert.equal(ss.summary.stepsCamera, 2);
  assert.equal(ss.summary.stepsTotal, 3);
  const facts = factsFromSession(ss, p, s);
  const en = writeReport(facts, 'en');
  assert.match(en, /You played 2 matches in 2 minutes\./);
  assert.match(en, /blink rate dropped to 11 a minute/);
  assert.match(en, /from 300 ms to 345 ms \(\+15%\)/);
  assert.match(en, /the camera confirmed 2 of 3 steps/);
  const hi = writeReport(facts, 'hi');
  assert.match(hi, /[ऀ-ॿ]/); // Devanagari
  assert.match(hi, /2 मैच/);
  const hg = writeReport(facts, 'hinglish');
  assert.match(hg, /Aapne 2 minute mein 2 match khele\./);
  const wk = weeklySummary([ss], [{ at: Date.now(), score: 70 }]);
  assert.equal(wk.sessions, 1);
  assert.equal(wk.readiness, 70);
  assert.equal(wk.stepsCamera, 2);
});

test('cooldown steps and their text exist in every language', () => {
  for (const len of ['full', 'short']) {
    const steps = buildSteps(len);
    assert.equal(steps.length, 3);
    for (const st of steps) for (const l of ['en', 'hi', 'hinglish']) {
      const [title, text] = stepText(st.id, st.target, l);
      assert.ok(title && text.includes(String(st.target)), `${l} ${st.id}`);
    }
  }
  assert.equal(buildSteps('full')[0].target, 20);
  assert.equal(buildSteps('short')[1].target, 3);
});

test('player battery: start, drain, charge and rest', () => {
  assert.equal(startFromReadiness(null), 80);
  assert.equal(startFromReadiness(100), 100);
  assert.equal(startFromReadiness(0), 40);
  // a clean minute drains 1.5%, a minute with 3 warnings drains 13.5%
  assert.equal(drain(80, 60000, 0), 78.5);
  assert.equal(drain(80, 60000, 3), 66.5);
  assert.equal(drain(1, 10 * 60000, 5), 0); // never below zero
  // a full camera-checked cooldown gives the most charge; a skip after one step still counts that step
  const cam = { verified: 'camera' };
  assert.equal(chargeForBreak({ steps: [cam, cam, cam] }), maxBreakCharge(3));
  assert.equal(maxBreakCharge(3), 22);
  assert.equal(chargeForBreak({ steps: [cam, { verified: 'self' }, { verified: null }] }), 9);
  // a new day starts fresh; within the day, an hour away recovers 12%
  const t = new Date(2026, 11, 13, 18, 0).getTime();
  const fresh = energyNow(null, { now: t, readinessToday: 75 });
  assert.equal(fresh.level, 85);
  assert.equal(fresh.day, dayKey(t));
  const later = energyNow({ ...fresh, level: 50 }, { now: t + 3.6e6 });
  assert.equal(later.level, 62);
  const tomorrow = energyNow({ ...fresh, level: 10 }, { now: t + 24 * 3.6e6 });
  assert.equal(tomorrow.level, 80);
  assert.deepEqual([energyTone(90), energyTone(40), energyTone(10)], ['cool', 'amber', 'hot']);
});

test('XP, levels and streaks', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(levelStart), [0, 100, 250, 450, 700, 1000]);
  assert.equal(levelFor(0).level, 1);
  assert.equal(levelFor(99).level, 1);
  assert.equal(levelFor(100).level, 2);
  assert.equal(levelFor(120).pct, 13);
  const cam = { verified: 'camera' };
  const session = {
    startedAt: new Date(2026, 11, 13, 20).getTime(),
    matches: [{ flags: [] }, { flags: ['near', 'neck'] }],
    breaks: [{ skipped: false, steps: [cam, cam, cam] }, { skipped: true, steps: [] }],
  };
  // 2 matches (20) + 1 clean bonus (15) + 1 cooldown (30) + 3 camera steps (30)
  assert.equal(xpForSession(session), 95);
  const day = (d, h = 10) => new Date(2026, 11, d, h).getTime();
  // the first test of a day gives 25 XP, later tests that day give 5
  assert.equal(xpForTests([{ at: day(13) }, { at: day(13, 12) }, { at: day(12) }]), 55);
  const days = new Set([dayKey(day(11)), dayKey(day(12)), dayKey(day(13)), dayKey(day(8))]);
  assert.deepEqual(streakFor(days, day(13, 22)), { current: 3, best: 3, activeToday: true });
  // yesterday still counts until today ends
  assert.equal(streakFor(days, day(14, 9)).current, 3);
  assert.equal(streakFor(days, day(15, 9)).current, 0);
});

test('badges are earned from history and kept once won', () => {
  const now = new Date(2026, 11, 13, 22).getTime();
  const cam = { verified: 'camera' };
  const session = {
    startedAt: now - 3.6e6,
    matches: [{ flags: [], detectFps: 15, faceSeenPct: 100, blinkPerMin: 14, distanceCm: 38, nearPct: 0, neckDeg: 20, neckHighPct: 0 }],
    breaks: [{ skipped: false, steps: [cam, cam, cam] }],
  };
  const before = computeProgress([], [], now);
  assert.equal(before.earnedCount, 0);
  assert.equal(before.level.level, 1);
  const after = computeProgress([session], [{ at: now - 60000, score: 91 }], now);
  const ids = after.badges.filter((b) => b.earned).map((b) => b.id).sort();
  assert.deepEqual(ids, ['arms_length', 'chin_up', 'eagle_eye', 'first_cooldown', 'sharp']);
  assert.equal(after.streak.current, 1);
  assert.equal(after.totals.cameraSteps, 3);
  const gains = progressGains(before, after);
  assert.equal(gains.xp, after.xp);
  assert.equal(gains.badges.length, 5);
  // a 3-day streak badge stays earned after the streak ends
  const kept = computeProgress([], [], now, { on_a_roll: now - 9e8 });
  assert.ok(kept.badges.find((b) => b.id === 'on_a_roll').earned);
  assert.deepEqual(Object.keys(earnedMap(kept)), ['on_a_roll']);
});

test('a match only counts as clean when the camera saw the player', async () => {
  const { isCleanMatch, xpForSession, XP } = await import('../js/progress.js');
  assert.equal(isCleanMatch({ flags: [], faceSeenPct: 90 }), true);
  assert.equal(isCleanMatch({ flags: [], faceSeenPct: 10 }), false);
  assert.equal(isCleanMatch({ flags: [], faceSeenPct: 10 }, true), true); // demo mode has no real camera to miss
  assert.equal(isCleanMatch({ flags: ['near'], faceSeenPct: 90 }), false);
  assert.equal(isCleanMatch({ flags: [] }), true); // saves from before faceSeenPct was kept
  assert.equal(xpForSession({ matches: [{ flags: [], faceSeenPct: 0 }] }), XP.match);
});

test('Sensors: the lean tells a screen facing up from one facing down', async () => {
  const { Sensors } = await import('../js/sensors.js');
  const lean = (beta, gamma) => {
    const s = new Sensors();
    s._onOrient({ beta, gamma });
    return Math.round(s.tilt);
  };
  assert.equal(lean(0, 0), 90); // flat on a table, screen up
  assert.equal(lean(90, 0), 0); // upright in portrait
  assert.equal(lean(0, 90), 0); // upright in landscape
  assert.equal(lean(45, 0), 45);
  assert.equal(lean(180, 0), 0); // held above the face, screen down
  assert.equal(lean(-150, 0), 0);
  const s = new Sensors();
  s._onOrient({ beta: 90, gamma: 0 });
  s._onMotion({ accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 } });
  assert.equal(Math.round(s.tilt), 0); // orientation wins over the sign-blind motion reading
});
