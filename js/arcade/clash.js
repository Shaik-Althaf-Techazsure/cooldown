// Color Clash (brain): focus and self-control, after the Stroop colour-word test. A colour name is
// printed in an ink colour; the player taps the ink. Three words in four clash with their ink, and
// the extra time those take shows how hard it was to ignore the word.
import { nextTap, botTap, rand, pick, mean, shake } from './kit.js';

const COLORS = [
  { id: 'red', name: 'RED', hex: '#ff5a5a' },
  { id: 'blue', name: 'BLUE', hex: '#4d8dff' },
  { id: 'green', name: 'GREEN', hex: '#36d987' },
  { id: 'yellow', name: 'YELLOW', hex: '#ffd23f' },
];
const DURATION = 30000;

export default async function colorClash(ctx) {
  const { stage, signal } = ctx;
  stage.innerHTML = `<div class="clash">
      <div class="clash-ask">Tap the colour of the <b>ink</b></div>
      <div class="clash-word" aria-live="polite"></div>
      <div class="clash-combo"></div>
      <div class="clash-pads">${COLORS.map((c) => `<button type="button" class="clash-pad" data-c="${c.id}" style="--c:${c.hex}"><span class="sw"></span>${c.name.toLowerCase()}</button>`).join('')}</div>
    </div>`;
  const word = stage.querySelector('.clash-word');
  const comboEl = stage.querySelector('.clash-combo');
  const pads = [...stage.querySelectorAll('.clash-pad')];
  const t0 = performance.now();
  const timer = setInterval(() => ctx.progress(Math.min(1, (performance.now() - t0) / DURATION)), 100);
  ctx.cleanup(() => clearInterval(timer));

  let correct = 0;
  let wrong = 0;
  let combo = 0;
  const rts = { same: [], clash: [] };
  let prev = null;
  ctx.hud('<span>0 right</span>');

  while (performance.now() - t0 < DURATION) {
    const w = pick(COLORS.filter((c) => c !== prev));
    const ink = Math.random() < 0.25 ? w : pick(COLORS.filter((c) => c !== w));
    prev = w;
    word.textContent = w.name;
    word.style.color = ink.hex;
    word.classList.remove('in');
    void word.offsetWidth;
    word.classList.add('in');
    const shown = performance.now();
    if (ctx.auto) {
      const right = Math.random() < 0.92;
      setTimeout(() => botTap(pads.find((p) => p.dataset.c === (right ? ink.id : w.id === ink.id ? pick(COLORS.filter((c) => c !== ink)).id : w.id))), rand(560, 900));
    }
    const remaining = DURATION - (shown - t0);
    const tap = await nextTap(pads, { signal, timeout: Math.max(200, remaining) });
    if (!tap) break;
    const rt = tap.t - shown;
    if (tap.el.dataset.c === ink.id) {
      correct++;
      combo++;
      rts[w === ink ? 'same' : 'clash'].push(rt);
      ctx.sfx.hit(combo);
      ctx.fx.burstAt(tap.el, ink.hex, 10, 0.7);
      if (combo >= 3) comboEl.innerHTML = `<span>×${combo}</span> combo`;
      if (combo % 5 === 0) {
        const r = word.getBoundingClientRect();
        ctx.fx.float(r.left + r.width / 2, r.top, `${combo} in a row!`, ink.hex, 24);
        ctx.buzz(20);
      }
    } else {
      wrong++;
      combo = 0;
      comboEl.innerHTML = '';
      ctx.sfx.miss();
      shake(word);
      ctx.buzz([30, 30, 30]);
    }
    ctx.hud(`<span>${correct} right</span>`);
    await ctx.wait(110);
  }
  word.textContent = '';
  const all = [...rts.same, ...rts.clash];
  const answered = correct + wrong;
  return {
    correct,
    wrong,
    accuracy: answered ? correct / answered : 0,
    avgMs: all.length ? mean(all) : null,
    clashMs: rts.same.length && rts.clash.length ? mean(rts.clash) - mean(rts.same) : null,
  };
}
