// AI Lab: the live 3D twin and the camera pulse check. Both read the real camera through the models on this phone.
// Nothing here is ever simulated: with no camera there is no picture and no number.
import { $, esc, fmtDate, sizeCanvas, spark } from './ui.js';
import { store } from './store.js';
import { keepAwake } from './sensors.js';
import { Sfx } from './arcade/kit.js';
import { PulseReader, NEED_S, patches } from './lab/pulse.js';
import { SteadyBody, Tall, angles, balance, complete, facing, joints3, lerp, loads, massCentre, upright } from './lab/body3d.js';
import { Hologram } from './lab/hologram.js';

const REPLAY_S = 7;
const FEET = ['heelL', 'heelR', 'toeL', 'toeR', 'anL', 'anR'];
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const pct = (x) => `${Math.round(Math.min(1.5, x) * 100)}%`;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mixHex = (a, b, k) => `rgb(${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k)).join(',')})`;
const tone = (x) => (x < 0.5 ? mixHex('#3ccfe0', '#ffb02e', clamp01((x - 0.22) / 0.28)) : mixHex('#ffb02e', '#ff4b45', clamp01((x - 0.5) / 0.35)));

/** Every joint moved by the same function. */
function mapJoints(j, fn) {
  const out = { v: j.v };
  for (const k of Object.keys(j)) if (k !== 'v') out[k] = fn(j[k], k);
  return out;
}

export function createLab({ S, ACTIONS, ensureVision, ensurePose, releaseVision, cameraError }) {
  const sfx = new Sfx();
  let run = null;
  let log = null;
  const V = (sel) => $(`#labView ${sel}`);

  // ---------- the page ----------
  async function render() {
    log = await store.get('pulse', []);
    const last = log[log.length - 1];
    $('#labRoot').innerHTML = `
      <div class="lab-hero"><div class="eyebrow">AI Lab</div><h1 class="h3 mb-1">See what the AI sees</h1>
        <p class="mb-0">Your real camera and the models on this phone. Nothing on these screens is simulated, and no picture is saved or sent.</p></div>
      <button type="button" class="card card-link lab-card twin" data-action="labTwin">
        <span class="lab-ico"><i class="bi bi-person-arms-up" aria-hidden="true"></i></span>
        <span class="lab-txt"><b>3D Twin</b><span>A live hologram of your body that moves when you move. It lights up where your neck, back and knees are working hard.</span><em>Stand 2 metres back · whole body in view</em></span>
      </button>
      <button type="button" class="card card-link lab-card pulse" data-action="labPulse">
        <span class="lab-ico"><i class="bi bi-heart-pulse" aria-hidden="true"></i></span>
        <span class="lab-txt"><b>Pulse by camera</b><span>Reads your pulse from tiny colour changes in the skin of your face. No watch, no touch.</span><em>${last ? `Last: ${last.bpm} a minute, ${esc(fmtDate(last.at))}` : '40 seconds · sit still in good light'}</em></span>
      </button>
      ${log.length > 1 ? `<h2 class="section-title">Your pulse readings</h2><div class="card"><div class="card-body">${spark(log.slice(-20).map((x) => x.bpm), { color: '#ff6b7a', label: 'Pulse by reading' })}</div></div>` : ''}
      <details class="lab-how"><summary>How it works, and what it can’t do</summary>
        <p><b>3D Twin.</b> MediaPipe’s Pose Landmarker finds 33 points of your body in 3D, about 20 times a second. The app steadies them and works out the turning force on three places from how far the weight above them hangs out: your neck, lower back and knees. 100% is a reference pose: head held level, upper body bent level, or a squat with level thighs. It is an estimate from one camera. It doesn’t know about speed, things you carry, or your strength.</p>
        <p><b>Pulse.</b> MediaPipe’s Face Landmarker finds your forehead and cheeks in every frame. Each heartbeat changes their colour by less than 1%, and a published method called POS pulls that rhythm out. If no clear rhythm stands out, you get no number. It can be off by several beats, so compare it with a watch. It is not a medical device.</p>
      </details>`;
  }

  // ---------- the full-screen view ----------
  function open(title, icon) {
    sfx.on = S.settings.sfx !== false;
    sfx.unlock();
    $('#labView').hidden = false;
    document.body.classList.add('overlay-open');
    V('.arc-organ').innerHTML = `<i class="bi ${icon}" aria-hidden="true"></i> AI Lab`;
    V('.lab-title').textContent = title;
    V('.lab-stage').innerHTML = '<div class="fit-panel text-center"><div class="spinner-border text-info mx-auto mt-5" aria-hidden="true"></div><p class="mt-3" role="status" id="labStatus">Starting…</p></div>';
    const me = { off: [], g: null };
    run = me;
    const motion = (e) => {
      const a = e.accelerationIncludingGravity;
      if (a?.x == null) return;
      me.g = me.g ? { x: me.g.x + 0.1 * (a.x - me.g.x), y: me.g.y + 0.1 * (a.y - me.g.y), z: me.g.z + 0.1 * (a.z - me.g.z) } : { x: a.x, y: a.y, z: a.z };
    };
    window.addEventListener('devicemotion', motion);
    me.off.push(() => window.removeEventListener('devicemotion', motion));
    keepAwake().then((w) => (run === me ? me.off.push(() => w?.release?.()) : w?.release?.()));
    return me;
  }
  function close() {
    if (!run) return;
    const r = run;
    run = null;
    r.off.forEach((f) => f());
    releaseVision();
    $('#labView').hidden = true;
    V('.lab-stage').innerHTML = '';
    document.body.classList.remove('overlay-open');
    render();
  }
  ACTIONS.labQuit = close;
  const status = (m) => $('#labStatus') && ($('#labStatus').textContent = m);
  function failed(err, again) {
    console.warn(err);
    releaseVision();
    V('.lab-stage').innerHTML = `<div class="fit-panel text-center"><i class="bi bi-camera-video-off display-4 text-warning" aria-hidden="true"></i><p class="mt-3">${esc(cameraError(err).replace(/,? or (try|turn on) simulated signals in Settings/, '').replace(/ Try simulated signals in Settings\./, ''))}</p><button type="button" class="btn btn-primary btn-lg w-100" data-action="${again}">Try again</button></div>`;
  }
  /** Runs fn on every screen refresh until the view closes or fn's stop is called. */
  function loop(me, fn) {
    let id = 0;
    let on = true;
    const tick = (t) => {
      if (!on || run !== me) return;
      id = requestAnimationFrame(tick);
      fn(t);
    };
    id = requestAnimationFrame(tick);
    const stop = () => {
      on = false;
      cancelAnimationFrame(id);
    };
    me.off.push(stop);
    return stop;
  }

  // ---------- the 3D twin ----------
  ACTIONS.labTwin = async () => {
    if (run) close();
    const me = open('3D Twin', 'bi-person-arms-up');
    try {
      const v = await ensurePose(status, { real: true });
      if (run !== me) return releaseVision();
      v.targetFps = 30;
      me.off.push(() => (v.targetFps = 20));
      twin(me, v);
    } catch (err) {
      if (run === me) failed(err, 'labTwin');
    }
  };

  function twin(me, v) {
    const gauge = (id, name) => `<div class="lab-g" id="g-${id}"><span>${name}</span><b>–</b><i><u></u></i></div>`;
    V('.lab-stage').innerHTML = `<div class="lab-twin">
      <div class="lab-top"><canvas class="lab-cam"></canvas><div class="lab-gauges">${gauge('neck', 'Neck load')}${gauge('back', 'Lower back load')}${gauge('knees', 'Knee load')}
        <div class="lab-g" id="g-bal"><span>Weight on feet</span><b class="two"><em>L –</em><em>R –</em></b><i class="bal"><u></u></i></div></div></div>
      <div class="lab-holo"><canvas class="gl"></canvas><canvas class="ink"></canvas><span class="lab-live"><i></i><b>Live 3D twin</b></span><div class="fit-say" aria-live="polite"></div></div>
      <div class="lab-foot"><button type="button" class="btn btn-primary btn-lg" id="labReplay" disabled><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i> Replay in 3D</button><button type="button" class="btn btn-outline-info btn-lg" id="labBig" aria-label="Make the twin larger"><i class="bi bi-arrows-fullscreen" aria-hidden="true"></i></button></div></div>`;
    const cam = V('.lab-cam');
    const glc = V('.gl');
    const ink = V('.ink');
    const holo = new Hologram(glc);
    me.off.push(() => holo.dispose());
    const steady = new SteadyBody();
    const tall = new Tall();
    let target = null; // the latest steadied body
    let shown = null; // what is on screen, gliding after it
    let floor = null;
    let weight = null; // share of the weight on the right foot
    let seenAt = -1e9;
    let fade = 0;
    let turned = 0; // the player's own turn of the view
    let drag = null;
    let tape = []; // the last seconds, for the replay
    let replay = null;
    let last = performance.now();
    let gaugeAt = 0;
    const smoothLoad = { neck: 0, back: 0, knees: 0 };
    const look = { color: '#3ccfe0' };

    me.off.push(v.on((s) => {
      if (!s.world || !s.lm) return;
      const raw = joints3(s.world, upright(me.g));
      if (Math.min(raw.v.shL, raw.v.shR) < 0.5) return;
      const seen = steady.feed(raw, s.t);
      const was = tall.learned;
      tall.learn(seen, s.t);
      if (tall.learned && !was) sfx.count();
      const j = tall.fix(seen);
      const now = facing(seen) > 0.75 && Math.min(raw.v.anL, raw.v.anR) > 0.4 ? balance(s.lm, s.vw, s.vh, me.g) : null;
      weight = now == null || weight == null ? now : weight + 0.2 * (now - weight);
      j.v.weight = weight;
      const low = Math.min(...FEET.map((n) => j[n][1]));
      floor = floor == null ? low : floor + (low < floor ? 0.35 : 0.06) * (low - floor);
      target = mapJoints(j, (p) => [p[0], p[1] - floor, p[2]]);
      seenAt = performance.now();
      tape.push({ t: s.t, j: target });
      while (tape[0].t < s.t - REPLAY_S * 1000) tape.shift();
    }));

    const say = (text) => {
      const el = V('.lab-holo .fit-say');
      if (el.textContent !== text) Object.assign(el, { textContent: text }).dataset.tone = 'ask';
    };
    const trail = (list, name, secs = 1.1) => {
      const end = list.length ? list[list.length - 1].t : 0;
      const pts = list.filter((f) => f.t > end - secs * 1000).map((f) => f.j[name]);
      // Fill in between the camera's frames, so a quick hand leaves a ribbon and not dots.
      return pts.flatMap((p, i) => (i ? [0.2, 0.4, 0.6, 0.8, 1].map((k) => lerp(pts[i - 1], p, k)) : [p]));
    };
    const bodyAt = (list, t) => {
      let i = list.findIndex((f) => f.t >= t);
      if (i <= 0) i = i < 0 ? list.length - 1 : 1;
      const [a, b] = [list[i - 1], list[i]];
      const k = clamp01((t - a.t) / (b.t - a.t || 1));
      return complete(mapJoints(b.j, (p, n) => lerp(a.j[n], p, k)));
    };

    loop(me, (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      sizeCanvas(cam);
      v.drawPreview(cam, look);
      for (const c of [glc, ink]) sizeCanvas(c);
      const here = now - seenAt < 700;
      fade += ((replay || here ? 1 : 0.12) - fade) * Math.min(1, dt * 4);
      if (target) shown = shown ? complete(mapJoints(target, (p, n) => lerp(shown[n], p, 1 - Math.exp(-dt * 20)))) : target;

      let j = shown;
      let trails = tape.length ? ['wrL', 'wrR', 'nose'].map((n) => trail(tape, n)) : [];
      if (replay) {
        const u = (now - replay.at) / 1000 / replay.secs;
        if (u >= 1) endReplay();
        else {
          const t = replay.from + u * (replay.to - replay.from);
          j = bodyAt(replay.tape, t);
          trails = ['wrL', 'wrR', 'nose', 'anL', 'anR'].map((n) => trail(replay.tape.filter((f) => f.t <= t), n, 2.4));
          holo.yaw = turned + u * Math.PI * 2;
        }
      }
      if (!replay) holo.yaw += (turned + (drag ? 0 : 0.5 * Math.sin(now / 2600)) - holo.yaw) * Math.min(1, dt * 5);
      const load = j ? loads(j) : null;
      const bal = j?.v.weight ?? null;
      holo.draw({ j, load, centre: j && Math.min(j.v.anL, j.v.anR) > 0.5 ? massCentre(j) : null, level: bal, trails, t: now, fade });
      labels(j, load);

      if (j && now - gaugeAt > 120) {
        gaugeAt = now;
        const legs = Math.max(j.v.knL, j.v.knR) > 0.5 && Math.max(j.v.anL, j.v.anR) > 0.4; // from the side one leg hides the other
        for (const k of ['neck', 'back', 'knees']) {
          smoothLoad[k] += 0.4 * (load[k] - smoothLoad[k]);
          const ok = (here || replay) && tall.done && (k !== 'knees' || legs) && (k !== 'back' || Math.max(j.v.hipL, j.v.hipR) > 0.4);
          const el = $(`#g-${k}`);
          $('b', el).textContent = ok ? pct(smoothLoad[k]) : '–';
          $('b', el).style.color = ok ? tone(smoothLoad[k]) : '';
          Object.assign($('u', el).style, { width: ok ? pct(Math.min(1, smoothLoad[k])) : '0', background: tone(smoothLoad[k]) });
        }
        const el = $('#g-bal');
        const has = bal != null && (here || replay);
        // In steps of 5: one camera can't tell the difference between 51 and 53.
        const right = has ? Math.round((bal * 100) / 5) * 5 : 50;
        $('b', el).innerHTML = has ? `<em>L ${100 - right}%</em><em>R ${right}%</em>` : '<em>L –</em><em>R –</em>';
        $('u', el).style.left = `${has ? right : 50}%`;
        $('#labReplay').disabled = !replay && (tape.length < 30 || tape[tape.length - 1].t - tape[0].t < 2500);
        say(replay ? '' : !here ? 'Step into the picture' : !legs ? 'Step back so I can see your legs' : !tall.done ? 'Stand tall, facing the phone' : '');
      }
    });

    function labels(j, load) {
      const g = ink.getContext('2d');
      const [W, H] = [ink.width, ink.height];
      g.clearRect(0, 0, W, H);
      if (!j || fade < 0.6) return;
      const a = angles(j);
      const k = W / Math.max(1, ink.clientWidth);
      g.font = `600 ${12.5 * k}px Rubik, system-ui, sans-serif`;
      g.textBaseline = 'middle';
      const mark = (p, text, color, right) => {
        const [x, y] = holo.project(p);
        const tx = right ? Math.min(W - 78 * k, x + 44 * k) : Math.max(78 * k, x - 44 * k);
        const ty = y - 10 * k;
        g.strokeStyle = color;
        g.globalAlpha = 0.75;
        g.lineWidth = 1.2 * k;
        g.beginPath();
        g.arc(x, y, 5 * k, 0, 7);
        g.moveTo(x + (right ? 5 : -5) * k, y);
        g.lineTo(tx, ty);
        g.stroke();
        g.globalAlpha = 1;
        g.fillStyle = color;
        g.textAlign = right ? 'left' : 'right';
        g.fillText(text, tx + (right ? 5 : -5) * k, ty);
      };
      for (const s of ['L', 'R']) {
        const other = s === 'L' ? 'R' : 'L';
        const right = holo.project(j[`sh${s}`])[0] > holo.project(j[`sh${other}`])[0];
        if (j.v[`kn${s}`] > 0.5 && j.v[`an${s}`] > 0.4) mark(j[`kn${s}`], `Knee ${Math.round(a[`knee${s}`])}°`, tone(load.knees), right);
        if (j.v[`wr${s}`] > 0.5) mark(j[`el${s}`], `Elbow ${Math.round(a[`elbow${s}`])}°`, '#9fe9f3', right);
      }
    }

    function endReplay() {
      replay = null;
      V('.lab-live').classList.remove('re');
      V('.lab-live b').textContent = 'Live 3D twin';
      $('#labReplay').innerHTML = '<i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i> Replay in 3D';
    }
    $('#labReplay').addEventListener('click', () => {
      if (replay) return endReplay();
      const list = tape.slice();
      const [from, to] = [list[0].t, list[list.length - 1].t];
      replay = { tape: list, from, to, secs: ((to - from) / 1000) * 2, at: performance.now() };
      sfx.count();
      V('.lab-live').classList.add('re');
      V('.lab-live b').textContent = 'Replay · half speed';
      $('#labReplay').innerHTML = '<i class="bi bi-stop-fill" aria-hidden="true"></i> Back to live';
    });
    $('#labBig').addEventListener('click', () => V('.lab-twin').classList.toggle('big'));
    const box = V('.lab-holo');
    box.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, turned, pitch: holo.pitch };
      box.setPointerCapture?.(e.pointerId);
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag) return;
      turned = drag.turned + (e.clientX - drag.x) / 110;
      holo.pitch = Math.max(-0.1, Math.min(1.2, drag.pitch + (e.clientY - drag.y) / 220));
    });
    for (const ev of ['pointerup', 'pointercancel']) box.addEventListener(ev, () => (drag = null));
  }

  // ---------- pulse ----------
  ACTIONS.labPulse = async () => {
    if (run) close();
    const me = open('Pulse by camera', 'bi-heart-pulse');
    V('.lab-stage').innerHTML = `<div class="fit-panel lab-intro"><div class="lab-heart"><i class="bi bi-heart-fill" aria-hidden="true"></i></div>
      <h2 class="h4 text-center">Your pulse in about 40 seconds</h2>
      <ol class="guide-steps"><li><span>Sit down, and rest for a few minutes if you want your resting pulse.</span></li>
        <li><span>Face a window or a lamp. Light on your face matters most.</span></li>
        <li><span>Prop the phone up at arm’s length, so your face fills the frame.</span></li>
        <li><span>Keep your head still, breathe normally and don’t talk.</span></li></ol>
      <button type="button" class="btn btn-primary btn-lg w-100" data-action="labPulseGo"><i class="bi bi-camera-video" aria-hidden="true"></i> Start</button>
      <p class="small text-secondary text-center mt-2 mb-0">An estimate, not a medical test. The picture is read in memory and dropped.</p></div>`;
    me.kind = 'pulse';
  };
  ACTIONS.labPulseGo = async () => {
    if (run) close();
    const me = open('Pulse by camera', 'bi-heart-pulse');
    try {
      const v = await ensureVision(status, { real: true });
      if (run !== me) return releaseVision();
      const before = v.targetFps;
      v.targetFps = 60; // every frame the camera gives
      me.off.push(() => (v.targetFps = before));
      measure(me, v);
    } catch (err) {
      if (run === me) failed(err, 'labPulseGo');
    }
  };

  function measure(me, v) {
    V('.lab-stage').innerHTML = `<div class="lab-pulse"><div class="lab-face"><canvas></canvas><div class="fit-say" aria-live="polite"></div></div>
      <div class="lab-read"><div class="lab-bpm"><i class="bi bi-heart-fill" aria-hidden="true"></i><b>–</b><span>beats a minute</span></div>
        <canvas class="lab-wave" role="img" aria-label="Your pulse signal"></canvas>
        <div class="lab-bar"><u></u></div><div class="lab-note">Looking for your face…</div></div></div>`;
    const face = V('.lab-face canvas');
    const wave = V('.lab-wave');
    const reader = new PulseReader();
    const tile = 72;
    const areas = 4;
    const small = Object.assign(document.createElement('canvas'), { width: tile * areas, height: tile });
    const g = small.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'medium'; // averages the pixels it leaves out
    let spots = null;
    let path = [];
    let movingAt = null;
    let need = 'Looking for your face…';
    let light = null;
    let litAt = 0;
    let begun = performance.now();
    let workAt = 0;
    let lookAt = 0;
    let live = null;
    let curve = [];
    let over = false;

    const off = v.on((s) => {
      if (over) return;
      const lm = v.lastLandmarks;
      if (!lm) {
        spots = null;
        need = 'Look at the phone';
        return;
      }
      const [vw, vh] = [v.video.videoWidth, v.video.videoHeight];
      const p = patches(lm, vw, vh);
      // The points tremble a little from frame to frame. The boxes must not, or they pick up light and dark skin in turn.
      spots = spots && Math.abs(spots[0].x - p.boxes[0].x) < 0.1 * p.width
        ? p.boxes.map((b, i) => Object.fromEntries(Object.entries(b).map(([k, v1]) => [k, spots[i][k] + 0.3 * (v1 - spots[i][k])])))
        : p.boxes;
      if (p.width < 0.2 * Math.min(vw, vh)) {
        need = 'Come a little closer';
        reader.clear();
        return;
      }
      // How far the head moved in the last moments, as a share of its width.
      const nose = [lm[1].x * vw, lm[1].y * vh];
      path.push([s.t, ...nose]);
      while (path[0][0] < s.t - 450) path.shift();
      const moved = Math.max(...path.map((q) => Math.hypot(q[1] - nose[0], q[2] - nose[1]))) / p.width;
      const turned = Math.abs((lm[1].x - lm[234].x) / (lm[454].x - lm[234].x || 1e-6) - 0.5) > 0.27;
      if (moved > 0.07 || turned) {
        movingAt ??= s.t;
        need = turned ? 'Face the phone' : 'Hold your head still';
        if (s.t - movingAt > 1000) reader.clear();
        if (s.t - movingAt > 250) return;
      } else movingAt = null;

      spots.forEach((b, i) => g.drawImage(v.video, b.x, b.y, b.w, b.h, i * tile, 0, tile, tile));
      const px = g.getImageData(0, 0, tile * areas, tile).data;
      const sums = Array.from({ length: areas }, () => [0, 0, 0, 0]);
      for (let y = 0; y < tile; y++) {
        for (let x = 0; x < tile * areas; x++) {
          const i = (y * tile * areas + x) * 4;
          if (px[i] > 252 || px[i + 1] > 252 || px[i + 1] < 8) continue; // glare, or black
          const q = sums[(x / tile) | 0];
          q[0] += px[i];
          q[1] += px[i + 1];
          q[2] += px[i + 2];
          q[3]++;
        }
      }
      if (sums.some((q) => q[3] < tile * tile * 0.35)) {
        need = 'The light is too strong on one side';
        reader.clear();
        return;
      }
      const c = sums.map((q) => [q[0] / q[3], q[1] / q[3], q[2] / q[3]]);
      const lum = (c[0][1] + c[1][1] + c[2][1]) / 3;
      light = light == null ? lum : light + 0.1 * (lum - light);
      // In a dim room the screen itself lights the face, with a steady white frame. Switching it on changes the colour,
      // so the recording starts again.
      if (light < 70 && !litAt) {
        litAt = s.t;
        V('.lab-pulse')?.classList.add('lit');
        reader.clear();
        return;
      }
      if (litAt && s.t - litAt < 900) return reader.clear();
      need = light < 28 ? 'It is too dark. Turn on a light' : null;
      if (light < 28) return reader.clear();
      reader.add(s.t, c);
    });
    me.off.push(off);

    // The screen's own brightness must not follow the pulse it shows: it lights the face, and the app would then read
    // its own heartbeat. So nothing beats on screen until the reading is over.
    const stop = loop(me, (now) => {
      sizeCanvas(face);
      drawFace(face, v, spots, reader.seconds > 1 && !need);
      if (now - workAt < 400) return;
      workAt = now;
      const secs = reader.seconds;
      const say = V('.lab-face .fit-say');
      if (say.textContent !== (need || '')) Object.assign(say, { textContent: need || '' }).dataset.tone = 'ask';
      V('.lab-bar u').style.width = `${Math.min(100, (secs / NEED_S) * 100)}%`;
      V('.lab-note').textContent = need ? 'Waiting' : secs < NEED_S ? `Reading your skin · ${Math.ceil(NEED_S - secs)} s` : 'Almost there. Stay still…';
      curve = reader.wave(6);
      drawWave(wave, curve);
      if (now - lookAt < 1000) return;
      lookAt = now;
      const r = secs < NEED_S - 8 ? null : reader.result();
      const e = r ? (r.ratio && reader.run ? r : null) : secs >= 20 ? reader.look() : null;
      if (e && (r || e.ok)) {
        live = live == null || Math.abs(live - e.bpm) > 12 ? e.bpm : live + 0.4 * (e.bpm - live);
        V('.lab-bpm b').textContent = `~${Math.round(live)}`;
      }
      if (r) {
        if (r.ok || now - begun > 80000) finish(r);
      } else if (now - begun > 100000) finish({ ok: false, why: 'still' });
    });

    async function finish(r) {
      over = true;
      off();
      stop();
      const shape = reader.wave(6);
      v.stopCamera();
      if (r.ok) {
        log = [...(log || []), { at: Date.now(), bpm: r.bpm, quality: r.quality }].slice(-200);
        await store.set('pulse', log);
      }
      if (run !== me) return;
      navigator.vibrate?.(r.ok ? [40, 60, 40] : 120);
      V('.lab-stage').innerHTML = r.ok
        ? `<div class="fit-panel text-center lab-done"><div class="lab-heart beat" style="animation-duration:${(60 / r.bpm).toFixed(3)}s"><i class="bi bi-heart-fill" aria-hidden="true"></i></div>
            <div class="lab-big">${r.bpm}</div><div class="h5">beats a minute</div>
            <canvas class="lab-wave" role="img" aria-label="The last six seconds of your pulse signal"></canvas>
            <p class="mb-1"><span class="lab-chip ${r.quality}">${r.quality === 'clear' ? 'Clear signal' : 'Fair signal'}</span></p>
            <p class="text-secondary small">Read from ${Math.round(reader.seconds)} seconds of real video of your skin. It can be off by several beats, so compare it with a watch. Most adults at rest are between 60 and 100. This is not a medical test.</p>
            <button type="button" class="btn btn-primary btn-lg w-100" data-action="labQuit">Done</button><button type="button" class="btn btn-outline-info w-100 mt-2" data-action="labPulseGo">Measure again</button></div>`
        : `<div class="fit-panel text-center"><div class="lab-heart off"><i class="bi bi-heart" aria-hidden="true"></i></div><h2 class="h4">No clear reading</h2>
            <p>${r.why === 'slow' ? 'The camera is giving too few pictures a second, usually because it is dark.' : r.why === 'still' ? 'There were not 30 seconds in a row with your face still and well lit.' : 'No single rhythm stood out, so there is no number to show.'} Try with more light on your face, the phone propped up and your head still.</p>
            <button type="button" class="btn btn-primary btn-lg w-100" data-action="labPulseGo">Try again</button><button type="button" class="btn btn-outline-info w-100 mt-2" data-action="labQuit">Done</button></div>`;
      const w = V('.lab-wave');
      if (w) drawWave(w, shape);
    }
  }

  function drawFace(c, v, spots, reading) {
    const g = c.getContext('2d');
    const [W, H] = [c.width, c.height];
    const [vw, vh] = [v.video.videoWidth, v.video.videoHeight];
    if (!vw) return;
    const k = Math.max(W / vw, H / vh);
    const [ox, oy] = [(W - vw * k) / 2, (H - vh * k) / 2];
    g.save();
    g.translate(W, 0);
    g.scale(-1, 1);
    g.drawImage(v.video, ox, oy, vw * k, vh * k);
    const lm = v.lastLandmarks;
    if (lm) {
      g.fillStyle = 'rgba(140,240,255,.8)';
      const r = Math.max(1, W / 520);
      for (const p of lm) g.fillRect(ox + p.x * vw * k - r / 2, oy + p.y * vh * k - r / 2, r, r);
    }
    if (spots) {
      g.lineWidth = Math.max(2, W / 260);
      g.strokeStyle = reading ? '#4cd08a' : '#ffc35a';
      g.fillStyle = reading ? 'rgba(76,208,138,.16)' : 'rgba(255,195,90,.12)';
      for (const b of spots) {
        g.beginPath();
        g.roundRect(ox + b.x * k, oy + b.y * k, b.w * k, b.h * k, 10);
        g.fill();
        g.stroke();
      }
    }
    g.restore();
  }

  function drawWave(c, x) {
    sizeCanvas(c);
    const g = c.getContext('2d');
    const [W, H] = [c.width, c.height];
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,.07)';
    g.lineWidth = 1;
    for (let i = 1; i < 12; i++) {
      g.beginPath();
      g.moveTo((W * i) / 12, 0);
      g.lineTo((W * i) / 12, H);
      g.stroke();
    }
    if (x.length < 10) return;
    g.strokeStyle = '#ff6b7a';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, H / 45);
    g.shadowColor = '#ff6b7a';
    g.shadowBlur = H / 12;
    g.beginPath();
    x.forEach((y, i) => g[i ? 'lineTo' : 'moveTo']((W * i) / (x.length - 1), H * (0.5 - 0.42 * y)));
    g.stroke();
    g.shadowBlur = 0;
  }

  return { render, close, get open() { return !!run; } };
}
