// Unit tests for the Body tab: game scoring, organ scores, XP, badges and the saved Body Check.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORGANS, GAMES, CHECK_GAMES, curve, scoreGame, stars, scoreLabel, organScores, overallScore, dailyGame, metricRows, organNote, gameNote,
  xpForBody, bestScores, BODY_XP, BODY_BADGES, buildCheck,
} from '../js/body.js';
import { BADGES, computeProgress } from '../js/progress.js';
import { blinkThresholds, BlinkSorter, closureRuns, classifyRep, blinkSummary, HOLD_MS } from '../js/arcade/blink.js';

const DAY = 86400000;
const NOON = new Date(2026, 11, 13, 12).getTime();

// Good, plain results for every game, as the games return them.
const GOOD = {
  edge: { threshold: 0.05, zones: 8, hits: 14, trials: 16, accuracy: 0.875, rtMs: 700 },
  sweep: { maxHz: 16000, sweeps: [15800, 16200], lrCorrect: 6, lrTotal: 6, missL: 0, missR: 0 },
  storm: { taps: 90, rate: 9, rhythmCv: 0.1, wobble: 0.05, inside: 0.9 },
  memory: { span: 7, rounds: 6, misses: 1 },
  clash: { correct: 30, wrong: 1, accuracy: 30 / 31, avgMs: 800, clashMs: 60 },
  pilot: { left: 38, right: 36, up: 20, down: 25, orbs: 18, orbsTotal: 20, faceSeenPct: 98 },
  balloon: { seconds: 20, steadyCv: 0.15, floorDb: -60 },
  blink: { reps: 10, complete: 9, partial: 1, missed: 0, holdMs: 1150, baseBlinks: 8, baseFull: 5, basePartial: 3, baseComplete: 0.625, ratePerMin: 16, baseSec: 20, faceSeenPct: 99 },
  shoot: { hits: 18, targets: 20, shots: 22, accuracy: 18 / 22, avgMs: 1500 },
  snake: { apples: 9, turns: 22, bites: 1, ways: 4, faceSeenPct: 99 },
  blow: { best: 9, total: 22, blows: 3, breathsIn: 3, breaths: 3, heard: 0.9 },
};
const GOOD_CHECK = Object.fromEntries(CHECK_GAMES.map((g) => [g.id, GOOD[g.id]]));
const resultsFrom = (metrics) => Object.fromEntries(Object.entries(metrics).map(([g, m]) => [g, { score: scoreGame(g, m), m, playId: `p_${g}` }]));

test('curve interpolates between points and holds at the ends', () => {
  const pts = [[0, 0], [10, 50], [20, 100]];
  assert.equal(curve(5, pts), 25);
  assert.equal(curve(15, pts), 75);
  assert.equal(curve(-3, pts), 0);
  assert.equal(curve(99, pts), 100);
  assert.equal(curve(null, pts), null);
  assert.equal(curve(Number.NaN, pts), null);
});

test('every game scores 0–100, and better play scores higher', () => {
  for (const g of GAMES) {
    const s = scoreGame(g.id, GOOD[g.id]);
    assert.ok(Number.isInteger(s) && s >= 0 && s <= 100, `${g.id} gave ${s}`);
  }
  assert.ok(scoreGame('edge', { ...GOOD.edge, threshold: 0.3 }) < scoreGame('edge', GOOD.edge));
  assert.ok(scoreGame('sweep', { ...GOOD.sweep, maxHz: 11000 }) < scoreGame('sweep', GOOD.sweep));
  assert.ok(scoreGame('storm', { ...GOOD.storm, rate: 5 }) < scoreGame('storm', GOOD.storm));
  assert.ok(scoreGame('clash', { ...GOOD.clash, avgMs: 1500 }) < scoreGame('clash', GOOD.clash));
  assert.ok(scoreGame('pilot', { ...GOOD.pilot, left: 12, right: 12 }) < scoreGame('pilot', GOOD.pilot));
  assert.ok(scoreGame('balloon', { ...GOOD.balloon, seconds: 8 }) < scoreGame('balloon', GOOD.balloon));
  assert.ok(scoreGame('blink', { ...GOOD.blink, complete: 5, partial: 3, missed: 2 }) < scoreGame('blink', GOOD.blink));
  assert.ok(scoreGame('shoot', { ...GOOD.shoot, hits: 6, accuracy: 6 / 22 }) < scoreGame('shoot', GOOD.shoot));
  assert.equal(scoreGame('shoot', { hits: 0, targets: 12, shots: 0, accuracy: 0, avgMs: null }), 0);
  assert.ok(scoreGame('snake', { ...GOOD.snake, apples: 2 }) < scoreGame('snake', GOOD.snake));
  assert.ok(scoreGame('blow', { ...GOOD.blow, best: 3 }) < scoreGame('blow', GOOD.blow));
  assert.equal(scoreGame('blow', { best: 0, total: 0, blows: 0, breathsIn: 0, breaths: 3, heard: null }), 0);
  assert.equal(scoreGame('memory', { span: 7 }), 92);
  assert.equal(scoreGame('memory', { span: 5 }), 65);
  assert.equal(scoreGame('edge', null), null);
});

test('parts a phone could not measure are left out, not scored as zero', () => {
  // No motion sensor: the steady hold is skipped and speed and rhythm decide the score.
  const noSensor = scoreGame('storm', { ...GOOD.storm, wobble: null, inside: null });
  assert.ok(noSensor > 70, `no-sensor score ${noSensor}`);
  // Head turns past what the camera can follow (about 40°) count as full marks, not more.
  assert.equal(scoreGame('pilot', { ...GOOD.pilot, left: 60, right: 60 }), scoreGame('pilot', { ...GOOD.pilot, left: 38, right: 38 }));
  // No correct answers in Color Clash cannot score well on speed.
  assert.ok(scoreGame('clash', { correct: 0, wrong: 5, accuracy: 0, avgMs: null, clashMs: null }) <= 5);
});

test('stars and labels follow the score bands', () => {
  assert.deepEqual([95, 85, 84, 65, 64, 40, 39, null].map(stars), [3, 3, 2, 2, 1, 1, 0, 0]);
  assert.equal(scoreLabel(90), 'Excellent');
  assert.equal(scoreLabel(72), 'Strong');
  assert.equal(scoreLabel(60), 'Good');
  assert.equal(scoreLabel(45), 'Fair');
  assert.equal(scoreLabel(20), 'Needs care');
  assert.equal(scoreLabel(null), 'Not checked');
});

test('organ scores: brain and eyes average their two games, skipped games leave a gap', () => {
  const results = resultsFrom(GOOD_CHECK);
  const organs = organScores(results);
  assert.deepEqual(Object.keys(organs), ORGANS.map((o) => o.id));
  assert.equal(organs.brain, Math.round((results.memory.score + results.clash.score) / 2));
  assert.equal(organs.eyes, Math.round((results.edge.score + results.blink.score) / 2));

  const partial = organScores({ edge: results.edge, memory: results.memory });
  assert.equal(partial.eyes, results.edge.score, 'a check saved before Blink Coach existed scores eyes as before');
  assert.equal(partial.ears, null);
  assert.equal(partial.brain, results.memory.score);
  assert.equal(overallScore(partial), Math.round((partial.eyes + partial.brain) / 2));
  assert.equal(overallScore({ eyes: null }), null);
});

test('every checked organ gets a headline, a meaning and a tip', () => {
  const results = resultsFrom(GOOD);
  for (const o of ORGANS) {
    const n = organNote(o.id, results);
    assert.ok(n && n.headline && n.meaning && n.tip, `${o.id} note`);
  }
  assert.equal(organNote('lungs', {}), null);
});

test('result rows read well, including a tiny Color Clash slow-down', () => {
  for (const g of GAMES) assert.ok(metricRows(g.id, GOOD[g.id]).length >= 2, g.id);
  const rows = Object.fromEntries(metricRows('clash', { ...GOOD.clash, clashMs: -3 }));
  assert.equal(rows['Slow-down on clashing words'], 'Hardly any');
  assert.equal(Object.fromEntries(metricRows('clash', GOOD.clash))['Slow-down on clashing words'], '+60 ms');
});

test('the daily game is the same all day and changes across days', () => {
  const ids = new Set(GAMES.map((g) => g.id));
  const today = dailyGame(NOON);
  assert.ok(ids.has(today));
  assert.equal(dailyGame(NOON - 11 * 3600000), today);
  assert.equal(dailyGame(NOON + 11 * 3600000), today);
  const week = new Set(Array.from({ length: 14 }, (_, i) => dailyGame(NOON + i * DAY)));
  assert.ok(week.size >= 3, `only ${week.size} different games in two weeks`);
});

test('XP: per game, double on the daily game, a bonus for a new best, and per check', () => {
  const daily = dailyGame(NOON);
  const other = GAMES.find((g) => g.id !== daily).id;
  const play = (game, score, at) => ({ id: `${game}${at}`, game, score, at, m: {} });

  assert.equal(xpForBody(null), 0);
  assert.equal(xpForBody({ plays: [play(other, 72, NOON)], checks: [] }), BODY_XP.play + 7);
  assert.equal(xpForBody({ plays: [play(daily, 72, NOON)], checks: [] }), 2 * (BODY_XP.play + 7));

  const twice = xpForBody({ plays: [play(other, 50, NOON), play(other, 60, NOON + 1000)], checks: [] });
  assert.equal(twice, (BODY_XP.play + 5) + (BODY_XP.play + 6 + BODY_XP.best));
  const worse = xpForBody({ plays: [play(other, 60, NOON), play(other, 50, NOON + 1000)], checks: [] });
  assert.equal(worse, (BODY_XP.play + 6) + (BODY_XP.play + 5));

  assert.equal(xpForBody({ plays: [], checks: [{ id: 'c', at: NOON }] }), BODY_XP.check);
  assert.deepEqual(bestScores({ plays: [play('edge', 60, 1), play('edge', 80, 2), play('edge', 70, 3)] }), { edge: 80 });
});

test('a Body Check is saved with organ scores, an overall score and each game', () => {
  const results = resultsFrom(GOOD_CHECK);
  const c = buildCheck(results, { id: 'c1', at: NOON, sim: true });
  assert.equal(c.id, 'c1');
  assert.equal(c.at, NOON);
  assert.equal(c.sim, true);
  assert.deepEqual(c.organs, organScores(results));
  assert.equal(c.overall, overallScore(c.organs));
  assert.deepEqual(Object.keys(c.games).sort(), CHECK_GAMES.map((g) => g.id).sort());
  assert.equal(CHECK_GAMES.length, 8, 'the hands-free games are played on their own');
  assert.equal(c.games.memory.playId, 'p_memory');
});

test('Body badges are earned through the progress system', () => {
  assert.equal(BADGES.length, 19);
  assert.equal(new Set(BADGES.map((b) => b.id)).size, BADGES.length);
  for (const b of BODY_BADGES) assert.ok(BADGES.includes(b));

  const results = resultsFrom(GOOD);
  const plays = Object.entries(results).map(([game, r], i) => ({ id: r.playId, game, score: r.score, m: r.m, at: NOON + i * 1000 }));
  const body = { plays, checks: [buildCheck(results, { id: 'c1', at: NOON + 9000 })] };
  const p = computeProgress([], [], NOON + DAY / 4, {}, body);
  const got = new Set(p.badges.filter((b) => b.earned).map((b) => b.id));
  for (const id of ['full_body', 'hawk_eye', 'golden_ears', 'memory_master', 'iron_lungs', 'all_rounder']) assert.ok(got.has(id), id);
  assert.ok(!got.has('lightning_hands'), 'tapped 9 a second, so no Lightning Hands');
  assert.equal(p.totals.bodyChecks, 1);
  assert.equal(p.totals.bodyGames, GAMES.length);
  assert.equal(p.xp, xpForBody(body));

  const none = computeProgress([], [], NOON, {}, null);
  assert.ok(none.badges.filter((b) => BODY_BADGES.some((x) => x.id === b.id)).every((b) => !b.earned));
});

// ---------- Blink Coach ----------
// Eye-closure samples every 66 ms (15 a second), from a list of [ms, score] steps.
function trace(steps, dt = 66) {
  const out = [];
  let t = 1000;
  for (const [ms, score] of steps) {
    for (let k = 0; k < Math.round(ms / dt); k++) {
      out.push({ t, blink: score });
      t += dt;
    }
  }
  return out;
}

test('Blink Coach thresholds follow the open-eye level, like the Guard', () => {
  const th = blinkThresholds(0.1);
  assert.equal(th.hi, 0.35);
  assert.ok(Math.abs(th.lo - 0.2) < 1e-9);
  assert.equal(th.pHi, 0.22);
  assert.ok(Math.abs(th.pLo - 0.17) < 1e-9);
  // A face seen from below reads more closed with the eyes open: every threshold moves up with it.
  const low = blinkThresholds(0.4);
  assert.ok(low.hi > th.hi && low.pHi > th.pHi && low.pHi < low.hi);
  assert.equal(blinkThresholds(0.9).open, 0.5, 'open level is capped');
  assert.equal(blinkThresholds(null).hi, 0.35);
});

test('Blink Coach sorts normal blinks into full and partial', () => {
  const s = new BlinkSorter(0.1);
  const evs = [];
  const feed = (steps) => {
    for (const p of trace(steps)) {
      const t = p.t + (evs.length + 1) * 100000; // keep time moving forward across calls
      const ev = s.push(p.blink, t);
      if (ev) evs.push(ev);
    }
  };
  feed([[600, 0.1], [140, 0.85], [600, 0.1]]); // full blink
  feed([[600, 0.1], [140, 0.28], [600, 0.1]]); // part-way: above pHi, below hi
  feed([[600, 0.1], [140, 0.18], [600, 0.1]]); // a flicker below pHi: not a blink
  feed([[600, 0.1], [1500, 0.9], [600, 0.1]]); // eyes shut for 1.5 s: a long closure, not a blink
  assert.deepEqual(evs, ['full', 'partial', 'long']);
  assert.equal(s.full, 1);
  assert.equal(s.partial, 1);
  assert.equal(s.long, 1);
  assert.equal(new BlinkSorter().push(null, 0), null);
});

test('Blink Coach open level drops fast and rises slowly', () => {
  const s = new BlinkSorter(0.3);
  let t = 0;
  for (let i = 0; i < 30; i++) s.push(0.05, (t += 66)); // 2 s of wide-open eyes
  assert.ok(s.open < 0.08, `open level fell to ${s.open}`);
  const before = s.open;
  for (let i = 0; i < 15; i++) s.push(0.2, (t += 66)); // 1 s slightly higher
  assert.ok(s.open - before < 0.03, 'and rises only slowly');
});

test('Blink Coach rates each guided blink: complete, part-way, too quick or missed', () => {
  const held = classifyRep(trace([[400, 0.1], [1200, 0.92], [300, 0.1]]), 0.1);
  assert.equal(held.result, 'complete');
  assert.ok(held.closedMs >= 1100 && held.closedMs <= 1300, `held ${held.closedMs} ms`);

  const partWay = classifyRep(trace([[400, 0.1], [600, 0.3], [300, 0.1]]), 0.1);
  assert.equal(partWay.result, 'partial');
  assert.equal(partWay.quick, false);

  const quick = classifyRep(trace([[400, 0.1], [130, 0.9], [300, 0.1]]), 0.1);
  assert.equal(quick.result, 'partial');
  assert.equal(quick.quick, true, 'the lids met, but not for long enough');

  assert.equal(classifyRep(trace([[2000, 0.12]]), 0.1).result, 'missed');
  assert.equal(classifyRep([], 0.1).result, 'missed');

  // Just over and just under the hold time.
  assert.equal(classifyRep(trace([[200, 0.1], [HOLD_MS + 70, 0.9], [200, 0.1]]), 0.1).result, 'complete');
  assert.equal(classifyRep(trace([[200, 0.1], [HOLD_MS - 70, 0.9], [200, 0.1]]), 0.1).result, 'partial');

  // Still shut when the samples end (the player hadn't opened yet): the run counts up to the last sample.
  assert.equal(classifyRep(trace([[200, 0.1], [800, 0.9]]), 0.1).result, 'complete');

  // The best run wins: a reflex blink at the cue, then a proper closure.
  assert.equal(classifyRep(trace([[100, 0.1], [130, 0.9], [300, 0.1], [900, 0.9], [200, 0.1]]), 0.1).result, 'complete');

  // Thresholds are relative to the player's open level: a 0.6 closure is complete for open 0.1, part-way for open 0.4.
  const half = trace([[300, 0.1], [900, 0.6], [300, 0.1]]);
  assert.equal(classifyRep(half, 0.1).result, 'complete');
  assert.equal(classifyRep(half.map((p) => ({ ...p, blink: p.blink === 0.1 ? 0.4 : p.blink })), 0.4).result, 'partial');
});

test('Blink Coach closure runs report the current run while the eyes are shut', () => {
  const th = blinkThresholds(0.1);
  const r = closureRuns(trace([[300, 0.1], [600, 0.9]]), th);
  assert.equal(r.runAt, 1000 + 66 * 5);
  assert.ok(r.best > 500);
  assert.equal(closureRuns(trace([[300, 0.1]]), th).runAt, null);
});

test('Blink Coach summary, score, rows and notes', () => {
  const rep = (result, closedMs = 0) => ({ result, closedMs });
  const m = blinkSummary(
    [rep('complete', 1000), rep('complete', 1200), rep('partial', 100), rep('missed'), rep('complete', 1100)],
    { full: 3, partial: 9, ms: 20000 },
  );
  assert.equal(m.reps, 5);
  assert.equal(m.complete, 3);
  assert.equal(m.partial, 1);
  assert.equal(m.missed, 1);
  assert.equal(m.holdMs, 1100);
  assert.equal(m.baseBlinks, 12);
  assert.equal(m.baseComplete, 0.25);
  assert.equal(m.ratePerMin, 36);
  assert.equal(blinkSummary([], { full: 0, partial: 0, ms: 3000 }).ratePerMin, null, 'too little face time for a rate');
  assert.equal(blinkSummary([], { full: 0, partial: 0, ms: 20000 }).baseComplete, null);

  // Guided blinks decide most of the score; normal blinks count for a fifth.
  const perfect = { ...GOOD.blink, complete: 10, partial: 0 };
  assert.ok(scoreGame('blink', { ...perfect, baseComplete: 0.25 }) < scoreGame('blink', perfect));
  assert.ok(scoreGame('blink', { ...perfect, baseComplete: 0.25 }) >= 85, 'all guided blinks complete still earns 3 stars');
  assert.ok(scoreGame('blink', { ...GOOD.blink, complete: 0, partial: 10 }) < 50);
  // Too few normal blinks seen: that part is left out, not scored as zero.
  assert.equal(scoreGame('blink', { ...perfect, baseBlinks: 1, baseFull: 0, baseComplete: 0 }), 100);

  const rows = Object.fromEntries(metricRows('blink', GOOD.blink));
  assert.equal(rows['Guided blinks complete'], '9 of 10');
  assert.equal(rows['Normal blinks that closed fully'], '5 of 8');
  assert.equal(rows['Normal blinks a minute'], '16');
  assert.equal(Object.fromEntries(metricRows('blink', { ...GOOD.blink, baseBlinks: 0, ratePerMin: null }))['Normal blinks that closed fully'], 'none seen');

  assert.match(gameNote('blink', GOOD.blink), /not a diagnosis/);
  assert.match(gameNote('blink', { ...GOOD.blink, baseFull: 2, basePartial: 6, baseComplete: 0.25 }), /^6 of your 8 normal blinks closed only part-way/);
  assert.equal(gameNote('edge', GOOD.edge), null);
});

test('eyes note: edge alone reads as before, Blink Coach adds its own line', () => {
  const results = resultsFrom(GOOD);
  const edgeOnly = organNote('eyes', { edge: results.edge });
  assert.equal(edgeOnly.headline, 'Caught flashes in 8 of 8 directions, down to 5% brightness.');
  assert.equal(edgeOnly.meaning, 'Sharp side vision and contrast on a phone screen.');
  assert.equal(edgeOnly.tip, 'Every 20 minutes, look about 6 metres away for 20 seconds.');

  const both = organNote('eyes', results);
  assert.match(both.headline, /Closed fully on 9 of 10 guided blinks, and on 5 of 8 normal ones\./);
  assert.match(both.tip, /full blinks/);
  const blinkOnly = organNote('eyes', { blink: results.blink });
  assert.ok(blinkOnly.headline.startsWith('Closed fully'));
  assert.equal(organNote('eyes', {}), null);
});

test('the daily rotation before Blink Coach is unchanged, and Blink Coach joins after', () => {
  // The rotation as it was with seven games, for days before Blink Coach.
  const seven = ['edge', 'sweep', 'storm', 'memory', 'clash', 'pilot', 'balloon'];
  const old = (t) => {
    const d = new Date(t);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    let h = 7;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return seven[h % seven.length];
  };
  const start = new Date(2026, 0, 1, 12).getTime();
  for (let i = 0; i < 351; i++) assert.equal(dailyGame(start + i * DAY), old(start + i * DAY)); // to 17 Dec 2026
  const after = new Set(Array.from({ length: 60 }, (_, i) => dailyGame(new Date(2026, 11, 18, 12).getTime() + i * DAY)));
  assert.ok(after.has('blink'), 'Blink Coach is a daily challenge on some days');
});
