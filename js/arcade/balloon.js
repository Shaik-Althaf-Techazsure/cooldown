// Breath Balloon (lungs): breath control, as the longest steady "aaah" the player can hold in one
// breath (speech therapists call it maximum phonation time). The microphone is read as a loudness
// level in memory only; no sound is recorded or kept. Short gaps under 0.4 s don't end the breath.
import { rand, mean, sd, clamp } from './kit.js';

const CAP_S = 30;
const GAP_MS = 400;
const MARKS = [10, 15, 20, 25];

export default async function breathBalloon(ctx) {
  const { stage } = ctx;
  stage.innerHTML = `<div class="balloon">
      <div class="bl-time"><span>0.0</span><small>s</small></div>
      <div class="bl-msg" aria-live="polite">Starting the microphone…</div>
      <div class="bl-sky">
        <svg viewBox="0 0 300 380" class="bl-svg" aria-hidden="true">
          <defs>
            <radialGradient id="blG" cx="38%" cy="32%" r="70%"><stop offset="0" stop-color="#ffffff" stop-opacity=".9"/><stop offset=".25" class="bl-c1"/><stop offset="1" class="bl-c2"/></radialGradient>
          </defs>
          ${MARKS.map((s) => `<circle cx="150" cy="170" r="${radiusFor(s)}" class="bl-mark" data-s="${s}"/><text x="${150 + radiusFor(s) * 0.71 + 4}" y="${170 - radiusFor(s) * 0.71}" class="bl-mark-t">${s}s</text>`).join('')}
          <g class="bl-float">
            <path class="bl-string" d="M150 250 Q 140 300 152 370" fill="none"/>
            <g class="bl-body"><ellipse cx="150" cy="170" rx="40" ry="46" fill="url(#blG)"/><path d="M144 214 L156 214 L150 224 Z" class="bl-knot"/></g>
          </g>
        </svg>
      </div>
      <div class="bl-meter" aria-hidden="true"><div class="bl-level"></div><div class="bl-thresh"></div></div>
    </div>`;
  const timeEl = stage.querySelector('.bl-time span');
  const msg = stage.querySelector('.bl-msg');
  const body = stage.querySelector('.bl-body');
  const ell = body.querySelector('ellipse');
  const knot = body.querySelector('.bl-knot');
  const str = stage.querySelector('.bl-string');
  const floatG = stage.querySelector('.bl-float');
  const levelEl = stage.querySelector('.bl-level');
  const threshEl = stage.querySelector('.bl-thresh');
  const c1 = stage.querySelector('.bl-c1');
  const c2 = stage.querySelector('.bl-c2');
  const say = (t) => (msg.textContent = t);

  // ---------- the loudness reader ----------
  const stream = await ctx.mic();
  let read;
  if (stream) {
    const ac = ctx.sfx.unlock();
    const src = ac.createMediaStreamSource(stream);
    const an = ac.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    ctx.cleanup(() => src.disconnect());
    const buf = new Float32Array(an.fftSize);
    read = () => {
      an.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      return 20 * Math.log10(Math.sqrt(s / buf.length) + 1e-9);
    };
  } else {
    // Simulated mode: a quiet room, then one steady "aaah" of 14 to 19 seconds.
    const sim = { start: null, dur: rand(14, 19) };
    read = () => {
      const now = performance.now();
      if (sim.voiceAt && now >= sim.voiceAt) {
        const el = (now - sim.voiceAt) / 1000;
        if (el < sim.dur) return -23 + 1.6 * Math.sin(el * 2.1) + rand(-1, 1) - (el > sim.dur - 2 ? (el - sim.dur + 2) * 4 : 0);
      }
      return -64 + rand(-2, 2);
    };
    ctx.simVoice = (delay) => (sim.voiceAt = performance.now() + delay);
  }
  const toMeter = (db) => clamp((db + 70) / 60, 0, 1);

  // ---------- quiet room ----------
  say('Shh… listening to the room');
  ctx.hud('<span>Quiet, please</span>');
  const quiet = [];
  const tq = performance.now();
  while (performance.now() - tq < 1600) {
    const db = read();
    quiet.push(db);
    levelEl.style.transform = `scaleX(${toMeter(db)})`;
    ctx.progress(((performance.now() - tq) / 1600) * 0.1);
    await ctx.wait(30);
  }
  quiet.sort((a, b) => a - b);
  const floor = quiet[Math.floor(quiet.length * 0.9)] ?? -60;
  const threshold = Math.max(floor + 12, -52);
  threshEl.style.left = `${toMeter(threshold) * 100}%`;

  // ---------- breathe in ----------
  for (const n of [3, 2, 1]) {
    say(`Deep breath in… ${n}`);
    ctx.sfx.count();
    setBalloon(0.75 + (3 - n) * 0.05, 0);
    await ctx.wait(750);
  }
  say('Now: “aaah”, steady, as long as you can!');
  ctx.sfx.go();
  ctx.hud('<span>Keep going</span>');
  ctx.simVoice?.(rand(300, 700));

  // ---------- the long "aaah" ----------
  let start = null;
  let lastVoiced = 0;
  const lin = [];
  let mark = 0;
  const tWait = performance.now();
  while (true) {
    await ctx.wait(30);
    const now = performance.now();
    const db = read();
    levelEl.style.transform = `scaleX(${toMeter(db)})`;
    const voiced = db > threshold;
    if (start == null) {
      if (voiced) {
        start = now;
        lastVoiced = now;
      } else if (now - tWait > 6000) break; // nothing heard
      continue;
    }
    if (voiced) {
      lastVoiced = now;
      lin.push({ t: now, v: 10 ** (db / 20) });
    }
    const el = (lastVoiced - start) / 1000;
    timeEl.textContent = el.toFixed(1);
    ctx.progress(0.1 + 0.9 * Math.min(1, el / 25));
    const loud = clamp((db - threshold) / 25, 0, 1);
    setBalloon(Math.min(1, el / 25), voiced ? loud : 0);
    while (mark < MARKS.length && el >= MARKS[mark]) {
      const m = stage.querySelector(`.bl-mark[data-s="${MARKS[mark]}"]`);
      m?.classList.add('hit');
      ctx.sfx.hit(mark * 3 + 3);
      ctx.fx.burstAt(timeEl, ctx.color, 18);
      const r = timeEl.getBoundingClientRect();
      ctx.fx.float(r.left + r.width / 2, r.bottom + 10, mark === MARKS.length - 1 ? 'Huge!' : `${MARKS[mark]} s!`, '#ffffff', 24);
      ctx.buzz(20);
      mark++;
    }
    if (now - lastVoiced > GAP_MS || el >= CAP_S) break;
  }

  const seconds = start == null ? 0 : Math.min(CAP_S, (lastVoiced - start) / 1000);
  // Steadiness: how much the loudness wavered, leaving out the first and last half second.
  const mid = lin.filter((p) => p.t > start + 500 && p.t < lastVoiced - 500).map((p) => p.v);
  const steadyCv = mid.length > 10 ? sd(mid) / mean(mid) : null;

  // Hearing nothing says nothing about the player's breath, so it gets no score.
  if (start == null) {
    throw new Error(floor < -100
      ? 'The microphone is silent. Another app, such as a screen recorder, may be using it. Close it and try again.'
      : 'We didn’t hear you. Move somewhere quieter, hold the phone closer and try again.');
  }
  say(seconds >= 15 ? 'What a breath!' : 'Nice. Breathe normally now.');
  ctx.sfx.win();
  floatG.classList.add('away');
  ctx.hud(`<span>${seconds.toFixed(1)} s</span>`);
  timeEl.textContent = seconds.toFixed(1);
  await ctx.wait(1500);
  return { seconds, steadyCv, floorDb: Math.round(floor) };

  // Balloon size from 0 to 1, with a wobble from the voice.
  function setBalloon(k, wobble) {
    const r = 40 + 85 * k;
    const wob = wobble * 6 * Math.sin(performance.now() / 70);
    ell.setAttribute('rx', (r + wob).toFixed(1));
    ell.setAttribute('ry', (r * 1.12 - wob * 0.5).toFixed(1));
    const bottom = 170 + r * 1.12;
    knot.setAttribute('d', `M144 ${bottom - 2} L156 ${bottom - 2} L150 ${bottom + 9} Z`);
    str.setAttribute('d', `M150 ${bottom + 8} Q ${140 + 8 * Math.sin(performance.now() / 400)} ${bottom + 50} 152 370`);
    const hue = 210 - 190 * k; // sky blue to coral
    c1.setAttribute('stop-color', `hsl(${hue} 95% 70%)`);
    c2.setAttribute('stop-color', `hsl(${hue} 80% 45%)`);
  }
}

function radiusFor(s) {
  return 40 + 85 * Math.min(1, s / 25);
}
