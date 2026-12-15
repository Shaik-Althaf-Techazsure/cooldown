// Unit tests for the Body tab: game scoring, organ scores, XP, badges and the saved Body Check.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORGANS, GAMES, curve, scoreGame, stars, scoreLabel, organScores, overallScore, dailyGame, metricRows, organNote,
  xpForBody, bestScores, BODY_XP, BODY_BADGES, buildCheck,
} from '../js/body.js';
import { BADGES, computeProgress } from '../js/progress.js';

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
};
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

test('organ scores: brain averages its two games, skipped games leave a gap', () => {
  const results = resultsFrom(GOOD);
  const organs = organScores(results);
  assert.deepEqual(Object.keys(organs), ORGANS.map((o) => o.id));
  assert.equal(organs.brain, Math.round((results.memory.score + results.clash.score) / 2));
  assert.equal(organs.eyes, results.edge.score);

  const partial = organScores({ edge: results.edge, memory: results.memory });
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
  const results = resultsFrom(GOOD);
  const c = buildCheck(results, { id: 'c1', at: NOON, sim: true });
  assert.equal(c.id, 'c1');
  assert.equal(c.at, NOON);
  assert.equal(c.sim, true);
  assert.deepEqual(c.organs, organScores(results));
  assert.equal(c.overall, overallScore(c.organs));
  assert.deepEqual(Object.keys(c.games).sort(), GAMES.map((g) => g.id).sort());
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
  assert.equal(p.totals.bodyGames, 7);
  assert.equal(p.xp, xpForBody(body));

  const none = computeProgress([], [], NOON, {}, null);
  assert.ok(none.badges.filter((b) => BODY_BADGES.some((x) => x.id === b.id)).every((b) => !b.earned));
});
