// Blow Up (lungs): breathe in, then blow, and the balloon on screen fills. The front camera watches the lips; it cannot
// see air. If the player allows the microphone, it checks that air can be heard too. Three breaths.
import { clamp, drawCam, mean } from './kit.js';
import { MouthSense } from './gestures.js';

const BREATHS = 3;
const CAP_S = 20;
const GAP_MS = 450;
const IN_MS = 1800;
const MARKS = [3, 6, 9, 12];

export default async function blowUp(ctx) {
  const { stage } = ctx;
  stage.innerHTML = `<div class="balloon blowup">
      <canvas class="pilot-cam" aria-label="Camera preview"></canvas>
      <div class="bl-time"><span>0.0</span><small>s</small></div>
      <div class="bu-dots" aria-hidden="true">${'<i></i>'.repeat(BREATHS)}</div>
      <div class="bl-sky">
        <svg viewBox="0 0 300 380" class="bl-svg" aria-hidden="true">
          <defs><radialGradient id="buG" cx="38%" cy="32%" r="70%"><stop offset="0" stop-color="#ffffff" stop-opacity=".9"/><stop offset=".25" class="bl-c1"/><stop offset="1" class="bl-c2"/></radialGradient></defs>
          <g class="bl-float">
            <g class="bl-body"><ellipse cx="150" cy="200" rx="26" ry="30" fill="url(#buG)"/><path class="bl-knot"/></g>
          </g>
          <path class="bu-tube" d="M150 372 L150 345" />
        </svg>
      </div>
      <div class="bl-msg big" aria-live="polite">Starting the camera…</div>
      <div class="bl-meter" aria-hidden="true"><div class="bl-level"></div></div>
    </div>`;
  const timeEl = stage.querySelector('.bl-time span');
  const msg = stage.querySelector('.bl-msg');
  const cam = stage.querySelector('.pilot-cam');
  const ell = stage.querySelector('ellipse');
  const knot = stage.querySelector('.bl-knot');
  const tube = stage.querySelector('.bu-tube');
  const floatG = stage.querySelector('.bl-float');
  const level = stage.querySelector('.bl-level');
  const dots = [...stage.querySelectorAll('.bu-dots i')];
  const c1 = stage.querySelector('.bl-c1');
  const c2 = stage.querySelector('.bl-c2');
  const say = (t) => msg.textContent !== t && (msg.textContent = t);
  const meter = (k) => (level.style.transform = `scaleX(${clamp(k, 0, 1)})`);
  setBalloon(0, 0);

  const v = await ctx.vision();
  v.targetFps = 30;
  const sim = !!v.simulated;
  const act = (what) => {
    if (sim) v.mouthTarget = what;
  };
  ctx.cleanup(() => act(null));

  // The microphone is extra: without it, the camera alone runs the game.
  let loud = null;
  try {
    const stream = await ctx.mic();
    if (stream) {
      const ac = ctx.sfx.unlock();
      const src = ac.createMediaStreamSource(stream);
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
      ctx.cleanup(() => src.disconnect());
      const buf = new Float32Array(an.fftSize);
      loud = () => {
        an.getFloatTimeDomainData(buf);
        let s = 0;
        for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
        return 10 * Math.log10(s / buf.length + 1e-12);
      };
    }
  } catch {
    loud = null;
  }

  const sense = new MouthSense();
  let mouth = null;
  let faceAt = 0;
  let rest = null;
  let lips = '#eef3f5';
  ctx.cleanup(v.on((s) => {
    drawCam(v, cam, { lips, hud: { ...ctx.hudOpts, scan: false, distTag: false } });
    if (!s.face || !s.mouth) return;
    faceAt = performance.now();
    mouth = s.mouth;
    rest?.push(s.mouth);
  }));
  const faceOk = () => performance.now() - faceAt < 600;

  // ---------- the mouth at rest, and how quiet the room is ----------
  say('Look at the camera');
  const tFace = performance.now();
  while (!faceOk()) {
    if (performance.now() - tFace > 12000) throw new Error('Your face wasn’t found. Face the camera in good light and try again.');
    await ctx.wait(100);
  }
  say('Close your mouth and relax');
  ctx.hud('<span>Set up</span>');
  await ctx.wait(700);
  rest = [];
  const quiet = [];
  const tq = performance.now();
  while (performance.now() - tq < 1500) {
    if (loud) quiet.push(loud());
    await ctx.wait(40);
  }
  if (rest.length) sense.setRest(rest);
  rest = null;
  quiet.sort((a, b) => a - b);
  const airAt = loud ? (quiet[Math.floor(quiet.length * 0.9)] ?? -70) + 8 : null;

  // ---------- three breaths ----------
  const blows = [];
  const heard = [];
  let breathsIn = 0;
  for (let n = 0; n < BREATHS; n++) {
    ctx.hud(`<span>Breath ${n + 1} of ${BREATHS}</span>`);
    floatG.classList.remove('away');
    timeEl.textContent = '0.0';
    setBalloon(0, 0);

    // In
    say('Breathe IN… open your mouth');
    ctx.sfx.tone(260, { dur: 0.5, type: 'sine', gain: 0.07, slide: 520 });
    act('in');
    let inMs = 0;
    let last = performance.now();
    const tIn = last;
    while (inMs < IN_MS && performance.now() - tIn < 5000) {
      await ctx.wait(30);
      const now = performance.now();
      const yes = faceOk() && sense.breathingIn(mouth);
      if (yes) inMs += now - last;
      last = now;
      lips = yes ? '#4fe3a1' : '#eef3f5';
      meter(inMs / IN_MS);
    }
    if (inMs >= IN_MS * 0.6) breathsIn++;

    // Out
    say('Now BLOW! Round lips, long and steady');
    ctx.sfx.go();
    act('blow');
    const simEnd = performance.now() + 4500 + 1800 * n;
    await ctx.wait(250); // the mouth needs a moment to change shape
    let start = null;
    let lastBlow = 0;
    let mark = 0;
    const air = [];
    let quietUntil = performance.now() + 350; // the game's own sounds are not breath
    const tOut = performance.now();
    while (true) {
      await ctx.wait(30);
      const now = performance.now();
      if (sim && now > simEnd) act(null);
      const yes = faceOk() && sense.blowing(mouth);
      lips = yes ? '#ffc35a' : '#eef3f5';
      if (start == null) {
        meter(0);
        if (yes) {
          start = now;
          lastBlow = now;
        } else if (now - tOut > 6000) break;
        else if (now - tOut > 2500) say('Push your lips forward, as if blowing out a candle');
        continue;
      }
      if (yes) {
        lastBlow = now;
        if (loud && now > quietUntil) air.push(loud() > airAt ? 1 : 0);
      }
      const s = Math.min(CAP_S, (lastBlow - start) / 1000);
      timeEl.textContent = s.toFixed(1);
      meter(yes ? 0.35 + 0.65 * sense.round(mouth) : 0.1);
      setBalloon(Math.min(1, s / MARKS[MARKS.length - 1]), yes ? 1 : 0);
      if (mark < MARKS.length && s >= MARKS[mark]) {
        ctx.sfx.hit(mark * 3 + 4);
        quietUntil = now + 250;
        ctx.buzz(20);
        const b = timeEl.getBoundingClientRect();
        ctx.fx.float(b.left + b.width / 2, b.bottom + 14, `${MARKS[mark]} s!`, '#ffffff', 24);
        mark++;
      }
      ctx.progress((n + Math.min(1, s / 10)) / BREATHS);
      if (now - lastBlow > GAP_MS || s >= CAP_S) break;
    }
    act(null);
    lips = '#eef3f5';
    meter(0);
    const s = start == null ? 0 : Math.min(CAP_S, (lastBlow - start) / 1000);
    blows.push(s);
    if (air.length > 8) heard.push(mean(air));
    if (s >= 1) {
      dots[n].classList.add('on');
      if (s >= MARKS[MARKS.length - 1]) {
        ctx.sfx.pop(); // blown until it burst
        const b = ell.getBoundingClientRect();
        ctx.fx.burst(b.left + b.width / 2, b.top + b.height / 2, '#ff7a50', 60, 1.5);
        setBalloon(0, 0);
        say('Pop! What a breath');
      } else {
        ctx.sfx.win();
        floatG.classList.add('away');
        say(`${s.toFixed(1)} seconds. Let it fly!`);
      }
    } else {
      ctx.sfx.miss();
      say('The camera didn’t see you blow. Keep your mouth in the picture');
    }
    ctx.progress((n + 1) / BREATHS);
    await ctx.wait(1500);
    if (n < BREATHS - 1) {
      say('Breathe normally for a moment');
      await ctx.wait(2500); // a rest between big breaths, so nobody gets light-headed
    }
  }
  if (!blows.some((s) => s >= 1)) throw new Error('The camera didn’t see you blow. Keep your whole face in the picture, in good light, and push your lips well forward.');
  return {
    best: Math.max(...blows), total: blows.reduce((a, b) => a + b, 0), blows: blows.filter((s) => s >= 1).length,
    breathsIn, breaths: BREATHS, heard: heard.length ? mean(heard) : null,
  };

  // 0 to 1, with a shiver while air goes in. The neck stays on the tube.
  function setBalloon(k, shiver) {
    const r = 26 + 92 * Math.sqrt(k);
    const w = shiver * 2.5 * Math.sin(performance.now() / 45);
    const ry = r * 1.14;
    const cy = 336 - ry;
    ell.setAttribute('cy', cy.toFixed(1));
    ell.setAttribute('rx', (r + w).toFixed(1));
    ell.setAttribute('ry', (ry - w).toFixed(1));
    knot.setAttribute('d', 'M143 346 L157 346 L150 333 Z');
    tube.style.opacity = 1;
    const hue = 205 - 190 * k;
    c1.setAttribute('stop-color', `hsl(${hue} 95% 70%)`);
    c2.setAttribute('stop-color', `hsl(${hue} 80% 45%)`);
  }
}
