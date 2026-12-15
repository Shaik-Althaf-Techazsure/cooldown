// Head Pilot (neck): range of motion and control, from the face model's head pose.
// Part 1 measures how far the player turns left and right and looks up and down, from their own
// straight-ahead pose. Part 2 turns the head into a joystick: steer a comet into orbs for 20 seconds.
// The camera can follow a head turn to about 40°, so the game never asks for more than is comfortable.
import { rand, clamp, median } from './kit.js';

const PILOT_MS = 20000;
const ORB_MS = 4500;
const HOLD_MS = 250;

export default async function headPilot(ctx) {
  const { stage } = ctx;
  stage.innerHTML = `<div class="pilot">
      <canvas class="pilot-cv" aria-label="Head Pilot: steer the comet with your head"></canvas>
      <canvas class="pilot-cam" aria-label="Camera preview"></canvas>
      <div class="pilot-prompt" hidden>
        <svg viewBox="0 0 200 116" class="pilot-gauge" aria-hidden="true"><path d="M16 104 A84 84 0 0 1 184 104" class="track" pathLength="100"/><path d="M16 104 A84 84 0 0 1 184 104" class="bar" pathLength="100" stroke-dasharray="0 100"/></svg>
        <i class="bi pilot-arrow" aria-hidden="true"></i>
        <div class="pilot-deg">0°</div>
      </div>
      <div class="pilot-msg" aria-live="polite">Starting the camera…</div>
    </div>`;
  const cv = stage.querySelector('.pilot-cv');
  const cam = stage.querySelector('.pilot-cam');
  const prompt = stage.querySelector('.pilot-prompt');
  const arrow = stage.querySelector('.pilot-arrow');
  const degEl = stage.querySelector('.pilot-deg');
  const gaugeBar = stage.querySelector('.pilot-gauge .bar');
  const msg = stage.querySelector('.pilot-msg');
  const say = (t) => (msg.textContent = t);

  const v = await ctx.vision();
  const sim = !!v.simulated;
  const bot = (yaw, pitch) => {
    if (sim) v.poseTarget = { yaw, pitch };
  };
  ctx.cleanup(() => {
    if (sim) v.poseTarget = null;
  });

  // Camera samples
  let last = null;
  let lastAt = 0;
  let frames = 0;
  let faceFrames = 0;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const off = v.on((s) => {
    frames++;
    if (s.face && s.yaw != null && s.pitch != null) {
      faceFrames++;
      last = s;
      lastAt = performance.now();
    }
    if (cam.clientWidth) {
      const w = Math.round(cam.clientWidth * dpr);
      const h = Math.round(cam.clientHeight * dpr);
      if (cam.width !== w || cam.height !== h) {
        cam.width = w;
        cam.height = h;
      }
      v.drawPreview(cam, { hud: { ...ctx.hudOpts, scan: false, distTag: false } });
    }
  });
  ctx.cleanup(off);
  const faceOk = () => last && performance.now() - lastAt < 700;

  // Pose to screen. Ranges start at defaults and are replaced by what part 1 measures.
  let yaw0 = 0;
  let pitch0 = 0;
  let sx = 1; // which sign of yaw is the player's left; found in part 1
  let reachX = 25;
  let reachUp = 12;
  let reachDown = 15;
  let W = 0;
  let H = 0;
  const mapPose = (s) => {
    const dy = (s.yaw - yaw0) * sx; // positive: turned left
    const dp = s.pitch - pitch0; // positive: looking down
    const nx = -clamp(dy / reachX, -1.15, 1.15);
    const ny = clamp(dp > 0 ? dp / reachDown : dp / reachUp, -1.15, 1.15);
    return [W / 2 + nx * W * 0.4, H / 2 + ny * H * 0.34];
  };
  const unmap = (x, y) => {
    const nx = (x - W / 2) / (W * 0.4);
    const ny = (y - H / 2) / (H * 0.34);
    const dy = -nx * reachX;
    return { yaw: yaw0 + dy * sx, pitch: pitch0 + (ny > 0 ? ny * reachDown : ny * reachUp) };
  };

  // ---------- drawing ----------
  const g = cv.getContext('2d');
  const stars = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), r: rand(0.5, 1.8), s: rand(0.01, 0.04) }));
  const trail = [];
  let comet = null;
  let orb = null;
  let showComet = false;
  let raf = 0;
  const frame = (t) => {
    const w = Math.round(cv.clientWidth * dpr);
    const h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    W = cv.clientWidth;
    H = cv.clientHeight;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    for (const st of stars) {
      st.y = (st.y + st.s * 0.016) % 1;
      g.globalAlpha = 0.35 + 0.4 * Math.sin(t / 700 + st.x * 20) ** 2;
      g.fillStyle = '#cfe9f0';
      g.beginPath();
      g.arc(st.x * W, st.y * H, st.r, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    // The reachable area
    g.strokeStyle = 'rgba(79,227,161,.18)';
    g.setLineDash([6, 8]);
    g.lineWidth = 1.5;
    g.strokeRect(W * 0.1, H / 2 - H * 0.34, W * 0.8, H * 0.68);
    g.setLineDash([]);
    if (orb) {
      const life = 1 - (t - orb.born) / ORB_MS;
      const pulse = 1 + 0.08 * Math.sin(t / 120);
      const grad = g.createRadialGradient(orb.x, orb.y, 2, orb.x, orb.y, 34 * pulse);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, ctx.color);
      grad.addColorStop(1, 'rgba(79,227,161,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(orb.x, orb.y, 34 * pulse, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,.55)';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(orb.x, orb.y, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(life, 0, 1));
      g.stroke();
      if (orb.hold > 0) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 5;
        g.beginPath();
        g.arc(orb.x, orb.y, 40, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(orb.hold / HOLD_MS, 0, 1));
        g.stroke();
      }
    }
    if (showComet && comet) {
      trail.push([comet[0], comet[1]]);
      if (trail.length > 16) trail.shift();
      trail.forEach(([x, y], i) => {
        g.globalAlpha = (i / trail.length) * 0.5;
        g.fillStyle = ctx.color;
        g.beginPath();
        g.arc(x, y, 4 + (i / trail.length) * 10, 0, Math.PI * 2);
        g.fill();
      });
      g.globalAlpha = 1;
      const cg = g.createRadialGradient(comet[0], comet[1], 1, comet[0], comet[1], 20);
      cg.addColorStop(0, '#ffffff');
      cg.addColorStop(0.5, '#bff7dc');
      cg.addColorStop(1, 'rgba(79,227,161,0)');
      g.fillStyle = cg;
      g.beginPath();
      g.arc(comet[0], comet[1], 20, 0, Math.PI * 2);
      g.fill();
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  ctx.cleanup(() => cancelAnimationFrame(raf));
  // The comet follows the head, smoothed.
  const follow = setInterval(() => {
    if (!faceOk() || !W) return;
    const [x, y] = mapPose(last);
    comet = comet ? [comet[0] + (x - comet[0]) * 0.35, comet[1] + (y - comet[1]) * 0.35] : [x, y];
  }, 16);
  ctx.cleanup(() => clearInterval(follow));

  // ---------- straight ahead ----------
  say('Face the camera and look straight at the screen');
  bot(0, 4);
  const tFace = performance.now();
  while (!faceOk()) {
    if (performance.now() - tFace > 12000) throw new Error('Your face wasn’t found. Face the camera in good light and try again.');
    await ctx.wait(100);
  }
  const ys = [];
  const ps = [];
  const tN = performance.now();
  while (performance.now() - tN < 1300) {
    if (faceOk()) {
      ys.push(last.yaw);
      ps.push(last.pitch);
    }
    await ctx.wait(60);
  }
  yaw0 = median(ys) ?? 0;
  pitch0 = median(ps) ?? 0;
  showComet = true;

  // ---------- part 1: range ----------
  const steps = [
    { key: 'left', text: 'Slowly turn your head LEFT', icon: 'bi-arrow-left-circle-fill', max: 40, aim: () => bot(rand(33, 40), 4) },
    { key: 'right', text: 'Now slowly to the RIGHT', icon: 'bi-arrow-right-circle-fill', max: 40, aim: () => bot(-rand(30, 38), 4) },
    { key: 'up', text: 'Look UP', icon: 'bi-arrow-up-circle-fill', max: 22, aim: () => bot(0, 4 - rand(15, 21)) },
    { key: 'down', text: 'Look DOWN', icon: 'bi-arrow-down-circle-fill', max: 28, aim: () => bot(0, 4 + rand(20, 27)) },
  ];
  const range = {};
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    ctx.hud(`<span>Range ${i + 1} of 4</span>`);
    prompt.hidden = false;
    arrow.className = `bi ${st.icon} pilot-arrow`;
    say(st.text);
    st.aim();
    let peak = 0;
    let peakSigned = 0;
    let mile = 0;
    const tEnd = performance.now() + 3300;
    while (performance.now() < tEnd) {
      await ctx.wait(50);
      ctx.progress((i + 1 - (tEnd - performance.now()) / 3300) / 4 * 0.45);
      if (!faceOk()) continue;
      const dy = last.yaw - yaw0;
      const dp = last.pitch - pitch0;
      let val;
      if (st.key === 'left') {
        if (Math.abs(dy) > Math.abs(peakSigned)) peakSigned = dy;
        val = Math.abs(dy);
      } else if (st.key === 'right') val = Math.max(0, -sx * dy);
      else if (st.key === 'up') val = Math.max(0, -dp);
      else val = Math.max(0, dp);
      peak = Math.max(peak, val);
      degEl.textContent = `${Math.round(val)}°`;
      gaugeBar.setAttribute('stroke-dasharray', `${clamp((100 * peak) / st.max, 0, 100)} 100`);
      const marks = [0.4, 0.7, 0.92].map((k) => k * st.max);
      while (mile < marks.length && peak >= marks[mile]) {
        mile++;
        ctx.sfx.hit(mile * 3);
        ctx.buzz(12);
      }
    }
    if (st.key === 'left') sx = Math.sign(peakSigned) || 1;
    range[st.key] = Math.round(peak);
    ctx.fx.burstAt(degEl, ctx.color, 18);
    say('Back to the middle');
    bot(0, 4);
    await ctx.wait(900);
  }
  prompt.hidden = true;
  reachX = clamp(Math.min(range.left, range.right) * 0.75, 12, 30);
  reachUp = clamp(range.up * 0.75, 6, 18);
  reachDown = clamp(range.down * 0.75, 8, 22);

  // ---------- part 2: steer into the orbs ----------
  say('Steer the comet with your head. Catch the orbs!');
  ctx.sfx.go();
  let caught = 0;
  let total = 0;
  let combo = 0;
  let played = 0;
  let tPrev = performance.now();
  const spawn = () => {
    let x;
    let y;
    let n = 0;
    do {
      x = W / 2 + rand(-0.85, 0.85) * W * 0.4;
      y = H / 2 + rand(-0.8, 0.8) * H * 0.34;
      n++;
    } while (comet && Math.hypot(x - comet[0], y - comet[1]) < Math.min(W, H) * 0.28 && n < 20);
    orb = { x, y, born: performance.now(), hold: 0 };
    const target = unmap(x, y);
    setTimeout(() => orb && bot(target.yaw, target.pitch), rand(250, 600));
  };
  spawn();
  while (played < PILOT_MS) {
    await ctx.wait(30);
    const now = performance.now();
    const dt = now - tPrev;
    tPrev = now;
    if (!faceOk()) {
      say('Face the camera to keep playing');
      orb.born += dt; // the orb waits while the face is lost
      continue;
    }
    say('Steer the comet with your head. Catch the orbs!');
    played += dt;
    ctx.progress(0.45 + (0.55 * played) / PILOT_MS);
    ctx.hud(`<span><i class="bi bi-stars" aria-hidden="true"></i> ${caught} caught</span>${combo > 1 ? `<span class="arc-combo">×${combo}</span>` : ''}`);
    const near = comet && Math.hypot(comet[0] - orb.x, comet[1] - orb.y) < 44;
    orb.hold = near ? orb.hold + dt : 0;
    const r = cv.getBoundingClientRect();
    if (orb.hold >= HOLD_MS) {
      caught++;
      total++;
      combo++;
      ctx.sfx.hit(combo + 2);
      ctx.fx.burst(r.left + orb.x, r.top + orb.y, ctx.color, 22);
      ctx.fx.ring(r.left + orb.x, r.top + orb.y, ctx.color);
      ctx.fx.float(r.left + orb.x, r.top + orb.y - 20, combo > 2 ? `×${combo}` : '+1', '#ffffff');
      ctx.buzz(15);
      spawn();
    } else if (now - orb.born > ORB_MS) {
      total++;
      combo = 0;
      ctx.sfx.miss();
      spawn();
    }
  }
  orb = null;
  ctx.sfx.win();
  say(`${caught} orbs caught`);
  await ctx.wait(800);
  return {
    left: range.left, right: range.right, up: range.up, down: range.down,
    orbs: caught, orbsTotal: Math.max(total, caught), faceSeenPct: frames ? Math.round((100 * faceFrames) / frames) : 0,
  };
}
