// Memory Grid (brain): working memory. Tiles light up in order and the player taps them back.
// Each cleared round adds a tile; from 6 tiles the grid grows to 4 × 4. Two misses end the game.
import { nextTap, botTap, rand, shake } from './kit.js';

export default async function memoryGrid(ctx) {
  const { stage, signal } = ctx;
  stage.innerHTML = `<div class="mem">
      <div class="mem-head"><span class="mem-len"></span><span class="mem-lives" aria-label="Lives"></span></div>
      <div class="mem-grid"></div>
      <div class="mem-msg" aria-live="polite"></div>
    </div>`;
  const gridEl = stage.querySelector('.mem-grid');
  const msg = stage.querySelector('.mem-msg');
  const lenEl = stage.querySelector('.mem-len');
  const livesEl = stage.querySelector('.mem-lives');
  let size = 0;
  let tiles = [];
  const build = (n) => {
    if (n === size) return;
    size = n;
    gridEl.style.setProperty('--n', n);
    gridEl.innerHTML = Array.from({ length: n * n }, (_, i) => `<button type="button" class="mem-tile" aria-label="Tile ${i + 1}"></button>`).join('');
    tiles = [...gridEl.children];
  };

  let len = 3;
  let lives = 2;
  let span = 0;
  let rounds = 0;
  let misses = 0;
  const head = () => {
    lenEl.innerHTML = `<i class="bi bi-grid-3x3-gap-fill" aria-hidden="true"></i> ${len} tiles`;
    livesEl.innerHTML = Array.from({ length: 2 }, (_, i) => `<i class="bi ${i < lives ? 'bi-heart-fill' : 'bi-heart'}" aria-hidden="true"></i>`).join('');
    ctx.hud(`<span>Best ${span || '–'}</span>`);
    ctx.progress(Math.min(1, (len - 3) / 6));
  };

  while (lives > 0 && len <= 9) {
    build(len >= 6 ? 4 : 3);
    head();
    const seq = [];
    while (seq.length < len) {
      const t = Math.floor(Math.random() * tiles.length);
      if (t !== seq[seq.length - 1]) seq.push(t);
    }
    msg.textContent = 'Watch…';
    gridEl.classList.add('watch');
    await ctx.wait(600);
    for (const i of seq) {
      tiles[i].classList.add('on');
      ctx.sfx.note(i);
      await ctx.wait(Math.max(300, 460 - len * 15));
      tiles[i].classList.remove('on');
      await ctx.wait(170);
    }
    gridEl.classList.remove('watch');
    msg.textContent = 'Your turn';
    let ok = true;
    for (let j = 0; j < len; j++) {
      if (ctx.auto) {
        const right = Math.random() < (len <= 6 ? 0.985 : 0.6);
        setTimeout(() => botTap(tiles[right ? seq[j] : (seq[j] + 1) % tiles.length]), rand(260, 420));
      }
      const tap = await nextTap(tiles, { signal, timeout: 7000 });
      const idx = tap ? tiles.indexOf(tap.el) : -1;
      if (idx === seq[j]) {
        tiles[idx].classList.add('hit');
        ctx.sfx.note(idx);
        ctx.fx.burstAt(tiles[idx], ctx.color, 6, 0.5);
        setTimeout(() => tiles[idx].classList.remove('hit'), 180);
      } else {
        ok = false;
        if (idx >= 0) tiles[idx].classList.add('bad');
        tiles[seq[j]].classList.add('was');
        break;
      }
    }
    if (ok) {
      span = len;
      rounds++;
      ctx.sfx.win();
      ctx.fx.burstAt(gridEl, ctx.color, 34, 1.1);
      msg.textContent = `${len} in a row!`;
      ctx.buzz(25);
      len++;
    } else {
      misses++;
      lives--;
      ctx.sfx.miss();
      shake(gridEl);
      ctx.buzz([40, 40, 40]);
      msg.textContent = lives ? 'Missed. Same length, new pattern.' : 'Game over';
    }
    head();
    await ctx.wait(ok ? 900 : 1300);
    tiles.forEach((t) => t.classList.remove('bad', 'was', 'hit'));
  }
  ctx.progress(1);
  return { span: Math.max(span, 2), rounds, misses };
}
