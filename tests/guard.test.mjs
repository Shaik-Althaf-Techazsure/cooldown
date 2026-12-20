// Unit tests for the Guard screen's maths. The Guard's Java parts have their own test: sh ml/tests/run.sh
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neckLoadKg, tipsFor, checkRows, perfRows } from '../js/guard.js';

test('neck load follows Hansraj (2014): about 5 kg upright, 27 kg at 60 degrees', () => {
  assert.equal(Math.round(neckLoadKg(0)), 5);
  assert.equal(Math.round(neckLoadKg(15)), 12);
  assert.equal(Math.round(neckLoadKg(30)), 18);
  assert.equal(Math.round(neckLoadKg(60)), 27);
  assert.equal(Math.round(neckLoadKg(90)), 27, 'capped at the last measured angle');
  assert.ok(neckLoadKg(38) > neckLoadKg(30) && neckLoadKg(38) < neckLoadKg(45), 'in between, it interpolates');
});

const app = (o) => ({ label: 'Instagram', blinkRate: null, fullPct: null, nearPct: null, neck: null, limit: 0, over: 0, ...o });

test('tips come from the player\'s own numbers, each health tip with its source', () => {
  assert.equal(tipsFor([app({})]).length, 0, 'nothing off, no tips');
  const tips = tipsFor([app({ blinkRate: 6, fullPct: 40, nearPct: 80, neck: 35 })], { base: 15, minD: 30, lateAll: 45 });
  const icons = tips.map((x) => x[0]);
  assert.deepEqual(icons, ['bi-eye', 'bi-eye-slash', 'bi-rulers', 'bi-person-standing', 'bi-moon-stars']);
  for (const [, text, src] of tips) {
    assert.ok(src && /\d{4}/.test(src), `a source with a year for: ${text.slice(0, 40)}`);
  }
  assert.match(tips[1][1], /only 40% of your blinks close fully/);
  assert.match(tips[1][1], /Blink Coach/);
});

test('half blinks: no tip until there are enough blinks, or when most are full', () => {
  assert.equal(tipsFor([app({ fullPct: null })]).length, 0);
  assert.equal(tipsFor([app({ fullPct: 75 })]).length, 0);
  assert.equal(tipsFor([app({ fullPct: 59 })]).length, 1);
});

test('the distance tip asks for the accuracy check until one is done', () => {
  assert.match(tipsFor([app({ nearPct: 70 })], { checked: false })[0][1], /accuracy check/);
  assert.doesNotMatch(tipsFor([app({ nearPct: 70 })], { checked: true })[0][1], /accuracy check/);
});

test('accuracy check result lines', () => {
  const rows = checkRows({ far: 26.1, near: 17.6, distOk: true, scale: 1.149, nearErr: -0.22, cues: 10, hits: 9, partialHits: 1, neckUp: 3, neckDown: 36, neckDrop: 33, neckOk: true });
  assert.equal(rows.length, 3);
  assert.match(rows[0], /26\.1 cm at 30 cm, now corrected.*0\.2 cm off/);
  assert.match(rows[1], /9 of 10 on the buzz, 1 more only part-way/);
  assert.match(rows[2], /33° more than a level head, which is now the Guard's 0°/);
  // The check of 17 Dec: the holds disagreed. Its record has no distOk, so the page works it out.
  const dec17 = checkRows({ far: 23.58, near: 20.2, scale: 1.27, nearErr: 5.69, cues: 10, hits: 7, partialHits: 0, neckUp: 0, neckDown: 0, neckOk: false });
  assert.match(dec17[0], /did not agree \(23\.6 cm at 30, 20\.2 cm at 20\)/);
  assert.match(dec17[2], /only 0° more/);
  const far = checkRows({ far: 60, near: 40, distOk: true, scale: null, cues: 0 });
  assert.match(far[0], /too far off to correct/);
  assert.match(far[1], /not checked/);
  assert.match(far[2], /not checked/);
  assert.match(checkRows({ far: 30 })[0], /one hold was skipped/);
  assert.match(checkRows({})[0], /not measured/);
});

test('game performance test result lines', () => {
  const ok = perfRows({ batteryOk: true, plugged: false, extraMa: 62.4, extraMaSe: 9.1, extraPct: 8.3, extraPerHourPct: 1.22,
    on: { n: 175, ma: 812, cpu: 9.6, temp: 33.4, thermalMax: 1 }, off: { n: 170, ma: 750, cpu: 0.4, temp: 33.1, thermalMax: 0 } });
  assert.match(ok[0], /5\.7 min with the Guard off, 5\.8 min with it on/);
  assert.match(ok[1], /750 mA with the Guard off and 812 mA with it on: 62 mA more \(\+8%, ± 9 mA\), about 1\.2% of a full battery per hour/);
  assert.match(ok[2], /9\.6% of one core with the Guard on, 0\.4% with it off/);
  assert.match(ok[3], /33\.4 °C with the Guard on, 33\.1 °C off\. Android's heat status: light/);
  const plugged = perfRows({ batteryOk: false, plugged: true, on: { n: 170, cpu: 9 }, off: { n: 170, cpu: 0.5 } });
  assert.match(plugged[1], /plugged in/);
  assert.equal(plugged.length, 3);
  const short = perfRows({ batteryOk: false, plugged: false, on: { n: 3 }, off: { n: 0 } });
  assert.match(short[1], /not enough play/);
  assert.match(perfRows({ batteryOk: true, extraMa: -5, extraPct: -0.7, on: { n: 170, ma: 745 }, off: { n: 170, ma: 750 } })[1], /5 mA less \(-1%\)/);
});
