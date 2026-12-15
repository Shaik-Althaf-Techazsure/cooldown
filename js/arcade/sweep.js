// Sound Sweep (ears). Part 1: a tone climbs from 8 to 20 kHz and the player taps when it fades out,
// twice, to find the top of their hearing range. Part 2: six quiet beeps, each in one ear, getting
// quieter; the player says which side. Phone speakers often stop near 15 kHz, so earphones help.
import { nextTap, botTap, rand, clamp, shake } from './kit.js';

const F0 = 8000;
const F1 = 20000;
const SWEEP_S = 13;
const REACTION_S = 0.25; // a typical tap delay, taken off the tap time
const LR_GAINS = [0.035, 0.022, 0.014, 0.009, 0.006, 0.004];

export default async function soundSweep(ctx) {
  const { stage, signal } = ctx;
  const ac = ctx.sfx.unlock();
  if (!ac) throw new Error('This browser can’t play sound.');
  stage.innerHTML = `<div class="sweep">
      <div class="arc-phase">Part 1 of 2 · How high can you hear?</div>
      <div class="sweep-viz"><canvas class="sweep-wave" aria-hidden="true"></canvas><div class="sweep-big" aria-live="polite"></div></div>
      <div class="sweep-msg" aria-live="polite">Get ready…</div>
      <button type="button" class="btn arc-big sweep-stop" disabled><i class="bi bi-volume-mute-fill" aria-hidden="true"></i> I can’t hear it</button>
      <div class="sweep-lr" hidden>
        <button type="button" class="lr-btn" data-side="L" disabled><i class="bi bi-ear-fill flip" aria-hidden="true"></i><span>Left</span></button>
        <button type="button" class="lr-btn" data-side="R" disabled><i class="bi bi-ear-fill" aria-hidden="true"></i><span>Right</span></button>
      </div>
    </div>`;
  const phase = stage.querySelector('.arc-phase');
  const msg = stage.querySelector('.sweep-msg');
  const big = stage.querySelector('.sweep-big');
  const stopBtn = stage.querySelector('.sweep-stop');
  const lrWrap = stage.querySelector('.sweep-lr');
  const lrBtns = [...stage.querySelectorAll('.lr-btn')];

  // Sounds still playing are stopped when the game ends or the player quits.
  const live = new Set();
  ctx.cleanup(() => live.forEach((n) => { try { n.stop(); } catch { /* already stopped */ } }));

  // The wave drawing: it gets busier as the tone climbs, without showing the number.
  const cv = stage.querySelector('.sweep-wave');
  const g = cv.getContext('2d');
  let waveK = 0; // 0..1 along the sweep
  let waveAmp = 0;
  let raf = 0;
  const draw = (t) => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = cv.clientWidth * dpr;
    const h = cv.clientHeight * dpr;
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    g.clearRect(0, 0, w, h);
    const cycles = 3 + waveK * 26;
    for (const [alpha, off, lw] of [[0.25, 0.6, 6], [1, 0, 2.5]]) {
      g.globalAlpha = alpha;
      g.strokeStyle = ctx.color;
      g.lineWidth = lw * dpr;
      g.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const env = Math.sin((Math.PI * x) / w);
        const y = h / 2 + Math.sin((x / w) * cycles * 2 * Math.PI - t / 90 + off) * env * waveAmp * h * 0.38;
        if (x) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  ctx.cleanup(() => cancelAnimationFrame(raf));

  // ---------- part 1: the climbing tone ----------
  const sweeps = [];
  for (let i = 0; i < 2; i++) {
    ctx.hud(`<span>Sweep ${i + 1} of 2</span>`);
    msg.textContent = i ? 'Once more, to be sure.' : 'Listen closely…';
    big.textContent = '';
    stopBtn.disabled = true;
    await ctx.wait(1100);
    const o = ac.createOscillator();
    const gain = ac.createGain();
    const t = ac.currentTime + 0.05;
    o.type = 'sine';
    o.frequency.setValueAtTime(F0, t);
    o.frequency.exponentialRampToValueAtTime(F1, t + SWEEP_S);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.05, t + 0.3);
    o.connect(gain).connect(ac.destination);
    o.start(t);
    o.stop(t + SWEEP_S + 0.1);
    live.add(o);
    const started = performance.now() + 50;
    stopBtn.disabled = false;
    msg.textContent = 'Tap the moment it goes silent';
    const anim = setInterval(() => {
      const k = clamp((performance.now() - started) / (SWEEP_S * 1000), 0, 1);
      waveK = k;
      waveAmp = 0.35 + 0.65 * (1 - k * 0.6);
      ctx.progress((i + k) / 2 * 0.7);
    }, 50);
    if (ctx.auto) {
      const f = rand(14200, 16800);
      setTimeout(() => botTap(stopBtn), (SWEEP_S * Math.log(f / F0)) / Math.log(F1 / F0) * 1000 + REACTION_S * 1000);
    }
    let tap;
    try {
      tap = await nextTap(stopBtn, { signal, timeout: (SWEEP_S + 0.4) * 1000 });
    } finally {
      clearInterval(anim);
    }
    gain.gain.cancelScheduledValues(ac.currentTime);
    gain.gain.setTargetAtTime(0.0001, ac.currentTime, 0.015);
    try { o.stop(ac.currentTime + 0.1); } catch { /* already stopped */ }
    waveAmp = 0.05;
    stopBtn.disabled = true;
    const secs = tap ? (tap.t - started) / 1000 : SWEEP_S;
    const f = F0 * (F1 / F0) ** (clamp(secs - REACTION_S, 0, SWEEP_S) / SWEEP_S);
    sweeps.push(f);
    ctx.sfx.hit(i * 3);
    ctx.fx.burstAt(big, ctx.color, 14);
    big.textContent = `${(f / 1000).toFixed(1)} kHz`;
    msg.textContent = tap ? 'Got it.' : 'It reached the top of the sweep.';
    await ctx.wait(1100);
  }
  const maxHz = Math.round(sweeps.reduce((a, b) => a + b, 0) / sweeps.length);
  big.textContent = `${(maxHz / 1000).toFixed(1)} kHz`;
  big.classList.add('pop');
  msg.textContent = 'The highest tone you heard';
  ctx.sfx.win();
  await ctx.wait(1500);
  big.classList.remove('pop');

  // ---------- part 2: left or right ----------
  phase.textContent = 'Part 2 of 2 · Which ear?';
  stopBtn.hidden = true;
  lrWrap.hidden = false;
  big.textContent = '';
  waveAmp = 0;
  const sides = ['L', 'L', 'L', 'R', 'R', 'R'].sort(() => Math.random() - 0.5);
  let lrCorrect = 0;
  let missL = 0;
  let missR = 0;
  for (let i = 0; i < sides.length; i++) {
    const side = sides[i];
    ctx.hud(`<span>Beep ${i + 1} of ${sides.length}</span>`);
    ctx.progress(0.7 + (0.3 * i) / sides.length);
    lrBtns.forEach((b) => (b.disabled = true));
    msg.textContent = 'Listen…';
    await ctx.wait(rand(700, 1300));
    const o = ac.createOscillator();
    const gain = ac.createGain();
    const pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
    const t = ac.currentTime + 0.02;
    o.frequency.value = 1000;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(LR_GAINS[i], t + 0.03);
    gain.gain.setValueAtTime(LR_GAINS[i], t + 0.27);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(gain);
    if (pan) {
      pan.pan.value = side === 'L' ? -1 : 1;
      gain.connect(pan).connect(ac.destination);
    } else gain.connect(ac.destination);
    o.start(t);
    o.stop(t + 0.35);
    live.add(o);
    waveAmp = 0.5;
    setTimeout(() => (waveAmp = 0), 330);
    lrBtns.forEach((b) => (b.disabled = false));
    msg.textContent = 'Which side?';
    if (ctx.auto) setTimeout(() => botTap(lrBtns[(Math.random() < 0.9 ? side : side === 'L' ? 'R' : 'L') === 'L' ? 0 : 1]), rand(450, 800));
    const tap = await nextTap(lrBtns, { signal, timeout: 3200 });
    lrBtns.forEach((b) => (b.disabled = true));
    if (tap && tap.el.dataset.side === side) {
      lrCorrect++;
      ctx.sfx.hit(lrCorrect);
      ctx.fx.burstAt(tap.el, ctx.color, 14);
      tap.el.classList.add('good');
      msg.textContent = 'Right!';
    } else {
      if (side === 'L') missL++;
      else missR++;
      ctx.sfx.miss();
      shake(lrWrap);
      lrBtns[side === 'L' ? 0 : 1].classList.add('was');
      msg.textContent = tap ? `It was on the ${side === 'L' ? 'left' : 'right'}` : `Missed. It was on the ${side === 'L' ? 'left' : 'right'}`;
    }
    await ctx.wait(650);
    lrBtns.forEach((b) => b.classList.remove('good', 'was'));
  }
  ctx.progress(1);
  return { maxHz, sweeps: sweeps.map(Math.round), lrCorrect, lrTotal: sides.length, missL, missR };
}
