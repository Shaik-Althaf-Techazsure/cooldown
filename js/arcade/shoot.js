// Finger Shooter (hands): aim with two fingers in the air and snap them shut to shoot. The front camera follows the
// fingertips; nothing on the screen is touched. First two practice shots, so the game knows the player's hand.
import { rand, clamp, fitCanvas, drawCam } from './kit.js';
import { Snap, Steady } from './gestures.js';

const PLAY_MS = 40000;
const LIFE_MS = 4200;
const R = 40;
// The part of the camera picture that covers the whole screen, so small hand moves reach every corner.
const BOX = { x0: 0.18, x1: 0.82, y0: 0.14, y1: 0.68 };

export default async function fingerShooter(ctx) {
  const { stage } = ctx;
  stage.innerHTML = `<div class="pilot shoot">
      <canvas class="pilot-cv" aria-label="Finger Shooter: aim with two fingers"></canvas>
      <canvas class="pilot-cam" aria-label="Camera preview"></canvas>
      <div class="pilot-msg" aria-live="polite">Starting the camera…</div>
    </div>`;
  const cv = stage.querySelector('.pilot-cv');
  const cam = stage.querySelector('.pilot-cam');
  const msg = stage.querySelector('.pilot-msg');
  const say = (t) => msg.textContent !== t && (msg.textContent = t);

  const v = await ctx.hands();
  v.targetFps = 30;
  const sim = !!v.simulated;

  let W = 1;
  let H = 1;
  let aim = null; // where the fingers point, in canvas pixels
  let seenAt = 0;
  let ready = false;
  let gapLevel = 1;
  let onShot = null;
  let fired = 0;
  const past = []; // where the aim was a moment ago: snapping the fingers moves them a little
  const steady = new Steady();
  const fingers = new Snap();
  const thumb = new Snap({ min: 0.5, start: 0.7, shut: 0.42 });
  const flashes = [];

  ctx.cleanup(v.on((s) => {
    const now = performance.now();
    drawCam(v, cam);
    if (!s.hand) return;
    seenAt = now;
    ready = s.ready;
    const [x, y] = steady.update(
      clamp((s.x - BOX.x0) / (BOX.x1 - BOX.x0), -0.05, 1.05), clamp((s.y - BOX.y0) / (BOX.y1 - BOX.y0), -0.05, 1.05), s.t);
    aim = [clamp(x, 0, 1) * W, clamp(y, 0, 1) * H];
    past.push({ t: s.t, x: aim[0], y: aim[1] });
    while (past.length > 2 && past[0].t < s.t - 600) past.shift();
    gapLevel = fingers.level(s.gap);
    const a = fingers.update(s.gap, s.t);
    const b = thumb.update(s.thumb, s.t); // a finger gun works too: drop the thumb
    if (!(a || b) || !s.ready) return;
    const then = past.filter((p) => p.t <= s.t - 110).pop() || past[0];
    shoot(then.x, then.y, now);
  }));

  function shoot(x, y, now) {
    fired = now;
    ctx.sfx.shot();
    ctx.buzz(25);
    flashes.push({ x, y, t: now });
    onShot?.(x, y, now);
  }

  // ---------- drawing ----------
  const stars = Array.from({ length: 60 }, () => ({ x: Math.random(), y: Math.random(), r: rand(0.5, 1.7) }));
  let targets = [];
  let raf = 0;
  const frame = (t) => {
    let g;
    [g, W, H] = fitCanvas(cv);
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#cfe9f0';
    for (const s of stars) {
      g.globalAlpha = 0.25 + 0.35 * Math.sin(t / 800 + s.x * 20) ** 2;
      g.fillRect(s.x * W, s.y * H, s.r * 2, s.r * 2);
    }
    g.globalAlpha = 1;
    for (const o of targets) {
      const left = clamp(1 - (t - o.born) / LIFE_MS, 0, 1);
      const pop = clamp((t - o.born) / 160, 0, 1); // a frame's time can be a little before the target's
      [[1, o.color], [0.72, '#eef3f5'], [0.46, o.color], [0.18, '#eef3f5']].forEach(([k, c]) => {
        g.fillStyle = c;
        g.beginPath();
        g.arc(o.x, o.y, R * k * pop, 0, Math.PI * 2);
        g.fill();
      });
      g.strokeStyle = 'rgba(255,255,255,.75)';
      g.lineWidth = 4;
      g.beginPath();
      g.arc(o.x, o.y, R + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left);
      g.stroke();
    }
    while (flashes.length && t - flashes[0].t > 260) flashes.shift();
    for (const f of flashes) {
      const k = clamp((t - f.t) / 260, 0, 1);
      g.globalAlpha = 1 - k;
      g.strokeStyle = '#ffe08a';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(f.x, f.y, 10 + 46 * k, 0, Math.PI * 2);
      g.stroke();
      g.beginPath(); // the shot's trail, from the bottom of the screen
      g.moveTo(W / 2, H);
      g.lineTo(f.x, f.y);
      g.stroke();
      g.globalAlpha = 1;
    }
    if (aim) {
      const kick = Math.max(0, 1 - (t - fired) / 120) * 10;
      const r = 13 + 13 * gapLevel + kick;
      const ok = performance.now() - seenAt < 350 && ready;
      g.globalAlpha = ok ? 1 : 0.35;
      g.strokeStyle = ok ? '#ffffff' : '#ff7a50';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(aim[0], aim[1], r, 0, Math.PI * 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        g.moveTo(aim[0] + dx * (r - 5), aim[1] + dy * (r - 5));
        g.lineTo(aim[0] + dx * (r + 9), aim[1] + dy * (r + 9));
      }
      g.stroke();
      g.fillStyle = ctx.color;
      g.beginPath();
      g.arc(aim[0], aim[1], 4, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  ctx.cleanup(() => cancelAnimationFrame(raf));
  const seen = () => performance.now() - seenAt < 500;
  const hint = () => (!seen() ? 'Show two fingers to the front camera, about 30 cm away' : !ready ? 'Hold two fingers up straight, like a V' : null);

  // ---------- two practice shots ----------
  let shots = 0;
  onShot = () => {
    shots++;
    ctx.sfx.hit(shots * 4);
  };
  ctx.hud('<span>Practice</span>');
  const t0 = performance.now();
  let waited = performance.now();
  while (shots < 2) {
    await ctx.wait(60);
    const now = performance.now();
    if (sim && now - t0 > 900 * (shots + 1)) v.snap();
    if (seen()) waited = now;
    if (now - waited > 20000) throw new Error('No hand was found. Hold two fingers up in front of the camera, in good light, and try again.');
    if (now - t0 > 45000) break; // go on: the first real targets teach it too
    say(hint() || (shots ? 'Good. Open them, and snap again' : 'Now snap your two fingers shut to shoot'));
    ctx.progress(0.05 * shots);
  }

  // ---------- the game ----------
  let hits = 0;
  let gone = 0;
  let combo = 0;
  let total = 0;
  let aimed = 0;
  const times = [];
  const colors = ['#ff7a50', '#ff6fae', '#a58bff', '#4fe3a1', '#ffc35a'];
  const spawn = () => {
    let x;
    let y;
    let n = 0;
    do {
      x = rand(0.14, 0.86) * W;
      y = rand(0.2, 0.74) * H;
      n++;
    } while (n < 30 && (targets.some((o) => Math.hypot(o.x - x, o.y - y) < 3 * R) || (aim && Math.hypot(aim[0] - x, aim[1] - y) < 3 * R)));
    targets.push({ x, y, born: performance.now(), color: colors[total % colors.length] });
    total++;
  };
  const r = () => cv.getBoundingClientRect();
  onShot = (x, y, now) => {
    aimed++;
    // A little help: a near miss counts, because a fingertip in the air is never as exact as a tap.
    const o = targets.map((q) => ({ q, d: Math.hypot(q.x - x, q.y - y) })).filter((q) => q.d < R + 24).sort((a, b) => a.d - b.d)[0]?.q;
    if (!o) {
      combo = 0;
      return;
    }
    targets = targets.filter((q) => q !== o);
    hits++;
    combo++;
    times.push(now - o.born);
    ctx.sfx.pop();
    ctx.sfx.hit(combo + 2);
    const b = r();
    ctx.fx.burst(b.left + o.x, b.top + o.y, o.color, 26, 1.1);
    ctx.fx.float(b.left + o.x, b.top + o.y - 20, combo > 2 ? `×${combo}` : '+1', '#ffffff', 24);
  };
  say('Aim, then snap your fingers shut!');
  ctx.sfx.go();
  let played = 0;
  let tPrev = performance.now();
  let nextAt = 0;
  let botAt = 0;
  while (played < PLAY_MS) {
    await ctx.wait(25);
    const now = performance.now();
    const dt = now - tPrev;
    tPrev = now;
    if (!seen()) {
      say('Show two fingers to the camera to keep playing');
      targets.forEach((o) => (o.born += dt)); // everything waits while the hand is away
      continue;
    }
    say(hint() || 'Aim, then snap your fingers shut!');
    played += dt;
    ctx.progress(0.1 + (0.9 * played) / PLAY_MS);
    ctx.hud(`<span><i class="bi bi-bullseye" aria-hidden="true"></i> ${hits}</span>${combo > 1 ? `<span class="arc-combo">×${combo}</span>` : ''}`);
    const late = targets.filter((o) => now - o.born > LIFE_MS);
    if (late.length) {
      gone += late.length;
      combo = 0;
      targets = targets.filter((o) => !late.includes(o));
      ctx.sfx.miss();
    }
    const want = played > PLAY_MS * 0.5 ? 2 : 1; // two at a time in the second half
    if (targets.length < want && played > nextAt && played < PLAY_MS - 1200) {
      spawn();
      nextAt = played + 350;
    }
    if (sim && targets[0]) {
      const o = targets[0];
      v.target = { x: BOX.x0 + (o.x / W) * (BOX.x1 - BOX.x0), y: BOX.y0 + (o.y / H) * (BOX.y1 - BOX.y0) };
      if (aim && Math.hypot(aim[0] - o.x, aim[1] - o.y) < R * 0.7 && now > botAt) {
        v.snap();
        botAt = now + rand(450, 800);
      }
    }
  }
  onShot = null;
  if (!aimed) throw new Error('Your fingers were seen, but no shot was. Open the two fingers wide like a V, then snap them together.');
  total = Math.max(hits + gone, hits); // targets still on screen at the end do not count against the player
  targets = [];
  ctx.sfx.win();
  say(`${hits} targets shot`);
  await ctx.wait(900);
  return {
    hits, targets: total, shots: aimed, accuracy: aimed ? hits / aimed : 0,
    avgMs: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
  };
}
