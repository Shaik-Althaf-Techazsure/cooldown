// The Body tab: the organ games, the Body Check that plays them all in a row, and the Body Report.
import { ALLOW_HINT } from './config.js';
import { $, $$, esc, fmtDate, uid, countUp, confetti, confirmDialog, spark } from './ui.js';
import { haptics, keepAwake } from './sensors.js';
import {
  ORGANS, GAMES, CHECK_GAMES, NEEDS, organ as organOf, game as gameOf, scoreGame, stars, scoreLabel, metricRows, organNote, gameNote,
  dailyGame, bestScores, buildCheck,
} from './body.js';
import { Sfx, Fx, wait } from './arcade/kit.js';
import edge from './arcade/edge.js';
import blink from './arcade/blink.js';
import sweep from './arcade/sweep.js';
import storm from './arcade/storm.js';
import memory from './arcade/memory.js';
import clash from './arcade/clash.js';
import pilot from './arcade/pilot.js';
import balloon from './arcade/balloon.js';
import shoot from './arcade/shoot.js';
import snake from './arcade/snake.js';
import blow from './arcade/blow.js';

const RUN = { edge, blink, sweep, storm, memory, clash, pilot, balloon, shoot, snake, blow };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const starRow = (n) => `<span class="stars" aria-label="${n} of 3 stars">${[0, 1, 2].map((i) => `<i class="bi ${i < n ? 'bi-star-fill' : 'bi-star'}" aria-hidden="true"></i>`).join('')}</span>`;
const scoreColor = (s) => (s == null ? '#5d7482' : s >= 70 ? '#4fe3a1' : s >= 45 ? '#ffc35a' : '#ff7a50');

// A ring that fills to the score. The fill animates in once it is on the page (see fillRings).
function scoreRing(score, color, cls = '') {
  return `<svg viewBox="0 0 120 120" class="score-ring ${cls}" aria-hidden="true">
    <circle cx="60" cy="60" r="52" class="track"/>
    <circle cx="60" cy="60" r="52" class="bar" stroke="${color}" pathLength="100" stroke-dasharray="0 100" data-v="${score ?? 0}" transform="rotate(-90 60 60)"/>
  </svg>`;
}
function fillRings(root) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$('.score-ring .bar', root).forEach((c) => c.setAttribute('stroke-dasharray', `${c.dataset.v} 100`));
    $$('.organ-bar > div', root).forEach((d) => (d.style.width = `${d.dataset.v}%`));
  }));
}

// A six-sided radar of the organ scores, with the last check as a dashed outline.
export function radarSvg(scores, { size = 300, ghost = null, labels = true, id = 'r' } = {}) {
  const n = ORGANS.length;
  const c = size / 2;
  const R = size * (labels ? 0.31 : 0.44);
  const pt = (i, v) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return [c + Math.cos(a) * R * v, c + Math.sin(a) * R * v];
  };
  const poly = (vals) => vals.map((v, i) => pt(i, v).map((x) => x.toFixed(1)).join(',')).join(' ');
  const val = (s, o) => Math.max(0.05, (s?.[o.id] ?? 0) / 100);
  const grid = [0.25, 0.5, 0.75, 1].map((k) => `<polygon points="${poly(ORGANS.map(() => k))}" class="rd-grid"/>`).join('');
  const axes = ORGANS.map((_, i) => {
    const [x, y] = pt(i, 1);
    return `<line x1="${c}" y1="${c}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="rd-axis"/>`;
  }).join('');
  const has = scores && ORGANS.some((o) => scores[o.id] != null);
  const vals = ORGANS.map((o) => val(scores, o));
  const dots = ORGANS.map((o, i) => {
    const [x, y] = pt(i, vals[i]);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(size / 60).toFixed(1)}" fill="${scores?.[o.id] == null ? '#2a4558' : o.color}" class="rd-dot"/>`;
  }).join('');
  const lbls = labels
    ? ORGANS.map((o, i) => {
      const [x, y] = pt(i, 1.27);
      const v = scores?.[o.id];
      return `<text x="${x.toFixed(1)}" y="${(y - size * 0.018).toFixed(1)}" class="rd-lbl" text-anchor="middle">${o.name}<tspan x="${x.toFixed(1)}" dy="1.2em" class="rd-val" fill="${v == null ? '#7d93a0' : o.color}">${v ?? '–'}</tspan></text>`;
    }).join('')
    : '';
  const label = ORGANS.map((o) => `${o.name} ${scores?.[o.id] ?? 'not checked'}`).join(', ');
  return `<svg viewBox="0 0 ${size} ${size}" class="radar" role="img" aria-label="${esc(label)}">
    <defs><radialGradient id="rdG-${id}" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#ff6fae" stop-opacity=".55"/><stop offset="1" stop-color="#3ccfe0" stop-opacity=".4"/></radialGradient></defs>
    ${grid}${axes}
    ${ghost ? `<polygon points="${poly(ORGANS.map((o) => val(ghost, o)))}" class="rd-ghost"/>` : ''}
    ${has ? `<polygon points="${poly(vals)}" class="rd-poly" fill="url(#rdG-${id})"/>` : ''}
    ${has ? dots : ''}${lbls}</svg>`;
}

export function createArcade(app) {
  const { S, ACTIONS } = app;
  const sfx = new Sfx();
  let fx = null;
  let run = null;

  const view = () => $('#arcadeView');
  const setTimer = (f) => ($('#arcTimer').style.width = `${Math.max(0, Math.min(1, f)) * 100}%`);
  const sorted = () => [...S.body.checks].sort((a, b) => a.at - b.at);

  $('#arcPanel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-arc]');
    if (b && run?.waiter) run.waiter(b.dataset.arc);
  });

  // ---------- the game view ----------
  function openView() {
    fx ||= new Fx($('#arcFx'));
    sfx.on = S.settings.sfx !== false;
    soundIcon();
    view().hidden = false;
    document.body.classList.add('overlay-open');
  }
  function closeView() {
    view().hidden = true;
    $('#arcPanel').hidden = true;
    $('#arcCount').hidden = true;
    $('#arcStage').innerHTML = '';
    document.body.classList.remove('overlay-open');
    fx?.clear();
  }
  function soundIcon() {
    const b = $('#arcSoundBtn');
    b.innerHTML = `<i class="bi ${sfx.on ? 'bi-volume-up-fill' : 'bi-volume-mute-fill'}" aria-hidden="true"></i>`;
    b.setAttribute('aria-label', sfx.on ? 'Sound effects on' : 'Sound effects off');
  }
  function setHeader(g, i, n) {
    const o = organOf(g.organ);
    view().style.setProperty('--oc', o.color);
    $('#arcName').textContent = g.name;
    $('#arcOrgan').innerHTML = `<i class="bi ${o.icon}" aria-hidden="true"></i> ${esc(o.name)}`;
    $('#arcHud').innerHTML = '';
    setTimer(0);
    $('#arcSteps').hidden = n < 2;
    $('#arcSteps').innerHTML = n < 2 ? '' : CHECK_GAMES.map((x, k) => `<span class="${k < i ? 'done' : k === i ? 'on' : ''}" style="--c:${organOf(x.organ).color}" title="${esc(x.name)}"></span>`).join('');
  }

  // Shows a panel and waits for one of its [data-arc] buttons (or the quit button).
  function choose(html, after) {
    const p = $('#arcPanel');
    p.innerHTML = html;
    p.hidden = false;
    p.scrollTop = 0;
    p.classList.remove('in');
    void p.offsetWidth;
    p.classList.add('in');
    after?.(p);
    return new Promise((resolve) => {
      run.waiter = (v) => {
        run.waiter = null;
        p.hidden = true;
        resolve(v);
      };
    });
  }

  async function countdown() {
    const el = $('#arcCount');
    el.hidden = false;
    for (const n of ['3', '2', '1', 'GO']) {
      if (run.quit) break;
      el.textContent = n;
      el.classList.remove('go');
      void el.offsetWidth;
      el.classList.add('go');
      if (n === 'GO') sfx.go();
      else sfx.count();
      haptics.buzz(n === 'GO' ? 40 : 15);
      await sleep(n === 'GO' ? 450 : 620);
    }
    el.hidden = true;
  }

  function micError(e) {
    const n = e?.name || '';
    if (n === 'NotAllowedError' || n === 'SecurityError') return `The microphone was blocked. ${ALLOW_HINT}, or turn on simulated signals in Settings.`;
    if (n === 'NotFoundError') return 'No microphone was found on this device.';
    if (n === 'NotReadableError') return 'Another app is using the microphone. Close it and try again.';
    return null;
  }

  async function play(g) {
    const o = organOf(g.organ);
    const stage = $('#arcStage');
    stage.innerHTML = '';
    const ctl = new AbortController();
    run.ctl = ctl;
    const cleanups = [];
    const ctx = {
      stage,
      signal: ctl.signal,
      wait: (ms) => wait(ms, ctl.signal),
      sfx,
      fx,
      color: o.color,
      buzz: (p) => haptics.buzz(p),
      hud: (h) => ($('#arcHud').innerHTML = h),
      progress: setTimer,
      sim: !!S.settings.simulate,
      auto: !!S.arcadeAuto,
      hudOpts: app.hudOpts(),
      blinkOpen: S.profile?.blinkOpen ?? 0.1, // the calibrated open-eye blink score
      cleanup: (fn) => cleanups.push(fn),
      vision: async () => {
        cleanups.push(() => app.releaseVision());
        const v = await app.ensureVision((t) => ctx.hud(`<span>${esc(t)}</span>`));
        ctx.hud(''); // the camera is up: clear "Starting the front camera…" (games that keep a HUD redraw it)
        return v;
      },
      hands: async () => {
        cleanups.push(() => app.releaseVision());
        const v = await app.ensureHands((t) => ctx.hud(`<span>${esc(t)}</span>`));
        ctx.hud('');
        return v;
      },
      mic: async () => {
        if (S.settings.simulate) return null;
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('This browser can’t use the microphone here. Open Cooldown from its https:// address.'), { name: 'MicUnsupported' });
        const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        cleanups.push(() => st.getTracks().forEach((t) => t.stop()));
        return st;
      },
    };
    let m = null;
    let err = null;
    try {
      m = await RUN[g.id](ctx);
    } catch (e) {
      if (e?.name !== 'AbortError') {
        console.error(e);
        const camNames = ['NotAllowedError', 'SecurityError', 'NotFoundError', 'OverconstrainedError', 'NotReadableError', 'NoWebGLError', 'NotSupportedError'];
        err = g.needs.includes('mic') ? micError(e) || e.message : g.needs.includes('camera') && camNames.includes(e?.name) ? app.cameraError(e) : e?.message || 'Something went wrong.';
      }
    } finally {
      for (const fn of cleanups.reverse()) {
        try {
          fn();
        } catch {
          /* keep cleaning up */
        }
      }
      run.ctl = null;
      fx.clear();
      stage.innerHTML = '';
    }
    return { m, err };
  }

  // Rounds long decimals before saving.
  const tidy = (m) => JSON.parse(JSON.stringify(m, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 10000) / 10000 : v)));

  async function savePlay(g, m) {
    const prevBest = bestScores(S.body)[g.id] ?? null;
    const rec = { id: uid(), game: g.id, organ: g.organ, at: Date.now(), score: scoreGame(g.id, m), m: tidy(m), sim: !!S.settings.simulate };
    S.body.plays.push(rec);
    if (S.body.plays.length > 900) S.body.plays.splice(0, S.body.plays.length - 900);
    await app.saveBody();
    return { rec, prevBest };
  }

  // ---------- panels ----------
  function introHtml(g, mode, i, n) {
    const o = organOf(g.organ);
    const best = bestScores(S.body)[g.id];
    const daily = dailyGame() === g.id;
    const needs = g.needs.map((k) => NEEDS[k]).map(([ic, l]) => `<span class="need-chip"><i class="bi ${ic}" aria-hidden="true"></i> ${l}</span>`).join('');
    const simNote = S.settings.simulate && g.needs.some((k) => k !== 'earphones')
      ? '<p class="small text-warning mt-2 mb-0"><i class="bi bi-cpu" aria-hidden="true"></i> Simulated signals are on, so this game uses made-up sensor readings.</p>' : '';
    return `<div class="arc-intro" style="--oc:${o.color}">
      ${n > 1 ? `<div class="small text-secondary mb-2">Game ${i + 1} of ${n}</div>` : ''}
      <div class="arc-orb"><i class="bi ${g.icon}" aria-hidden="true"></i></div>
      <div class="eyebrow mt-3">${esc(o.name)} · ${esc(g.tests)}</div>
      <h2 class="arc-h">${esc(g.name)}</h2>
      <ol class="arc-how">${g.how.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
      ${needs ? `<div class="arc-needs">${needs}</div>` : ''}
      ${simNote}
      <div class="arc-meta">${best != null ? `<span>Your best <b>${best}</b> ${starRow(stars(best))}</span>` : '<span>First try</span>'}<span>About ${g.seconds} s</span>${daily ? '<span class="daily-chip"><i class="bi bi-calendar-check" aria-hidden="true"></i> 2× XP today</span>' : ''}</div>
      <button type="button" class="btn btn-primary btn-lg w-100 mt-3" data-arc="start"><i class="bi bi-play-fill" aria-hidden="true"></i> Start</button>
      ${mode === 'check' ? '<button type="button" class="btn btn-link w-100 mt-1" data-arc="skip">Skip this one</button>' : ''}
    </div>`;
  }

  function resultHtml(g, out, saved, xp, mode, next) {
    const o = organOf(g.organ);
    if (!saved) {
      return `<div class="arc-intro" style="--oc:${o.color}">
        <div class="arc-orb warn"><i class="bi bi-exclamation-lg" aria-hidden="true"></i></div>
        <h2 class="arc-h mt-3">${esc(g.name)} couldn’t run</h2>
        <p class="text-secondary">${esc(out.err || 'Something went wrong.')}</p>
        <button type="button" class="btn btn-primary btn-lg w-100" data-arc="again"><i class="bi bi-arrow-repeat" aria-hidden="true"></i> Try again</button>
        <button type="button" class="btn btn-link w-100 mt-1" data-arc="${mode === 'check' ? 'next' : 'done'}">${mode === 'check' ? 'Skip this one' : 'Back'}</button>
      </div>`;
    }
    const { rec, prevBest } = saved;
    const s = rec.score;
    const st = stars(s);
    const newBest = prevBest != null && s > prevBest;
    const daily = dailyGame(rec.at) === g.id;
    const simUsed = rec.sim && g.needs.some((k) => k !== 'earphones');
    const note = gameNote(g.id, rec.m);
    const buttons = mode === 'check'
      ? `<button type="button" class="btn btn-primary btn-lg w-100" data-arc="next">${next ? `Next: ${esc(next.name)} <i class="bi bi-arrow-right" aria-hidden="true"></i>` : '<i class="bi bi-heart-pulse-fill" aria-hidden="true"></i> See my Body Report'}</button>
         <button type="button" class="btn btn-link w-100 mt-1" data-arc="again">Try this one again</button>`
      : `<button type="button" class="btn btn-primary btn-lg w-100" data-arc="again"><i class="bi bi-arrow-repeat" aria-hidden="true"></i> Play again</button>
         <button type="button" class="btn btn-outline-info w-100 mt-2" data-arc="done">Done</button>`;
    return `<div class="arc-result" style="--oc:${o.color}">
      ${newBest ? '<div class="best-ribbon"><i class="bi bi-trophy-fill" aria-hidden="true"></i> New best!</div>' : ''}
      <div class="eyebrow">${esc(o.name)} · ${esc(g.name)}</div>
      <div class="score-burst">${scoreRing(s, o.color)}<div class="score-num"><b id="arcScoreNum">0</b><span>out of 100</span></div></div>
      <div class="arc-stars" aria-label="${st} of 3 stars">${[0, 1, 2].map((i) => `<i class="bi ${i < st ? 'bi-star-fill on' : 'bi-star'}" style="--d:${0.55 + i * 0.18}s" aria-hidden="true"></i>`).join('')}</div>
      <h2 class="h3 mb-2">${scoreLabel(s)}</h2>
      <div class="arc-metrics">${metricRows(g.id, rec.m).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      ${note ? `<p class="small text-secondary mt-2 mb-0">${esc(note)}</p>` : ''}
      <div class="d-flex flex-wrap justify-content-center gap-2 my-3">
        <span class="gain-chip xp"><i class="bi bi-star-fill" aria-hidden="true"></i> +${xp} XP${daily ? ' · 2× today' : ''}</span>
        ${prevBest != null && !newBest ? `<span class="gain-chip">Your best ${prevBest}</span>` : ''}
        ${simUsed ? '<span class="gain-chip hot">Simulated signals</span>' : ''}
      </div>
      ${buttons}
    </div>`;
  }

  function animateResult(saved) {
    return (p) => {
      if (!saved) {
        sfx.miss();
        return;
      }
      const s = saved.rec.score;
      countUp($('#arcScoreNum', p), s, { from: 0, duration: 1000 });
      fillRings(p);
      const st = stars(s);
      [0, 1, 2].slice(0, st).forEach((i) => setTimeout(() => sfx.hit(i * 4 + 2), 550 + i * 180));
      const newBest = saved.prevBest != null && s > saved.prevBest;
      if (newBest || st === 3) setTimeout(() => confetti({ count: 110 }), 650);
      haptics.buzz(st >= 2 ? [20, 40, 20, 40, 60] : 30);
    };
  }

  // ---------- running games ----------
  let ending = null;
  async function runGames(list, mode) {
    if (run || ending) return;
    run = { mode, quit: false, results: {}, waiter: null, ctl: null };
    const before = app.progressNow();
    openView();
    let wake = null;
    try {
      wake = await keepAwake();
    } catch {
      wake = null;
    }
    let check = null;
    try {
      for (let i = 0; i < list.length && !run.quit; i++) {
        const g = list[i];
        setHeader(g, i, list.length);
        let choice = await choose(introHtml(g, mode, i, list.length));
        while (!run.quit && (choice === 'start' || choice === 'again')) {
          setHeader(g, i, list.length);
          sfx.unlock();
          await countdown();
          if (run.quit) break;
          const xp0 = app.progressNow().xp;
          const out = await play(g);
          if (run.quit) break;
          const saved = out.m ? await savePlay(g, out.m) : null;
          if (saved) run.results[g.id] = { score: saved.rec.score, m: saved.rec.m, playId: saved.rec.id };
          const xp = saved ? app.progressNow().xp - xp0 : 0;
          choice = await choose(resultHtml(g, out, saved, xp, mode, list[i + 1]), animateResult(saved));
        }
        if (choice === 'quit') run.quit = true;
        if (choice === 'done') break;
      }
      if (mode === 'check' && !run.quit && Object.keys(run.results).length) {
        check = buildCheck(run.results, { id: uid(), at: Date.now(), sim: !!S.settings.simulate });
        S.body.checks.push(check);
        if (S.body.checks.length > 200) S.body.checks.splice(0, S.body.checks.length - 200);
        await app.saveBody();
      }
    } finally {
      try {
        await wake?.release();
      } catch {
        /* ignore */
      }
      closeView();
      run = null;
    }
    // Until the rewards are on screen, a new game can't start, so a level-up dialog never lands on a game.
    ending = (async () => {
      const gains = await app.finishProgress(before);
      if (check) {
        location.hash = `#/bodyreport/${check.id}`;
        await new Promise((r) => setTimeout(r, 900));
        confetti();
      } else {
        await app.rerender();
      }
      app.celebrate(gains);
    })();
    try {
      await ending;
    } finally {
      ending = null;
    }
  }

  ACTIONS.bodyCheck = () => runGames(CHECK_GAMES, 'check');
  ACTIONS.arcPlay = (el) => {
    const g = gameOf(el.dataset.game);
    if (g) return runGames([g], 'single');
  };
  ACTIONS.arcQuit = async () => {
    if (!run || run.confirming) return;
    if (run.mode === 'check') {
      run.confirming = true;
      const ok = await confirmDialog({
        title: 'Leave the Body Check?',
        body: 'The games you finished are saved, but this check won’t get a Body Report.',
        ok: 'Leave', cancel: 'Keep going',
      });
      if (!run) return;
      run.confirming = false;
      if (!ok) return;
    }
    run.quit = true;
    run.ctl?.abort();
    run.waiter?.('quit');
  };
  ACTIONS.arcSound = async () => {
    sfx.on = !sfx.on;
    S.settings.sfx = sfx.on;
    soundIcon();
    if (sfx.on) sfx.hit(4);
    await app.saveSettings();
  };

  // ---------- the Body tab ----------
  function renderBody() {
    const checks = sorted();
    const last = checks[checks.length - 1];
    const prev = checks[checks.length - 2];
    $('#bodyRadar').innerHTML = radarSvg(last?.organs, { size: 300, ghost: prev?.organs, id: 'hub' });
    countUp($('#bodyScore'), last?.overall ?? null, { from: 0 });
    $('#bodyScoreWrap').style.setProperty('--sc', scoreColor(last?.overall));
    $('#bodyLabel').textContent = last ? scoreLabel(last.overall) : 'Not checked yet';
    $('#bodySub').textContent = last ? `Last check ${fmtDate(last.at)}${last.sim ? ' · simulated' : ''}` : 'Eight quick games score your eyes, ears, hands, brain, neck and lungs.';
    const link = $('#bodyLastLink');
    link.hidden = !last;
    if (last) link.href = `#/bodyreport/${last.id}`;

    const best = bestScores(S.body);
    const dg = gameOf(dailyGame());
    const dgo = organOf(dg.organ);
    $('#bodyDaily').innerHTML = `<button type="button" class="card card-link daily-card w-100 text-start" data-action="arcPlay" data-game="${dg.id}" style="--oc:${dgo.color}">
      <div class="card-body d-flex align-items-center gap-3">
        <span class="tile-icon"><i class="bi ${dg.icon}" aria-hidden="true"></i></span>
        <div class="flex-fill min-w-0"><div class="eyebrow">Today’s challenge · 2× XP</div><div class="fw-semibold">${esc(dg.name)}</div><div class="tiny text-secondary">${esc(dgo.name)} · ${esc(dg.tests)}</div></div>
        <i class="bi bi-play-circle-fill fs-2" aria-hidden="true"></i>
      </div></button>`;

    const today = [...S.readiness].reverse().find((r) => new Date(r.at).toDateString() === new Date().toDateString());
    const tile = (g) => {
      const o = organOf(g.organ);
      const b = best[g.id];
      return `<button type="button" class="game-tile" data-action="arcPlay" data-game="${g.id}" style="--oc:${o.color}">
        ${g.id === dg.id ? '<span class="tile-ribbon">2×</span>' : ''}
        <span class="tile-icon"><i class="bi ${g.icon}" aria-hidden="true"></i></span>
        <b>${esc(g.name)}</b><span class="tile-organ">${esc(o.name)}</span>
        <span class="tile-best">${b != null ? `${starRow(stars(b))}<em>${b}</em>` : '<em class="new">New</em>'}</span>
      </button>`;
    };
    $('#bodyFree').innerHTML = GAMES.filter((g) => g.extra).map(tile).join('');
    $('#bodyGames').innerHTML = CHECK_GAMES.map(tile).join('') + `<a href="#/test" class="game-tile" style="--oc:#ff7a50">
        <span class="tile-icon"><i class="bi bi-lightning-charge-fill" aria-hidden="true"></i></span>
        <b>Reflexes</b><span class="tile-organ">Readiness test</span>
        <span class="tile-best">${today ? `<em>${today.score}</em> today` : '<em class="new">60 s</em>'}</span>
      </a>`;

    $('#bodyTrend').innerHTML = spark(checks.slice(-20).map((c) => c.overall), { label: 'Body score by check', color: '#ff6fae', empty: 'Do two Body Checks to see your trend.' });
    $('#bodyHistory').innerHTML = checks.length
      ? checks.slice(-8).reverse().map((c) => `<a class="list-group-item list-group-item-action d-flex align-items-center gap-3" href="#/bodyreport/${esc(c.id)}">
          <b class="hist-score" style="--sc:${scoreColor(c.overall)}">${c.overall ?? '–'}</b>
          <div class="flex-fill min-w-0"><div class="small">${esc(fmtDate(c.at))}${c.sim ? ' · simulated' : ''}</div>
          <div class="hist-bars">${ORGANS.map((o) => `<span style="--c:${o.color}" title="${esc(o.name)} ${c.organs[o.id] ?? '–'}"><i style="height:${c.organs[o.id] ?? 0}%"></i></span>`).join('')}</div></div>
          <i class="bi bi-chevron-right text-secondary" aria-hidden="true"></i></a>`).join('')
      : '<div class="list-group-item small text-secondary">No checks yet.</div>';
  }

  function organCard(o, c, prev) {
    const s = c.organs[o.id];
    const note = organNote(o.id, c.games);
    const p = prev?.organs?.[o.id];
    const d = p != null && s != null ? s - p : null;
    return `<div class="card organ-card mt-2" style="--oc:${o.color}"><div class="card-body">
      <div class="d-flex align-items-center gap-3">
        <span class="organ-icon"><i class="bi ${o.icon}" aria-hidden="true"></i></span>
        <div class="flex-fill min-w-0">
          <div class="d-flex justify-content-between align-items-baseline"><b class="fs-5">${o.name}</b>
            <span><b class="organ-score">${s ?? '–'}</b>${d ? `<small class="delta ${d > 0 ? 'up' : 'down'}"><i class="bi ${d > 0 ? 'bi-caret-up-fill' : 'bi-caret-down-fill'}" aria-hidden="true"></i>${Math.abs(d)}</small>` : ''}</span></div>
          <div class="organ-bar"><div data-v="${s ?? 0}"></div></div>
          <div class="tiny text-secondary mt-1">${scoreLabel(s)}</div>
        </div>
      </div>
      ${note ? `<p class="mt-2 mb-1">${esc(note.headline)}</p><p class="small text-secondary mb-2">${esc(note.meaning)}</p><div class="organ-tip"><i class="bi bi-lightbulb" aria-hidden="true"></i><span>${esc(note.tip)}</span></div>`
        : '<p class="small text-secondary mt-2 mb-0">Skipped in this check.</p>'}
    </div></div>`;
  }

  function renderReport(id) {
    const checks = sorted();
    const idx = checks.findIndex((c) => c.id === id);
    const root = $('#bodyReportBody');
    if (idx < 0) {
      root.innerHTML = '<a href="#/body" class="small"><i class="bi bi-chevron-left" aria-hidden="true"></i> Body</a><p class="mt-3">That report isn’t on this phone any more.</p>';
      return;
    }
    const c = checks[idx];
    const prev = checks[idx - 1];
    const delta = prev?.overall != null && c.overall != null ? c.overall - prev.overall : null;
    const color = scoreColor(c.overall);
    const ranked = ORGANS.filter((o) => c.organs[o.id] != null).sort((a, b) => c.organs[b.id] - c.organs[a.id]);
    const top = ranked[0];
    const low = ranked[ranked.length - 1];
    root.innerHTML = `
      <a href="#/body" class="small d-inline-block mb-2"><i class="bi bi-chevron-left" aria-hidden="true"></i> Body</a>
      <div class="card body-hero"><div class="card-body d-flex align-items-center gap-3">
        <div class="score-burst lg">${scoreRing(c.overall, color, 'lg')}<div class="score-num"><b id="brScore">0</b><span>Body score</span></div></div>
        <div class="min-w-0">
          <div class="eyebrow">Body Report</div>
          <div class="h3 mb-0">${scoreLabel(c.overall)}</div>
          <div class="small text-secondary">${esc(fmtDate(c.at))}</div>
          <div class="d-flex flex-wrap gap-1 mt-2">
            ${delta != null ? `<span class="gain-chip ${delta >= 0 ? 'cool' : 'hot'}">${delta >= 0 ? '+' : '−'}${Math.abs(delta)} vs last check</span>` : '<span class="gain-chip">Your first check</span>'}
            ${c.sim ? '<span class="gain-chip hot">Simulated signals</span>' : ''}
          </div>
        </div>
      </div></div>
      <div class="card mt-2"><div class="card-body">
        <div class="radar-wrap">${radarSvg(c.organs, { ghost: prev?.organs, id: 'rep' })}</div>
        ${prev ? '<div class="tl-legend justify-content-center"><span><i style="background:#ff6fae"></i>This check</span><span><i class="ghost"></i>Last check</span></div>' : ''}
      </div></div>
      ${top && low && top !== low ? `<div class="row g-2 mt-1">
        <div class="col-6"><div class="stat" style="--oc:${top.color}"><div class="v" style="color:${top.color}"><i class="bi ${top.icon}" aria-hidden="true"></i> ${top.name}</div><div class="l">strongest today · ${c.organs[top.id]}</div></div></div>
        <div class="col-6"><div class="stat"><div class="v" style="color:${low.color}"><i class="bi ${low.icon}" aria-hidden="true"></i> ${low.name}</div><div class="l">needs the most care · ${c.organs[low.id]}</div></div></div>
      </div>` : ''}
      <h2 class="section-title">Each part of you</h2>
      ${ORGANS.map((o) => organCard(o, c, prev)).join('')}
      <h2 class="section-title">Body score over time</h2>
      <div class="card"><div class="card-body">${spark(checks.slice(0, idx + 1).slice(-20).map((x) => x.overall), { label: 'Body score by check', color: '#ff6fae', empty: 'Do another check to see your trend.' })}</div></div>
      <p class="small text-secondary mt-3"><i class="bi bi-info-circle" aria-hidden="true"></i> A fitness check-in for building habits, not a medical test. Phone speakers, microphones, cameras and sensors vary, so compare yourself with yourself. If something worries you, see a doctor.</p>
      <button type="button" class="btn btn-primary btn-lg w-100" data-action="bodyCheck"><i class="bi bi-heart-pulse-fill" aria-hidden="true"></i> Check again</button>`;
    countUp($('#brScore'), c.overall, { from: 0, duration: 1100 });
    fillRings(root);
  }

  function renderHomeCard() {
    const last = sorted().pop();
    $('#homeBodyRadar').innerHTML = radarSvg(last?.organs, { size: 120, labels: false, id: 'home' });
    $('#homeBodyText').textContent = last ? `Body score ${last.overall} · ${scoreLabel(last.overall)}` : 'Check your eyes, ears, hands, brain, neck and lungs';
    $('#homeBodySub').textContent = last ? `Last check ${fmtDate(last.at, { day: 'numeric', month: 'short' })}. Tap to play.` : '8 quick games · about 5 minutes';
  }

  return { renderBody, renderReport, renderHomeCard };
}
