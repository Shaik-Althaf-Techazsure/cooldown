// Blink Coach (eyes): complete blinks, a habit that keeps the tear film even.
// Part 1 watches the player look at the screen as usual and sorts each blink into full (the lids
// meet) or partial (they close part-way). Part 2 is ten guided blinks: close fully, squeeze gently,
// open. The eyes are shut during a rep, so the cue to open is a chime and a buzz, not the screen.
// Full and partial blinks use the same thresholds as the Guard's SignalEngine.java, relative to an
// open-eye level that follows the player's own face, as BlinkCounter in engine.js does.
import { clamp, rand, median, shake } from './kit.js';

export const OPEN_MAX = 0.5; // eyes that read above this for long are closing, not open
export const HOLD_MS = 300; // a guided blink must stay shut this long to count as complete
const BLINK_MS = 700; // an excursion longer than this is not a blink
const BASE_MS = 20000; // part 1: seconds of face in view
const REPS = 10;
const READY_MS = 1100; // eyes open between reps
const SQUEEZE_MS = 1200; // once the eyes are shut, the chime comes this long after
const CLOSE_WAIT_MS = 3000; // longest wait for the eyes to shut
const REOPEN_MS = 1600; // after the chime, wait this long for the eyes to open, then chime again

// Thresholds on the eye-closure score (0 open … 1 closed) for a given open-eye level.
// hi/lo: the lids meet (with hysteresis). pHi/pLo: a partial blink, part-way up.
export function blinkThresholds(open) {
  const o = clamp(open ?? 0.1, 0, OPEN_MAX);
  const hi = Math.min(0.75, Math.max(0.3, o + 0.25));
  const pHi = Math.max(0.2, o + 0.12);
  return { open: o, hi, lo: hi - 0.15, pHi, pLo: pHi - 0.05 };
}

// Sorts natural blinks into full and partial, and follows the open-eye level:
// down quickly, up slowly, never mid-blink.
export class BlinkSorter {
  constructor(open = 0.1) {
    this.open = clamp(open ?? 0.1, 0, OPEN_MAX);
    this.th = blinkThresholds(this.open);
    this.state = 'open'; // open | rising (maybe a partial blink) | closed
    this.at = 0;
    this.lastT = null;
    this.full = 0;
    this.partial = 0;
    this.long = 0;
  }

  // The face was lost: start the next blink afresh.
  lost() {
    this.state = 'open';
    this.lastT = null;
  }

  push(score, t) {
    if (score == null || !Number.isFinite(score)) return null;
    const dt = this.lastT == null ? 0 : clamp(t - this.lastT, 0, 500);
    this.lastT = t;
    const { hi, lo, pHi, pLo } = this.th;
    let ev = null;
    if (this.state !== 'closed' && score >= hi) {
      this.state = 'closed';
      this.at = t;
    } else if (this.state === 'open') {
      if (score >= pHi) {
        this.state = 'rising';
        this.at = t;
      }
    } else if (this.state === 'rising') {
      if (score < pLo) {
        this.state = 'open';
        if (t - this.at <= BLINK_MS) {
          this.partial++;
          ev = 'partial';
        }
      }
    } else if (score < lo) {
      this.state = 'open';
      if (t - this.at <= BLINK_MS) {
        this.full++;
        ev = 'full';
      } else {
        this.long++;
        ev = 'long';
      }
    }
    this.follow(score, t, dt);
    return ev;
  }

  follow(score, t, dt) {
    if (dt <= 0) return;
    let tau;
    if (score < this.open) tau = 400;
    else if (this.state !== 'closed') tau = 6000;
    else if (t - this.at > BLINK_MS) tau = 1500;
    else return;
    this.open = Math.min(OPEN_MAX, this.open + (score - this.open) * (1 - Math.exp(-dt / tau)));
    this.th = blinkThresholds(this.open);
  }
}

// Closure runs in a trace of { t, blink } samples: the highest score, the longest run with the lids
// shut (from the first sample at or above hi to the first below lo), and when the current run began.
export function closureRuns(trace, th) {
  let peak = 0;
  let best = 0;
  let runAt = null;
  let lastT = null;
  for (const { t, blink: b } of trace) {
    if (b == null || !Number.isFinite(b)) continue;
    lastT = t;
    peak = Math.max(peak, b);
    if (runAt == null && b >= th.hi) runAt = t;
    else if (runAt != null && b < th.lo) {
      best = Math.max(best, t - runAt);
      runAt = null;
    }
  }
  if (runAt != null) best = Math.max(best, lastT - runAt);
  return { peak, best, runAt };
}

// One guided blink: complete if the lids met and stayed shut for HOLD_MS, partial if the score rose
// part-way (or the lids met only for a moment), missed otherwise.
export function classifyRep(trace, open, holdMs = HOLD_MS) {
  const th = blinkThresholds(open);
  const { peak, best } = closureRuns(trace, th);
  const result = best >= holdMs ? 'complete' : peak >= th.pHi ? 'partial' : 'missed';
  return { result, quick: result === 'partial' && peak >= th.hi, peak, closedMs: Math.round(best) };
}

// The player's numbers, as the Body tab saves them.
export function blinkSummary(reps, base) {
  const count = (k) => reps.filter((r) => r.result === k).length;
  const blinks = base.full + base.partial;
  const sec = base.ms / 1000;
  return {
    reps: reps.length,
    complete: count('complete'),
    partial: count('partial'),
    missed: count('missed'),
    holdMs: median(reps.filter((r) => r.result === 'complete').map((r) => r.closedMs)),
    baseBlinks: blinks,
    baseFull: base.full,
    basePartial: base.partial,
    baseComplete: blinks ? base.full / blinks : null,
    ratePerMin: sec >= 5 ? (blinks * 60) / sec : null,
    baseSec: Math.round(sec),
  };
}

// Simulated mode: stand-in eyelids, so the game runs without a camera (and for the demo bot).
// Normal blinks are a mix of full and partial ones; guided blinks mostly close fully.
function simEyes() {
  let shut = []; // [from, to, score]
  let next = performance.now() + rand(1200, 2600);
  let natural = true;
  return {
    score(t) {
      if (natural && t >= next) {
        const full = Math.random() < 0.4;
        shut.push([t, t + (full ? 210 : 170), full ? rand(0.82, 0.92) : rand(0.26, 0.31)]);
        next = t + rand(2300, 4200);
      }
      shut = shut.filter((c) => c[1] > t - 2000);
      const c = shut.find(([a, b]) => t >= a && t < b);
      return c ? c[2] : 0.08 + Math.random() * 0.05;
    },
    guided() {
      natural = false;
    },
    close(now) {
      const r = Math.random();
      const at = now + rand(300, 650);
      if (r < 0.8) shut.push([at, Infinity, rand(0.86, 0.95)]);
      else if (r < 0.9) shut.push([at, at + 170, rand(0.27, 0.31)]); // part-way
      else if (r < 0.95) shut.push([at, at + 180, 0.9]); // too quick
    },
    open(now) {
      for (const c of shut) if (c[1] === Infinity) c[1] = now + rand(250, 450);
    },
  };
}

export default async function blinkCoach(ctx) {
  const { stage } = ctx;
  stage.innerHTML = `<div class="blinkc">
      <canvas class="pilot-cam" aria-label="Camera preview"></canvas>
      <div class="arc-phase">Part 1 of 2 · Your normal blinks</div>
      <div class="bc-drift" aria-hidden="true"><span></span></div>
      <svg viewBox="0 0 200 120" class="bc-eye" hidden aria-hidden="true">
        <g class="bc-ball">
          <path d="M8 60 Q100 -14 192 60 Q100 134 8 60 Z" class="bc-white"/>
          <circle cx="100" cy="60" r="27" class="bc-iris"/>
          <circle cx="100" cy="60" r="11" class="bc-pupil"/>
          <circle cx="110" cy="50" r="5" class="bc-glint"/>
        </g>
        <path d="M8 60 Q100 100 192 60" class="bc-lid"/>
      </svg>
      <div class="bc-reps" hidden aria-hidden="true">${Array.from({ length: REPS }, () => '<span></span>').join('')}</div>
      <div class="bc-meter" hidden aria-hidden="true"><div class="bc-level"></div><i class="bc-mark p"></i><i class="bc-mark f"></i></div>
      <div class="bc-legend" hidden aria-hidden="true">Eye closure · <span class="tone-amber">part-way</span> · fully shut</div>
      <div class="pilot-msg" aria-live="polite">Starting the camera…</div>
    </div>`;
  const cam = stage.querySelector('.pilot-cam');
  const phase = stage.querySelector('.arc-phase');
  const drift = stage.querySelector('.bc-drift');
  const eye = stage.querySelector('.bc-eye');
  const dotsEl = stage.querySelector('.bc-reps');
  const dots = [...dotsEl.children];
  const meter = stage.querySelector('.bc-meter');
  const level = stage.querySelector('.bc-level');
  const markP = stage.querySelector('.bc-mark.p');
  const markF = stage.querySelector('.bc-mark.f');
  const legend = stage.querySelector('.bc-legend');
  const msg = stage.querySelector('.pilot-msg');
  const say = (t) => (msg.textContent = t);
  const closeNote = () => ctx.sfx.tone(523, { dur: 0.4, type: 'sine', gain: 0.11, slide: 330 });
  const openChime = () => {
    ctx.sfx.tone(880, { dur: 0.16, type: 'sine', gain: 0.11 });
    ctx.sfx.tone(1320, { dur: 0.3, type: 'sine', gain: 0.11, at: 0.13 });
  };

  const v = await ctx.vision();
  const sim = v.simulated ? simEyes() : null;
  if (sim) v.eyeScript = (t) => sim.score(t);
  ctx.cleanup(() => {
    if (sim) v.eyeScript = null;
  });

  // ---------- camera samples ----------
  const sorter = new BlinkSorter(ctx.blinkOpen);
  let mode = 'wait'; // wait | base | track | rep
  let last = null;
  let lastAt = 0;
  let frames = 0;
  let faceFrames = 0;
  let baseMs = 0;
  let baseT = null;
  const base = { full: 0, partial: 0 };
  let trace = [];
  let marks = null;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const off = v.on((s) => {
    frames++;
    const ok = s.face && s.blink != null && Number.isFinite(s.blink);
    if (ok) {
      faceFrames++;
      last = s;
      lastAt = performance.now();
      if (mode === 'base') {
        if (baseT != null) baseMs += clamp(s.t - baseT, 0, 500);
        baseT = s.t;
        const ev = sorter.push(s.blink, s.t);
        if (ev === 'full' || ev === 'partial') base[ev]++;
      } else if (mode === 'track') sorter.push(s.blink, s.t);
      else if (mode === 'rep') trace.push({ t: s.t, blink: s.blink });
      level.style.transform = `scaleX(${clamp(s.blink, 0, 1)})`;
    } else if (!s.error) {
      sorter.lost();
      baseT = null;
    }
    const th = marks || sorter.th;
    markP.style.left = `${th.pHi * 100}%`;
    markF.style.left = `${th.hi * 100}%`;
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
  const waitFace = async (ms, text) => {
    const t0 = performance.now();
    while (!faceOk()) {
      say(text);
      if (performance.now() - t0 > ms) return false;
      await ctx.wait(100);
    }
    return true;
  };

  // ---------- part 1: normal blinks ----------
  if (!(await waitFace(12000, 'Face the camera and look at the screen'))) {
    throw new Error('Your face wasn’t found. Face the camera in good light and try again.');
  }
  ctx.hud('<span><i class="bi bi-eye" aria-hidden="true"></i> Just look</span>');
  mode = 'base';
  const tB = performance.now();
  while (baseMs < BASE_MS && performance.now() - tB < BASE_MS + 15000) {
    await ctx.wait(100);
    ctx.progress((0.35 * baseMs) / BASE_MS);
    say(faceOk() ? 'Look at the screen as you normally would' : 'Face the camera so it can see your eyes');
  }
  mode = 'track';

  // ---------- part 2: guided blinks ----------
  sim?.guided();
  phase.textContent = `Part 2 of 2 · ${REPS} guided blinks`;
  drift.hidden = true;
  eye.removeAttribute('hidden'); // an <svg> has no hidden property
  dotsEl.hidden = false;
  meter.hidden = false;
  legend.hidden = false;
  ctx.hud(`<span>0 of ${REPS}</span>`);
  ctx.progress(0.35);
  say('Now some guided blinks. This low note means: close your eyes fully and squeeze gently…');
  eye.classList.add('shut');
  closeNote();
  ctx.buzz(40);
  await ctx.wait(2600);
  eye.classList.remove('shut');
  say(ctx.sfx.on ? '…and this chime means: open them.' : '…and this chime means: open them. Sound is off, so open after a slow count of two.');
  openChime();
  ctx.buzz([50, 60, 50]);
  await ctx.wait(ctx.sfx.on ? 2200 : 3200);

  const reps = [];
  let combo = 0;
  for (let i = 0; i < REPS; i++) {
    if (!(await waitFace(10000, 'Face the camera to keep going'))) break;
    dots.forEach((d, k) => d.classList.toggle('on', k === i));
    ctx.hud(`<span>${i + 1} of ${REPS}</span>${combo > 1 ? `<span class="arc-combo">×${combo}</span>` : ''}`);
    say('Eyes open…');
    mode = 'track';
    marks = null;
    await ctx.wait(READY_MS);

    // Close: the open-eye level is fixed for the rep, so a long squeeze can't move the thresholds.
    const open = sorter.open;
    const th = blinkThresholds(open);
    marks = th;
    trace = [];
    mode = 'rep';
    const tc = performance.now();
    eye.classList.add('shut');
    say('Close your eyes fully… squeeze gently');
    closeNote();
    ctx.buzz(40);
    sim?.close(tc);
    let chime = false;
    for (;;) {
      await ctx.wait(30);
      const now = performance.now();
      const st = closureRuns(trace, th);
      if (st.runAt != null && now - st.runAt >= SQUEEZE_MS) {
        chime = true;
        break;
      }
      if (st.runAt == null && st.best >= HOLD_MS) break; // shut long enough, and already open again
      if (st.runAt == null && now - tc >= CLOSE_WAIT_MS) {
        const lastB = trace[trace.length - 1]?.blink ?? 0;
        chime = !faceOk() || lastB >= th.pLo; // the eyes may be shut: tell them to open
        break;
      }
      if (st.runAt == null && st.best > 0) say('Keep them shut a moment…');
      else if (st.runAt == null && st.peak >= th.pHi && (trace[trace.length - 1]?.blink ?? 0) < th.pLo) say('Close all the way…');
    }

    // Open: a chime and a buzz, since the eyes are shut. Again if they stay shut.
    eye.classList.remove('shut');
    if (chime) {
      say('Open');
      for (let k = 0; k < 2; k++) {
        openChime();
        ctx.buzz([50, 60, 50]);
        sim?.open(performance.now());
        const t1 = performance.now();
        let opened = false;
        while (performance.now() - t1 < REOPEN_MS) {
          await ctx.wait(40);
          const b = trace[trace.length - 1];
          if (b && b.t > t1 - 100 && b.blink < th.lo) {
            opened = true;
            break;
          }
        }
        if (opened) break;
      }
    }
    mode = 'track';
    const rep = classifyRep(trace, open);
    reps.push(rep);
    ctx.progress(0.35 + (0.65 * (i + 1)) / REPS);
    const dot = dots[i];
    dot.classList.remove('on');
    const r = eye.getBoundingClientRect();
    const fy = r.top + r.height * 0.2;
    if (rep.result === 'complete') {
      combo++;
      dot.classList.add('ok');
      ctx.sfx.hit(combo + 2);
      ctx.fx.burstAt(eye, ctx.color, 22);
      ctx.fx.ring(r.left + r.width / 2, r.top + r.height / 2, ctx.color, 90);
      ctx.fx.float(r.left + r.width / 2, fy, combo > 2 ? `Complete ×${combo}` : 'Complete!', '#ffffff');
      ctx.buzz(15);
      say('Complete blink');
    } else if (rep.result === 'partial') {
      combo = 0;
      dot.classList.add('part');
      ctx.sfx.tone(440, { dur: 0.16, type: 'triangle', gain: 0.07 });
      ctx.fx.float(r.left + r.width / 2, fy, rep.quick ? 'Too quick' : 'Part-way', '#ffc35a');
      say(rep.quick ? 'Your lids met, but only for a moment. Hold them shut until the chime.' : 'Part-way. Next time, let your lids meet fully.');
    } else {
      combo = 0;
      dot.classList.add('miss');
      ctx.sfx.miss();
      shake(eye);
      say('Missed that one. Close when you hear the low note.');
    }
    await ctx.wait(rep.result === 'complete' ? 500 : 900);
  }
  if (!reps.length) throw new Error('Your face wasn’t found. Face the camera in good light and try again.');

  const m = blinkSummary(reps, { ...base, ms: baseMs });
  ctx.sfx.win();
  say(`${m.complete} of ${m.reps} guided blinks were complete`);
  await ctx.wait(800);
  return { ...m, faceSeenPct: frames ? Math.round((100 * faceFrames) / frames) : 0 };
}
