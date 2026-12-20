import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import RISK_MODEL from '../js/risk-model.js';
import { screen, guardSummary, neckLoadKg } from '../js/screening.js';

const cases = JSON.parse(readFileSync(new URL('./fixtures/screening.json', import.meta.url)));

test('the phone scores exactly as the server does', () => {
  for (const [i, c] of cases.entries()) {
    const got = screen(c.metrics, c.selfReport, c.previous, c.surveyModel ? RISK_MODEL : null);
    assert.deepEqual(got, c.expected, `case ${i}`);
  }
});

test('the phone carries the same survey model as the server', () => {
  assert.deepEqual(RISK_MODEL, JSON.parse(readFileSync(new URL('../ml/risk/risk_v1.json', import.meta.url))));
});

test('more screen time never lowers the eye score, and the model does not guess below 2 hours', () => {
  const share = (h) => screen({ summary: { watchedMinPerDay: h * 60 } }, {}, null, RISK_MODEL).risk.eye.parts.screenTime;
  assert.equal(share(0), 0);
  assert.equal(share(2), 0);
  for (let h = 0.25; h <= 24; h += 0.25) assert.ok(share(h) >= share(h - 0.25), `${h} h`);
});

test('neck load follows Hansraj', () => {
  assert.equal(neckLoadKg(0), 5.4);
  assert.equal(neckLoadKg(60), 27.2);
  assert.ok(Math.abs(neckLoadKg(22.5) - 15.15) < 1e-9);
});

test('a week of Guard data becomes a check-up summary', () => {
  const rep = { days: [
    { date: '2026-12-17', usage: { g: 120 }, apps: { g: { faceMs: 3_600_000, blinks: 480, partials: 120, distSum: 2800, distN: 100, nearFrames: 40, neckSum: 3500, neckN: 100, breaks: 1, lateMin: 30 } } },
    { date: '2026-12-18', usage: { g: 60 }, apps: { g: { faceMs: 1_800_000, blinks: 180, partials: 20, distSum: 3000, distN: 100, nearFrames: 10, neckSum: 2500, neckN: 100, breaks: 1, lateMin: 0 } } },
  ] };
  const { summary, days } = guardSummary(rep, 16);
  assert.equal(summary.watchedMinPerDay, 90);
  assert.equal(summary.blinkRate, 7.3); // 660 blinks in 90 minutes of face
  assert.equal(summary.fullBlinkPct, 82); // 660 of 800
  assert.equal(summary.nearPct, 25);
  assert.equal(summary.neckDeg, 30);
  assert.equal(summary.neckPeakDeg, 35);
  assert.equal(summary.breaksPerHour, 0.67);
  assert.equal(summary.lateNightMinPerDay, 15);
  assert.equal(summary.blinkBase, 16);
  assert.equal(days.length, 2);
  assert.equal(days[0].blinkRate, 8);
});
