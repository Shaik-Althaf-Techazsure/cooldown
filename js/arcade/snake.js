// Eye Snake (eyes): the snake turns where the player glances. A phone is so small that looking at its edge hardly
// moves the eyes, so the player looks past the edge and back. Part 1 learns their middle and how far they look each
// way; part 2 is the game. Turning the head while still looking at the screen does not steer.
import { clamp, fitCanvas, drawCam } from './kit.js';
import { GazeStick, totalGaze } from './gestures.js';

const PLAY_MS = 60000;
const COLS = 7;
const ROWS = 10;
const STEP = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const BACK = { left: 'right', right: 'left', up: 'down', down: 'up' };

export default async function eyeSnake(ctx) {
  const { stage } = ctx;
  stage.innerHTML = `<div class="pilot esnake">
      <canvas class="pilot-cv" aria-label="Eye Snake: look left, right, up or down to turn"></canvas>
      <canvas class="pilot-cam" aria-label="Camera preview"></canvas>
      ${Object.keys(STEP).map((d) => `<i class="bi bi-caret-${d}-fill es-arrow es-${d}" aria-hidden="true"></i>`).join('')}
      <div class="es-dot" hidden></div>
      <div class="pilot-msg" aria-live="polite">Starting the camera…</div>
    </div>`;
  const cv = stage.querySelector('.pilot-cv');
  const cam = stage.querySelector('.pilot-cam');
  const dot = stage.querySelector('.es-dot');
  const msg = stage.querySelector('.pilot-msg');
  const arrows = Object.fromEntries(Object.keys(STEP).map((d) => [d, stage.querySelector(`.es-${d}`)]));
  const say = (t) => msg.textContent !== t && (msg.textContent = t);

  const v = await ctx.vision();
  v.targetFps = 30;
  const sim = !!v.simulated;
  const look = (d, far = 13) => {
    if (sim) v.gazeTarget = d ? { x: STEP[d][0] * far, y: STEP[d][1] * far } : null;
  };
  ctx.cleanup(() => look(null));

  const stick = new GazeStick();
  let faceAt = 0;
  let frames = 0;
  let faces = 0;
  let collect = null;
  let onTurn = null;
  ctx.cleanup(v.on((s) => {
    frames++;
    drawCam(v, cam, { hud: { ...ctx.hudOpts, scan: false, distTag: false } });
    if (!s.face || !s.gaze) return;
    faces++;
    faceAt = performance.now();
    if (s.blink > ctx.blinkOpen + 0.35) return; // mid-blink, the iris cannot be seen
    const p = totalGaze(s);
    if (collect) collect.push(p);
    else if (onTurn) {
      const d = stick.update(p);
      for (const k in arrows) arrows[k].style.setProperty('--p', clamp(stick.pull[k], 0, 1).toFixed(2));
      if (d) onTurn(d);
    }
  }));
  const faceOk = () => performance.now() - faceAt < 700;

  // ---------- the board ----------
  let snake = [];
  let dir = 'right';
  let apple = null;
  let raf = 0;
  const frame = (t) => {
    const [g, W, H] = fitCanvas(cv);
    g.clearRect(0, 0, W, H);
    if (snake.length) {
      const top = 92; // room for the camera view
      const bottom = 78; // and the message
      const c = Math.min((W - 24) / COLS, (H - top - bottom) / ROWS);
      const x0 = (W - c * COLS) / 2;
      const y0 = top + (H - top - bottom - c * ROWS) / 2;
      const at = ([x, y]) => [x0 + (x + 0.5) * c, y0 + (y + 0.5) * c];
      g.strokeStyle = 'rgba(60,207,224,.35)';
      g.lineWidth = 2;
      g.strokeRect(x0, y0, c * COLS, c * ROWS);
      g.fillStyle = 'rgba(60,207,224,.07)';
      for (let y = 0; y < ROWS; y++) for (let x = y % 2; x < COLS; x += 2) g.fillRect(x0 + x * c, y0 + y * c, c, c);
      if (apple) {
        const [ax, ay] = at(apple);
        const r = c * (0.52 + 0.04 * Math.sin(t / 160));
        g.fillStyle = '#ff5b5b';
        g.beginPath();
        g.arc(ax, ay, r, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#4fe3a1';
        g.beginPath();
        g.ellipse(ax + r * 0.35, ay - r * 1.05, r * 0.4, r * 0.2, -0.6, 0, Math.PI * 2);
        g.fill();
      }
      for (let i = snake.length - 1; i >= 0; i--) {
        const [x, y] = at(snake[i]);
        const k = 1 - i / (snake.length + 4);
        g.fillStyle = i ? `hsl(${186 + 22 * (1 - k)} 70% ${34 + 24 * k}%)` : '#5fe9f7';
        g.beginPath();
        g.arc(x, y, c * (i ? 0.4 : 0.47), 0, Math.PI * 2);
        g.fill();
      }
      const [hx, hy] = at(snake[0]);
      const [dx, dy] = STEP[dir];
      for (const side of [-1, 1]) {
        const ex = hx + dx * c * 0.16 + dy * side * c * 0.2;
        const ey = hy + dy * c * 0.16 + dx * side * c * 0.2;
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(ex, ey, c * 0.13, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#0b151d';
        g.beginPath();
        g.arc(ex + dx * c * 0.05, ey + dy * c * 0.05, c * 0.07, 0, Math.PI * 2);
        g.fill();
      }
      frame.at = at;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  ctx.cleanup(() => cancelAnimationFrame(raf));

  // ---------- part 1: learn this player's eyes ----------
  const tFace = performance.now();
  say('Hold the phone at eye level and keep your head still');
  while (!faceOk()) {
    if (performance.now() - tFace > 12000) throw new Error('Your face wasn’t found. Face the camera in good light and try again.');
    await ctx.wait(100);
  }
  ctx.hud('<span>Set up</span>');
  const gather = async (ms, skip) => {
    await ctx.wait(skip);
    collect = [];
    await ctx.wait(ms);
    const out = collect;
    collect = null;
    return out;
  };
  dot.hidden = false;
  say('Look at the dot');
  let mid = await gather(1300, 900);
  if (mid.length < 6) mid = await gather(2000, 200);
  if (mid.length < 6) throw new Error('Your eyes couldn’t be seen clearly. Take off dark glasses, find better light, and try again.');
  stick.setMiddle(mid);
  ctx.sfx.hit(4);
  const order = ['left', 'right', 'up', 'down'];
  for (let i = 0; i < order.length; i++) {
    const d = order[i];
    let ok = false;
    for (let go = 0; go < 2 && !ok; go++) {
      arrows[d].classList.add('on');
      say(go ? `Once more: look further ${d.toUpperCase()}, well past the phone` : `Look ${d.toUpperCase()}, past the edge of the phone, until the chime`);
      ctx.sfx.tick();
      look(d);
      const seen = await gather(1100, 900);
      ok = seen.length >= 5 && stick.setReach(d, seen);
      look(null);
      arrows[d].classList.remove('on');
      if (ok) ctx.sfx.hit(5 + i * 2);
      else ctx.sfx.miss();
      ctx.buzz(20);
      say('Back to the dot');
      await ctx.wait(750);
    }
    ctx.progress((0.2 * (i + 1)) / 4);
  }
  dot.hidden = true;
  const seenWays = stick.settle();
  if (seenWays < 2) throw new Error('Your eye movements couldn’t be read clearly. Hold the phone at eye level, a little closer, in good light, and look well past its edges.');

  // ---------- part 2: the snake ----------
  snake = [[3, 5], [2, 5], [1, 5]];
  let want = null;
  let turns = 0;
  let apples = 0;
  let bites = 0;
  let combo = 0;
  const free = () => {
    const open = [];
    for (let x = 0; x < COLS; x++) for (let y = 1; y < ROWS - 1; y++) if (!snake.some(([a, b]) => Math.abs(a - x) + Math.abs(b - y) < 2)) open.push([x, y]);
    return open[Math.floor(Math.random() * open.length)];
  };
  apple = free();
  onTurn = (d) => {
    if (d === dir) return;
    want = d;
    ctx.sfx.tick();
    ctx.buzz(10);
  };
  const page = (cell) => {
    const b = cv.getBoundingClientRect();
    const [x, y] = frame.at ? frame.at(cell) : [b.width / 2, b.height / 2];
    return [b.left + x, b.top + y];
  };
  say('Glance past an edge to turn, then look back');
  ctx.sfx.go();
  let played = 0;
  let since = 0;
  let tPrev = performance.now();
  while (played < PLAY_MS) {
    await ctx.wait(20);
    const now = performance.now();
    const dt = now - tPrev;
    tPrev = now;
    if (!faceOk()) {
      say('Face the camera to keep playing');
      continue;
    }
    say('Glance past an edge to turn, then look back');
    played += dt;
    since += dt;
    ctx.progress(0.2 + (0.8 * played) / PLAY_MS);
    ctx.hud(`<span><i class="bi bi-apple" aria-hidden="true"></i> ${apples}</span>`);
    if (!want && since < Math.max(420, 620 - apples * 12)) continue; // a glance turns at once
    since = 0;
    if (want) {
      if (want === BACK[dir]) snake.reverse(); // looking back sends it back the way it came
      dir = want;
      want = null;
      turns++;
    }
    const [dx, dy] = STEP[dir];
    const head = [(snake[0][0] + dx + COLS) % COLS, (snake[0][1] + dy + ROWS) % ROWS]; // walls lead to the other side
    const hit = snake.findIndex(([x, y], i) => i < snake.length - 1 && x === head[0] && y === head[1]);
    if (hit > 0) {
      snake.length = Math.max(2, hit); // it loses the tail past the bite, and the game goes on
      bites++;
      combo = 0;
      ctx.sfx.miss();
      ctx.buzz([30, 40, 30]);
    }
    snake.unshift(head);
    // The apple is big, and touching its side is enough: steering by eye is never exact to the square.
    if (apple && Math.abs(head[0] - apple[0]) + Math.abs(head[1] - apple[1]) < 2) {
      apples++;
      combo++;
      const [px, py] = page(apple);
      ctx.sfx.eat();
      ctx.sfx.hit(combo + 2);
      ctx.fx.burst(px, py, '#ff5b5b', 20);
      ctx.fx.float(px, py - 18, '+1', '#ffffff', 24);
      ctx.buzz(20);
      apple = free();
    } else snake.pop();
    if (sim) botSteer();
  }
  onTurn = null;
  ctx.sfx.win();
  say(`${apples} ${apples === 1 ? 'apple' : 'apples'} eaten`);
  await ctx.wait(900);
  return { apples, turns, bites, ways: seenWays, faceSeenPct: frames ? Math.round((100 * faces) / frames) : 0 };

  // The demo player: glances towards the apple, one axis at a time, then back.
  function botSteer() {
    const [hx, hy] = snake[0];
    const ax = apple[0] - hx;
    const ay = apple[1] - hy;
    const d = Math.abs(ax) > 1 || !ay ? (ax > 0 ? 'right' : 'left') : ay > 0 ? 'down' : 'up';
    if (d !== dir && !v.gazeTarget) {
      look(d);
      setTimeout(() => look(null), 260);
    }
  }
}
