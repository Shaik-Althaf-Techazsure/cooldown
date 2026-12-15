// Tap Storm (hands). Part 1: tap two pads in turn for 10 seconds, for finger speed and rhythm.
// Part 2: hold the phone still for 8 seconds while a bubble shows every wobble. The wobble is the
// fast part of the motion sensor's signal, so slow drift doesn't count against the player.
import { botTap, rand, mean, sd, shake, Aborted } from './kit.js';

const SPEED_MS = 10000;
const HOLD_MS = 8000;

export default async function tapStorm(ctx) {
  const { stage, signal } = ctx;
  stage.innerHTML = `<div class="storm">
      <div class="arc-phase">Part 1 of 2 · Speed</div>
      <div class="storm-core">
        <svg viewBox="0 0 200 200" class="storm-ring" aria-hidden="true"><circle cx="100" cy="100" r="88" class="track"/><circle cx="100" cy="100" r="88" class="bar" pathLength="100" stroke-dasharray="0 100"/></svg>
        <div class="storm-count" aria-live="off">0</div>
        <div class="storm-rate">Tap the glowing pad to start</div>
      </div>
      <div class="storm-pads">
        <button type="button" class="storm-pad lit" data-p="0" aria-label="Left pad"><i class="bi bi-hand-index-thumb-fill" aria-hidden="true"></i></button>
        <button type="button" class="storm-pad" data-p="1" aria-label="Right pad"><i class="bi bi-hand-index-thumb-fill" aria-hidden="true"></i></button>
      </div>
      <div class="storm-level" hidden>
        <div class="level-dish"><div class="level-target"></div><div class="level-bubble"></div></div>
        <div class="storm-hold" aria-live="polite">Hold still…</div>
      </div>
    </div>`;
  const phase = stage.querySelector('.arc-phase');
  const countEl = stage.querySelector('.storm-count');
  const rateEl = stage.querySelector('.storm-rate');
  const bar = stage.querySelector('.storm-ring .bar');
  const pads = [...stage.querySelectorAll('.storm-pad')];
  ctx.hud('<span>0 taps</span>');

  // ---------- part 1: speed ----------
  const times = [];
  await new Promise((resolve, reject) => {
    let next = 0;
    let t0 = null;
    let ticker = 0;
    let bot = 0;
    const finish = () => {
      pads.forEach((p) => p.removeEventListener('pointerdown', onTap));
      clearInterval(ticker);
      clearInterval(bot);
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new Aborted());
    };
    const onTap = (e) => {
      e.preventDefault();
      const i = Number(e.currentTarget.dataset.p);
      if (i !== next) {
        ctx.buzz(12);
        shake(e.currentTarget);
        return;
      }
      const now = performance.now();
      if (t0 == null) {
        t0 = now;
        ticker = setInterval(tick, 50);
      }
      if (now - t0 > SPEED_MS) return;
      times.push(now);
      const n = times.length;
      countEl.textContent = n;
      countEl.classList.remove('bump');
      void countEl.offsetWidth;
      countEl.classList.add('bump');
      pads[next].classList.remove('lit');
      next = 1 - next;
      pads[next].classList.add('lit');
      ctx.fx.burstAt(e.currentTarget, ctx.color, 5, 0.5);
      if (n % 10 === 0) {
        ctx.sfx.hit(n / 10 + 2);
        const r = countEl.getBoundingClientRect();
        ctx.fx.float(r.left + r.width / 2, r.top, `${n}!`, ctx.color, 26);
        ctx.buzz(20);
      } else ctx.sfx.tick();
      ctx.hud(`<span>${n} taps</span>`);
    };
    const tick = () => {
      const el = performance.now() - t0;
      const k = Math.min(1, el / SPEED_MS);
      bar.setAttribute('stroke-dasharray', `${k * 100} 100`);
      ctx.progress(k * 0.55);
      rateEl.textContent = `${(times.length / Math.max(0.5, el / 1000)).toFixed(1)} taps a second`;
      if (k >= 1) {
        finish();
        resolve();
      }
    };
    pads.forEach((p) => p.addEventListener('pointerdown', onTap));
    signal.addEventListener('abort', onAbort, { once: true });
    if (ctx.auto) {
      const gap = rand(105, 125);
      bot = setInterval(() => botTap(pads[next]), gap);
    }
  });

  const taps = times.length;
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  const rhythmCv = gaps.length > 3 ? sd(gaps) / mean(gaps) : null;
  pads.forEach((p) => p.classList.remove('lit'));
  ctx.sfx.win();
  ctx.fx.burstAt(countEl, ctx.color, 30, 1.1);
  rateEl.textContent = `${(taps / (SPEED_MS / 1000)).toFixed(1)} taps a second`;
  await ctx.wait(1400);

  // ---------- part 2: a steady hold ----------
  phase.textContent = 'Part 2 of 2 · A steady hold';
  stage.querySelector('.storm-core').hidden = true;
  stage.querySelector('.storm-pads').hidden = true;
  const level = stage.querySelector('.storm-level');
  level.hidden = false;
  const bubble = stage.querySelector('.level-bubble');
  const holdMsg = stage.querySelector('.storm-hold');
  ctx.hud('<span>Hold still</span>');
  const hold = await steadyHold(ctx, { bubble, holdMsg });
  return { taps, rate: taps / (SPEED_MS / 1000), rhythmCv, ...hold };
}

// Reads the motion sensor for 8 seconds. Returns { wobble, inside }, or nulls with no sensor.
async function steadyHold(ctx, { bubble, holdMsg }) {
  const K = 26; // px of bubble travel per m/s² of change
  const R_IN = 26; // px: the inner circle
  let samples = 0;
  let inside = 0;
  let sumSq = 0;
  let zero = null;
  const zeroAcc = [];
  let ema = null;
  let started = 0;

  const onReading = (ax, ay, az) => {
    const now = performance.now();
    if (!started) return;
    if (now - started < 400) {
      zeroAcc.push([ax, ay, az]);
      return;
    }
    if (!zero) {
      const n = zeroAcc.length || 1;
      zero = zeroAcc.reduce((s, v) => [s[0] + v[0] / n, s[1] + v[1] / n, s[2] + v[2] / n], [0, 0, 0]);
      if (!zeroAcc.length) zero = [ax, ay, az];
    }
    // Fast wobble: each reading minus a smoothed copy, so slow drift is left out.
    ema = ema ? ema.map((e, i) => e + 0.2 * ([ax, ay, az][i] - e)) : [ax, ay, az];
    const rx = ax - ema[0];
    const ry = ay - ema[1];
    const rz = az - ema[2];
    sumSq += rx * rx + ry * ry + rz * rz;
    samples++;
    const px = Math.max(-90, Math.min(90, -(ax - zero[0]) * K));
    const py = Math.max(-90, Math.min(90, (ay - zero[1]) * K));
    const inRing = Math.hypot(px, py) <= R_IN;
    if (inRing) inside++;
    bubble.style.transform = `translate(${px}px, ${py}px)`;
    bubble.classList.toggle('out', !inRing);
  };

  const onMotion = (e) => {
    const a = e.accelerationIncludingGravity;
    if (a && a.x != null) onReading(a.x, a.y, a.z);
  };
  window.addEventListener('devicemotion', onMotion);
  ctx.cleanup(() => window.removeEventListener('devicemotion', onMotion));

  // Simulated mode makes up a hand with a small tremor and a little drift.
  let simTimer = 0;
  if (ctx.sim) {
    let dx = 0;
    let dy = 0;
    simTimer = setInterval(() => {
      dx += rand(-0.03, 0.03) - dx * 0.04;
      dy += rand(-0.03, 0.03) - dy * 0.04;
      onReading(0.2 + dx + rand(-0.05, 0.05), 3 + dy + rand(-0.05, 0.05), 9.3 + rand(-0.04, 0.04));
    }, 16);
    ctx.cleanup(() => clearInterval(simTimer));
  }

  holdMsg.textContent = 'Hold the phone still, the way you hold it to play';
  await ctx.wait(900);
  started = performance.now();
  // No readings at all after a moment means there is no motion sensor here.
  await ctx.wait(700);
  if (!samples && !zeroAcc.length) {
    clearInterval(simTimer);
    holdMsg.textContent = 'No motion sensor found here, so this part is skipped.';
    await ctx.wait(1600);
    return { wobble: null, inside: null };
  }
  const t0 = performance.now();
  while (performance.now() - t0 < HOLD_MS) {
    const left = Math.ceil((HOLD_MS - (performance.now() - t0)) / 1000);
    holdMsg.textContent = `Keep the bubble in the circle · ${left}`;
    ctx.progress(0.55 + (0.45 * (performance.now() - t0)) / HOLD_MS);
    await ctx.wait(100);
  }
  clearInterval(simTimer);
  window.removeEventListener('devicemotion', onMotion);
  const res = { wobble: samples ? Math.sqrt(sumSq / samples) : null, inside: samples ? inside / samples : null };
  holdMsg.textContent = res.inside != null ? `In the circle ${Math.round(100 * res.inside)}% of the time` : '';
  ctx.sfx.win();
  ctx.fx.burstAt(bubble, ctx.color, 24);
  await ctx.wait(1100);
  return res;
}
