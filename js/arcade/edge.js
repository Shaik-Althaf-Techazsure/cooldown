// Edge Sight (eyes): side vision and contrast. A faint flash appears near an edge for 170 ms,
// too short to move the eyes there, while the player looks at the centre. Each hit makes the next
// flash fainter and each miss makes it brighter, so the brightness settles near the player's limit.
import { nextTap, botTap, rand, median, mean, shake } from './kit.js';

const DIRS = 8;
const DURATION = 30000;

export default async function edgeSight(ctx) {
  const { stage, signal } = ctx;
  stage.innerHTML = `<div class="edge-field">
      <div class="edge-dot" aria-hidden="true"></div>
      ${Array.from({ length: DIRS }, (_, k) => {
        const a = (k * 2 * Math.PI) / DIRS - Math.PI / 2;
        return `<button type="button" class="edge-ring" data-k="${k}" style="left:${50 + 40 * Math.cos(a)}%;top:${50 + 38 * Math.sin(a)}%" aria-label="Direction ${k + 1}"><span class="edge-blob"></span></button>`;
      }).join('')}
      <div class="edge-msg" aria-live="polite">Eyes on the dot</div>
    </div>`;
  const field = stage.firstElementChild;
  const rings = [...stage.querySelectorAll('.edge-ring')];
  const msg = stage.querySelector('.edge-msg');

  let level = 0.5;
  let lastDir = null;
  let combo = 0;
  const trials = [];
  const reversals = [];
  const seen = new Set();
  const t0 = performance.now();
  const timer = setInterval(() => ctx.progress(Math.min(1, (performance.now() - t0) / DURATION)), 100);
  ctx.cleanup(() => clearInterval(timer));
  const hud = () => ctx.hud(`<span><i class="bi bi-brightness-low" aria-hidden="true"></i> ${Math.max(1, Math.round(level * 100))}%</span>${combo > 1 ? `<span class="arc-combo">×${combo}</span>` : ''}`);
  hud();

  while (performance.now() - t0 < DURATION && trials.length < 24) {
    field.classList.remove('asking');
    msg.textContent = 'Eyes on the dot';
    field.classList.add('armed');
    await ctx.wait(rand(650, 1300));
    const k = Math.floor(Math.random() * DIRS);
    const blob = rings[k].firstElementChild;
    blob.style.opacity = level;
    const shown = performance.now();
    await ctx.wait(170);
    blob.style.opacity = 0;
    field.classList.remove('armed');
    field.classList.add('asking');
    msg.textContent = 'Where was it?';

    if (ctx.auto) {
      const p = level > 0.06 ? 0.93 : level > 0.03 ? 0.65 : 0.3;
      setTimeout(() => botTap(rings[Math.random() < p ? k : Math.floor(Math.random() * DIRS)]), rand(380, 650));
    }
    const tap = await nextTap(rings, { signal, timeout: 2600 });
    const ok = !!tap && Number(tap.el.dataset.k) === k;
    trials.push({ k, level, ok, rt: tap ? tap.t - shown : null });

    if (ok) {
      seen.add(k);
      combo++;
      ctx.sfx.hit(combo);
      ctx.fx.burstAt(rings[k], ctx.color, 16);
      const r = rings[k].getBoundingClientRect();
      ctx.fx.float(r.left + r.width / 2, r.top, combo > 2 ? `×${combo}` : 'Seen!', ctx.color, 20);
      rings[k].classList.add('good');
      ctx.buzz(15);
    } else {
      combo = 0;
      ctx.sfx.miss();
      rings[k].classList.add('was');
      tap?.el.classList.add('bad');
      shake(field);
      ctx.buzz([30, 30, 30]);
      msg.textContent = tap ? 'It was there' : 'Missed it. It was there';
    }
    // One-up one-down staircase: note each turn, then step fainter or brighter.
    const dir = ok ? -1 : 1;
    if (lastDir != null && dir !== lastDir) reversals.push(level);
    lastDir = dir;
    level = ok ? Math.max(0.01, level * 0.7) : Math.min(0.9, level * 1.6);
    hud();
    await ctx.wait(ok ? 260 : 700);
    rings.forEach((r) => r.classList.remove('good', 'bad', 'was'));
  }

  const hits = trials.filter((t) => t.ok);
  const last = reversals.slice(-4);
  const threshold = last.length >= 2 ? Math.exp(mean(last.map(Math.log))) : hits.length ? Math.min(...hits.map((t) => t.level)) : 0.9;
  return {
    threshold,
    zones: seen.size,
    hits: hits.length,
    trials: trials.length,
    accuracy: trials.length ? hits.length / trials.length : 0,
    rtMs: median(hits.map((t) => t.rt)),
  };
}
