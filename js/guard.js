// The Guard screen: pick the apps and games to watch and a daily limit for each, set up the phone's permissions,
// start the Guard, see the live strain reading, and read the report of what those apps do to eyes and neck.
// The Guard itself runs in the Android app (window.CooldownGuard). In a browser this screen explains it and
// can show a sample report.

import { $, esc, fmt, spark, toast, confirmDialog } from './ui.js';
import { IN_APP } from './config.js';

const G = () => window.CooldownGuard || null;
const CATS = ['Game', 'Social', 'Video', 'Other'];
const CAT_ICON = ['bi-controller', 'bi-people', 'bi-play-btn', 'bi-app'];
const LIMITS = [0, 15, 30, 45, 60, 90, 120, 180];
const MODES = [
  ['saver', 'Battery saver', 'Camera on 15 s, off 30 s'],
  ['balanced', 'Balanced', 'Camera on 20 s, off 10 s'],
  ['accurate', 'Best accuracy', 'Camera on all the time'],
];
const STEPS = [
  ['camera', 'bi-camera', 'Front camera', 'Sees blinks, distance and neck angle. Frames stay in memory, never saved.', true],
  ['usage', 'bi-hourglass-split', 'Usage access', 'Tells the Guard which app is open and its minutes today.', true],
  ['overlay', 'bi-window-stack', 'Show over other apps', 'For the break card, the chip and the warm filter.', true],
  ['notifications', 'bi-bell', 'Notifications', 'Shows that the Guard is on, with Pause and Stop.', false],
  ['battery', 'bi-battery-charging', 'Run in the background', 'Stops the phone from closing the Guard during a game.', false],
];

const json = (s, fallback) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// Head weight on the neck at each forward bend (Hansraj 2014, Surgical Technology International): 0° 5 kg,
// 15° 12 kg, 30° 18 kg, 45° 22 kg, 60° 27 kg.
export function neckLoadKg(deg) {
  const pts = [[0, 5.4], [15, 12.2], [30, 18.1], [45, 22.2], [60, 27.2]];
  const d = clamp(deg, 0, 60);
  for (let i = 1; i < pts.length; i++) {
    if (d <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((d - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return 27.2;
}

// The accuracy check's result as short lines for the Guard tab.
export function checkRows(c) {
  const n = (x, d = 1) => (x == null ? null : Number(x).toFixed(d));
  const agree = c.distOk ?? (c.far != null && c.near != null && Math.abs(c.far / c.near - 1.5) <= 0.225);
  const drop = c.neckDrop ?? (c.neckUp != null && c.neckDown != null ? c.neckDown - c.neckUp : null);
  return [
    c.far == null && c.near == null ? 'Distance: not measured.'
      : c.far == null || c.near == null ? 'Distance: one hold was skipped, so nothing was changed.'
        : !agree ? `Distance: the two holds did not agree (${n(c.far)} cm at 30, ${n(c.near)} cm at 20), so nothing was changed. Run it again with the ruler on your cheekbone.`
          : c.scale != null ? `Distance: read ${n(c.far)} cm at 30 cm, now corrected for your face; at 20 cm it is ${n(Math.abs(c.nearErr))} cm off.`
            : `Distance: read ${n(c.far, 0)} cm at 30 cm, too far off to correct. Check the ruler and run it again.`,
    c.cues ? `Blinks: caught ${c.hits} of ${c.cues} on the buzz${c.partialHits ? `, ${c.partialHits} more only part-way` : ''}.` : 'Blinks: not checked.',
    drop == null ? 'Neck: not checked.'
      : c.neckOk ? `Neck: looking down read ${Math.round(drop)}° more than a level head, which is now the Guard's 0°.`
        : `Neck: looking down read only ${Math.round(drop)}° more than a level head, so nothing was changed.`,
  ];
}

// What to change, from the player's own numbers. Each tip names the research behind it.
const THERMAL = ['normal', 'light', 'moderate', 'severe', 'critical', 'emergency', 'shutdown'];

/** The game performance test's result, as lines for the Guard tab (GuardService.finishPerf). */
export function perfRows(p) {
  const n = (x, d = 0) => (x == null ? '–' : Number(x).toFixed(d));
  const on = p.on || {};
  const off = p.off || {};
  const min = (k) => Math.round(((k.n || 0) * 2) / 6) / 10; // samples are 2 s apart
  const rows = [`Game on screen: ${min(off)} min with the Guard off, ${min(on)} min with it on.`];
  if (p.batteryOk) {
    rows.push(`Battery: the game drew ${n(off.ma)} mA with the Guard off and ${n(on.ma)} mA with it on: ${p.extraMa >= 0 ? `${n(p.extraMa)} mA more` : `${n(-p.extraMa)} mA less`} (${p.extraPct >= 0 ? '+' : ''}${n(p.extraPct)}%${p.extraMaSe != null ? `, ± ${n(p.extraMaSe)} mA` : ''})${p.extraPerHourPct != null ? `, about ${n(p.extraPerHourPct, 1)}% of a full battery per hour of play` : ''}.`);
  } else if (p.plugged) {
    rows.push('Battery: not measured, as the phone was plugged in. Run the test once unplugged for this.');
  } else {
    rows.push('Battery: not enough play with a watched game on screen to compare. Keep the game open for the whole test.');
  }
  if (on.cpu != null) rows.push(`Cooldown's own CPU: ${n(on.cpu, 1)}% of one core with the Guard on, ${n(off.cpu, 1)}% with it off.`);
  if (on.temp != null && off.temp != null) {
    rows.push(`Battery temperature: ${n(on.temp, 1)} °C with the Guard on, ${n(off.temp, 1)} °C off. Android's heat status: ${THERMAL[Math.max(on.thermalMax || 0, off.thermalMax || 0)] || 'unknown'}.`);
  }
  return rows;
}

export function tipsFor(apps, { base = 15, minD = 30, days = 7, lateAll = 0, checked = true } = {}) {
  const tips = [];
  for (const p of apps) {
    if (p.blinkRate != null && p.blinkRate < Math.max(8, 0.6 * base)) {
      tips.push(['bi-eye', `In ${p.label} you blink ${Math.round(p.blinkRate)} times a minute; relaxed, you blink ${base}. Screens cut blinking by a third to a half. Every 20 minutes, look 6 metres away for 20 seconds: the Guard reminds you.`,
        'American Academy of Ophthalmology. Reminders tested: Talens-Estarelles et al., Contact Lens & Anterior Eye, 2023.']);
    }
    if (p.fullPct != null && p.fullPct < 60) {
      tips.push(['bi-eye-slash', `In ${p.label} only ${Math.round(p.fullPct)}% of your blinks close fully. Half blinks leave the lower part of the eye to dry, and in one study the more half blinks people made, the worse their eye strain. Ten slow, full blinks every 20 minutes help: try Blink Coach in the Body tab.`,
        'Portello et al., Optometry and Vision Science, 2013. Blink exercises: Kim et al., Contact Lens & Anterior Eye, 2021.']);
    }
    if (p.nearPct != null && p.nearPct > 30) {
      tips.push(['bi-rulers', `In ${p.label} the phone is nearer than ${minD} cm for ${Math.round(p.nearPct)}% of the time; most people hold a phone 32 to 36 cm away. Hold it farther, or make the text bigger.${checked ? '' : ' Run the accuracy check so the distance is measured for your face.'}`,
        'Bababekova et al., Optometry and Vision Science, 2011.']);
    }
    if (p.neck != null && p.neck > 25) {
      tips.push(['bi-person-standing', `Your neck bends about ${Math.round(p.neck)}° in ${p.label}: roughly ${Math.round(neckLoadKg(p.neck))} kg on your neck instead of 5. Raise the phone to eye level and rest your elbows.`,
        'Hansraj, Surgical Technology International, 2014.']);
    }
    if (p.limit && p.over >= 3) tips.push(['bi-hourglass-bottom', `You went past your ${p.limit}-minute limit for ${p.label} on ${p.over} of ${days} days. Try a lower limit on weekdays, or close the app from the limit card.`]);
  }
  if (lateAll > 20) {
    tips.push(['bi-moon-stars', `About ${Math.round(lateAll)} minutes a night after 11 pm in these apps. Screens late at night delay sleep and leave you less alert the next morning; the warm filter helps, an earlier stop helps more.`,
      'Chang et al., PNAS, 2015.']);
  }
  return tips;
}

export function createGuard({ S, ACTIONS }) {
  let picker = null; // { apps: [...], chosen: Set, filter: '' } while choosing apps
  let poll = null;
  let sample = false;
  let shownCheckT = 0; // the accuracy check result on screen, so a new one redraws the page
  let shownPerf = ''; // the game test's state on screen: running or its result's time
  let checkPoll = null;

  const state = () => (G() ? json(G().state(), null) : null);
  const settings = (st) => st?.settings || {};
  const watched = (st) => (Array.isArray(settings(st).apps) ? settings(st).apps : []);
  const save = (patch) => G()?.save(JSON.stringify(patch));

  // The app's calibration and limits, so the Guard measures exactly like the in-app game.
  function syncProfile() {
    if (!G() || !S.profile) return;
    const th = S.settings.thresholds;
    const fam = S.settings.family;
    const p = S.profile;
    G().setProfile(JSON.stringify({
      pitch0: p.pitch0 || 0,
      tilt0: p.tilt0 || 0,
      blinkOpen: p.blinkOpen ?? 0.1,
      blinkBase: p.blinkBaseline || 15,
      fNorm: p.fNorm || 0,
      minDistanceCm: fam?.enabled ? Math.max(th.minDistanceCm, fam.minDistanceCm) : th.minDistanceCm,
      neckDeg: th.neckDeg,
    }));
  }

  // After a reaction test: how much slower than the player's best, as a tiredness label for StrainNet.
  function reactionLabel(medianRT) {
    if (!G() || !medianRT || !S.profile.rtBaseline) return;
    G().label('reaction', medianRT / S.profile.rtBaseline);
  }

  window.__guardChanged = () => {
    if (S.route === 'guard' && !picker) render();
  };

  // ---------- the screen ----------

  function render(arg) {
    stopPoll();
    const body = $('#guardBody');
    if (arg === 'apps' && G()) return renderPicker(body);
    picker = null;
    if (!G()) {
      body.innerHTML = browserView();
      if (sample) renderReport($('#guardReport'), sampleReport(), true);
      return;
    }
    const st = state();
    if (!st) {
      body.innerHTML = '<div class="alert alert-warning">The Guard did not answer. Close Cooldown and open it again.</div>';
      return;
    }
    const perms = st.permissions || {};
    const apps = watched(st);
    const missing = STEPS.filter(([k, , , , need]) => need && !perms[k]);
    const s = settings(st);
    shownCheckT = s.check?.t || 0;
    shownPerf = perfKey(st);
    body.innerHTML = `
      ${header(st)}
      ${st.running ? `<div id="guardLive">${liveCard(st)}</div>` : ''}
      ${setupCard(perms, st.running && !missing.length, st.maker)}
      <div class="d-flex justify-content-between align-items-baseline">
        <h2 class="section-title">Apps to watch <span class="text-secondary">${apps.length || ''}</span></h2>
        <a href="#/guard/apps" class="small"><i class="bi bi-plus-lg" aria-hidden="true"></i> ${apps.length ? 'Change' : 'Add apps'}</a>
      </div>
      ${appsCard(apps)}
      <h2 class="section-title">How the Guard helps</h2>
      ${optionsCard(s)}
      ${st.running ? '' : `<button type="button" class="btn btn-primary btn-lg w-100 mt-3" data-action="guardStart"><i class="bi bi-shield-check" aria-hidden="true"></i> Start the Guard</button>
        <p class="small text-secondary mt-2 mb-0">${missing.length ? `First allow: ${missing.map(([, , t]) => t).join(', ')}.` : apps.length ? 'The camera stays off until one of these apps is open.' : 'Add at least one app first.'}</p>`}
      ${accuracyCard(st)}
      <h2 class="section-title">Game performance test</h2>
      <div id="guardPerf">${perfCard(st)}</div>
      <h2 class="section-title">Report</h2>
      <div id="guardReport"></div>
      ${modelCard(st)}
      ${testLogCard(st)}
      <p class="privacy-line"><i class="bi bi-shield-check" aria-hidden="true"></i> On-device · camera only while a chosen app is open · 0 frames stored · numbers encrypted${st.testLog?.on ? ' · test log on' : ''}</p>
      <button type="button" class="btn btn-outline-danger btn-sm" data-action="guardWipe"><i class="bi bi-trash3" aria-hidden="true"></i> Delete the Guard's data</button>`;
    const rep = json(G().report(7), null);
    renderReport($('#guardReport'), rep, false);
    if (st.running) poll = setInterval(refreshLive, 2000);
  }

  function stopPoll() {
    if (poll) clearInterval(poll);
    poll = null;
  }

  function refreshLive() {
    if (S.route !== 'guard' || document.hidden) return;
    const el = $('#guardLive');
    const st = state();
    if (!el || !st) return;
    if (!st.running || (settings(st).check?.t || 0) !== shownCheckT || perfKey(st) !== shownPerf) return render();
    el.innerHTML = liveCard(st);
    const pe = $('#guardPerf');
    if (pe && st.live?.perf) pe.innerHTML = perfCard(st);
  }

  function header(st) {
    const live = st.live || {};
    const pill = !st.running
      ? '<span class="guard-pill off">Off</span>'
      : live.paused
        ? '<span class="guard-pill paused">Paused</span>'
        : '<span class="guard-pill on"><i class="bi bi-circle-fill" aria-hidden="true"></i> On</span>';
    return `<div class="d-flex align-items-center gap-2"><h1 class="h3 mb-0 flex-fill">Guard</h1>${pill}</div>
      <p class="text-secondary small mt-1">Watches the apps and games you choose, with the front camera, only while they are open. Nudges you to blink, sit back and take breaks, and keeps your time limits.</p>`;
  }

  function bar(label, v, icon) {
    const tone = v == null ? '' : v >= 70 ? 'hot' : v >= 40 ? 'warm' : 'ok';
    return `<div class="gbar"><div class="d-flex justify-content-between small"><span><i class="bi ${icon}" aria-hidden="true"></i> ${label}</span><b>${v == null ? '–' : Math.round(v)}</b></div>
      <div class="gbar-track" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${v == null ? 0 : Math.round(v)}"><div class="gbar-fill ${tone}" style="width:${v == null ? 0 : clamp(v, 0, 100)}%"></div></div></div>`;
  }

  function liveCard(st) {
    const live = st.live || {};
    const app = live.app;
    const k = live.strain;
    if (live.paused) {
      const until = new Date(live.pausedUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
      return `<div class="card guard-live"><div class="card-body">
        <div class="fw-semibold"><i class="bi bi-pause-circle" aria-hidden="true"></i> Paused until ${esc(until)}</div>
        <button type="button" class="btn btn-outline-info btn-sm mt-2" data-action="guardResume">Resume now</button></div></div>`;
    }
    const cam = live.hot ? 'Phone is hot: camera resting' : live.cameraTrouble ? `Camera: ${esc(live.cameraTrouble)}` : live.camera ? 'Camera on' : app ? 'Camera resting (duty cycle)' : 'Camera off';
    const head = app
      ? `<div class="eyebrow">Watching now</div><div class="fw-semibold fs-5">${esc(app.label)}</div>
         <div class="small text-secondary">${fmt(app.todayMin, 0)}${app.limit ? ` of ${app.limit}` : ''} min today · this session ${fmt(app.sessionMin, 0)} min</div>
         ${app.limit ? `<div class="gbar-track mt-1"><div class="gbar-fill ${app.todayMin >= app.limit ? 'hot' : 'ok'}" style="width:${clamp((100 * app.todayMin) / app.limit, 0, 100)}%"></div></div>` : ''}`
      : '<div class="eyebrow">Ready</div><div class="fw-semibold">Waiting for a watched app to open</div>';
    const strain = app && k
      ? `<div class="mt-3">${bar('Eye strain', k.eye, 'bi-eye')}${bar('Neck load', k.neck, 'bi-person-standing')}${bar('Tiredness', k.fatigue, 'bi-battery-half')}</div>
         <div class="small mt-2">${k.minutes <= 2 ? '<b class="text-warning">A break is due now.</b>' : `Break due in about <b>${k.minutes} min</b>`} <span class="text-secondary">· StrainNet</span></div>`
      : '';
    return `<div class="card guard-live"><div class="card-body">${head}${strain}
      <div class="tiny text-secondary mt-2"><i class="bi bi-camera-video" aria-hidden="true"></i> ${cam}</div>
      <div class="d-flex gap-2 mt-2">
        <button type="button" class="btn btn-outline-info btn-sm flex-fill" data-action="guardPause"><i class="bi bi-pause" aria-hidden="true"></i> Pause 30 min</button>
        <button type="button" class="btn btn-outline-light btn-sm flex-fill" data-action="guardStop"><i class="bi bi-stop" aria-hidden="true"></i> Stop</button>
      </div>
      <button type="button" class="btn btn-link btn-sm px-0 mt-1 text-secondary tiny" data-action="guardDemo">Demo: show the break card 10 s after a watched app opens</button>
      </div></div>`;
  }

  function setupCard(perms, allGood, maker = '') {
    const rows = STEPS.map(([k, icon, title, why, need]) => {
      const ok = !!perms[k];
      return `<div class="list-group-item d-flex align-items-center gap-3">
        <i class="bi ${ok ? 'bi-check-circle-fill text-success' : `${icon} text-info`} fs-5" aria-hidden="true"></i>
        <div class="flex-fill min-w-0"><div class="fw-semibold small">${title}${need ? '' : ' <span class="text-secondary fw-normal">(recommended)</span>'}</div><div class="tiny text-secondary">${why}</div></div>
        ${ok ? '<span class="visually-hidden">Allowed</span>' : `<button type="button" class="btn btn-sm btn-primary" data-action="guardAllow" data-what="${k}">Allow</button>`}
      </div>`;
    }).join('');
    // vivo and iQOO phones (both report the maker "vivo") close background apps unless allowed.
    const vivo = /vivo|iqoo/i.test(`${maker} ${navigator.userAgent}`)
      ? '<div class="list-group-item tiny text-secondary">On vivo and iQOO phones, also open <a href="#" data-action="guardAllow" data-what="app">App info</a> → Battery → allow background activity.</div>'
      : '';
    return `<details class="card guard-setup mt-2" ${allGood ? '' : 'open'}><summary class="card-body fw-semibold">${allGood ? '<i class="bi bi-check2-circle text-success" aria-hidden="true"></i> Setup complete' : '<i class="bi bi-list-check text-info" aria-hidden="true"></i> Set up the Guard'}</summary>
      <div class="list-group list-group-flush">${rows}${vivo}</div></details>`;
  }

  function appsCard(apps) {
    if (!apps.length) {
      return `<a href="#/guard/apps" class="card card-link"><div class="card-body d-flex align-items-center gap-3">
        <i class="bi bi-plus-circle fs-3 text-info" aria-hidden="true"></i>
        <div><div class="fw-semibold">Choose apps and games</div><div class="small text-secondary">For example Instagram, BGMI or YouTube, with a daily limit for each.</div></div></div></a>`;
    }
    return `<div class="list-group">${apps.map((a, i) => `<div class="list-group-item d-flex align-items-center gap-2">
        <i class="bi ${CAT_ICON[a.cat ?? 3]} text-info" aria-hidden="true"></i>
        <div class="flex-fill min-w-0"><div class="fw-semibold small text-truncate">${esc(a.label)}</div>
          <select class="form-select form-select-sm guard-cat" data-guard-cat="${i}" aria-label="Kind of app for ${esc(a.label)}">${CATS.map((c, k) => `<option value="${k}" ${k === (a.cat ?? 3) ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <select class="form-select form-select-sm guard-limit" data-guard-limit="${i}" aria-label="Daily limit for ${esc(a.label)}">${[...new Set([...LIMITS, a.limit || 0])].sort((x, y) => x - y).map((m) => `<option value="${m}" ${m === (a.limit || 0) ? 'selected' : ''}>${m ? `${m} min a day` : 'No limit'}</option>`).join('')}</select>
      </div>`).join('')}</div>`;
  }

  function optionsCard(s) {
    const sw = (key, title, why, on) => `<div class="list-group-item d-flex align-items-center gap-3">
      <div class="flex-fill"><div class="fw-semibold small">${title}</div><div class="tiny text-secondary">${why}</div></div>
      <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" data-guard-opt="${key}" ${on ? 'checked' : ''} aria-label="${title}"></div></div>`;
    const mode = s.mode || 'balanced';
    return `<div class="list-group">
      ${sw('chip', 'Live chip', 'A small line at the top: minutes, blinks a minute, distance, next break. Touches pass through it.', s.chip !== false)}
      ${sw('closeWarn', 'Too-close warning', 'A buzz and a note when the phone is nearer than your limit for a while.', s.closeWarn !== false)}
      ${sw('warm', 'Warm filter at night', 'Tints the screen amber from 10 pm to 6 am while a watched app is open.', s.warm !== false)}
      <div class="list-group-item"><div class="fw-semibold small mb-1">Camera</div>
        <div class="btn-group w-100" role="group" aria-label="Camera mode">${MODES.map(([k, t]) => `<input type="radio" class="btn-check" name="guardMode" id="gm-${k}" value="${k}" ${k === mode ? 'checked' : ''} data-guard-mode><label class="btn btn-outline-info btn-sm" for="gm-${k}">${t}</label>`).join('')}</div>
        <div class="tiny text-secondary mt-1">${MODES.find(([k]) => k === mode)?.[2] || ''}. A hot phone or a low battery switches to Battery saver by itself.</div></div>
    </div>`;
  }

  // For field tests on real phones: the Guard writes what it measured and did, so the test can be checked afterwards.
  // The guided accuracy check (AccuracyCheck.java): its last result, and the button that runs it.
  function accuracyCard(st) {
    const c = settings(st).check;
    const when = c?.t ? new Date(c.t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
    const rows = c ? checkRows(c) : [];
    return `<h2 class="section-title">Accuracy check</h2>
      <div class="card"><div class="card-body small">
        <div class="d-flex gap-2 align-items-start"><i class="bi bi-rulers text-info fs-5" aria-hidden="true"></i><div>
          Two minutes with a ruler or a sheet of A4 paper. The camera measures you at 30 and 20 cm, catches 10 blinks on cue and
          checks your neck angle, then corrects the Guard for your face.
          ${c ? `<div class="mt-2"><b>Last check${when ? `, ${esc(when)}` : ''}</b><ul class="mb-0 ps-3">${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`
    : '<div class="text-secondary mt-1">Not run yet: until it is, distance comes from the phone\'s lens data and neck bend from a level head.</div>'}
        </div></div>
        <button type="button" class="btn ${c ? 'btn-outline-info btn-sm' : 'btn-primary'} w-100 mt-2" data-action="guardCheck"><i class="bi bi-bullseye" aria-hidden="true"></i> ${c ? 'Run the check again' : 'Run the accuracy check'}</button>
        ${st.running ? '' : '<div class="tiny text-secondary mt-1">Works with the Guard off too: it turns the camera on just for the check.</div>'}
      </div></div>`;
  }

  function perfKey(st) {
    return st.live?.perf ? 'run' : String(settings(st).perf?.t || 0);
  }

  function perfCard(st) {
    const run = st.live?.perf;
    if (run) {
      const label = { warmup: 'Warming up: open your game and start playing', off1: 'Guard off (part 1 of 3)', on: 'Guard on (part 2 of 3)', off2: 'Guard off (part 3 of 3)' }[run.phase] || run.phase;
      const left = Math.max(0, Math.round(run.leftMs / 1000));
      const done = clamp(100 - (100 * run.leftMs) / run.totalMs, 0, 100);
      return `<div class="card"><div class="card-body small">
        <div class="fw-semibold"><i class="bi bi-speedometer2 text-info" aria-hidden="true"></i> Game test running</div>
        <div class="mt-1">${esc(label)} · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left</div>
        <div class="gbar-track mt-2" role="progressbar" aria-label="Game test progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(done)}"><div class="gbar-fill ok" style="width:${done}%"></div></div>
        <div class="tiny text-secondary mt-2">Keep playing one of your watched games until it ends: the phone buzzes 3 times. No nudges or breaks during the test.</div>
        <button type="button" class="btn btn-outline-danger btn-sm w-100 mt-2" data-action="guardPerfStop">Stop the test</button>
      </div></div>`;
    }
    const p = settings(st).perf;
    const when = p?.t ? new Date(p.t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
    const apps = watched(st);
    return `<div class="card"><div class="card-body small">
      <div class="d-flex gap-2 align-items-start"><i class="bi bi-speedometer2 text-info fs-5" aria-hidden="true"></i><div>
        Measures what the Guard costs a game on this phone: battery, heat and Cooldown's own CPU. 13 minutes: the Guard off,
        on, then off again while you play one of your watched games. For battery figures, unplug the phone first.
        ${p ? `<div class="mt-2"><b>Last test${when ? `, ${esc(when)}` : ''}</b><ul class="mb-0 ps-3">${perfRows(p).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
      </div></div>
      <button type="button" class="btn btn-outline-info btn-sm w-100 mt-2" data-action="guardPerf" ${apps.length ? '' : 'disabled'}><i class="bi bi-play-circle" aria-hidden="true"></i> ${p ? 'Run the game test again' : 'Run the game test'}</button>
      <div class="tiny text-secondary mt-1">${apps.length ? 'Frame rate needs a computer: see Game performance test in the project README.' : 'Add a game to watch first.'}</div>
    </div></div>`;
  }

  function testLogCard(st) {
    const t = st.testLog || {};
    const size = t.bytes > 1048576 ? `${(t.bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((t.bytes || 0) / 1024))} KB`;
    return `<div class="card mt-3"><div class="card-body">
      <div class="d-flex align-items-center gap-3">
        <i class="bi bi-journal-text fs-5 text-info" aria-hidden="true"></i>
        <div class="flex-fill min-w-0"><div class="fw-semibold small">Test log</div>
          <div class="tiny text-secondary">For testing on real phones. Records what the Guard measured and did, once a second, as numbers only: no camera images. It stays on this phone until you send or delete it.</div></div>
        <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" data-guard-testlog ${t.on ? 'checked' : ''} aria-label="Record a test log"></div>
      </div>
      ${t.on ? '<div class="tiny text-secondary mt-2"><i class="bi bi-pin-angle" aria-hidden="true"></i> While testing, tap <b>Mark</b> in the Guard notification to put a numbered marker in the log.</div>' : ''}
      ${t.bytes ? `<div class="d-flex gap-2 mt-2 align-items-center"><span class="tiny text-secondary flex-fill">${size} · ${t.days} ${t.days === 1 ? 'day' : 'days'}</span>
        <button type="button" class="btn btn-sm btn-primary" data-action="guardLogSend"><i class="bi bi-send" aria-hidden="true"></i> Send the log</button>
        <button type="button" class="btn btn-sm btn-outline-danger" data-action="guardLogDelete" aria-label="Delete the test log"><i class="bi bi-trash3" aria-hidden="true"></i></button></div>` : ''}
    </div></div>`;
  }

  function modelCard(st) {
    const m = st.live?.model || st.model;
    const p = st.live?.policy;
    if (!m) return '';
    return `<h2 class="section-title">Cooldown's own models</h2>
      <div class="card"><div class="card-body small">
        <div class="d-flex gap-2 align-items-start"><i class="bi bi-cpu text-info fs-5" aria-hidden="true"></i><div>
          <b>StrainNet ${esc(m.version)}</b> · ${Number(m.params).toLocaleString('en-IN')} weights, runs on the phone once a second.
          Predicts eye strain, neck load, tiredness and the minutes until a break is due, from 24 averages of 8 signals.
          <div class="text-secondary mt-1">Trained on simulated sessions; it then learns you from your check-ins and reaction tests: ${m.labels} so far.</div></div></div>
        ${p ? `<div class="d-flex gap-2 align-items-start mt-2"><i class="bi bi-diagram-3 text-info fs-5" aria-hidden="true"></i><div>
          <b>Nudge policy</b> · learns which kind of nudge you actually act on (Thompson sampling).
          <div class="text-secondary mt-1">${p.shown} nudges so far, ${p.taken} led to a break.</div></div></div>` : ''}
      </div></div>`;
  }

  function browserView() {
    return `<h1 class="h3">Guard</h1>
      <div class="card"><div class="card-body">
        <div class="eyebrow">In the Android app</div>
        <p class="mb-2">The Guard watches the apps and games you choose, like Instagram, BGMI or YouTube, while you use them. With the front camera it measures blinks, distance and neck angle, and Cooldown's own StrainNet model predicts when you need a break. It keeps your daily limit for each app and nudges you over the app itself.</p>
        <p class="small text-secondary mb-2">A browser cannot see other apps, so the Guard needs the ${IN_APP ? 'latest version of the' : ''} Android app.</p>
        <a class="btn btn-primary w-100" href="https://github.com/Shaik-Althaf-Techazsure/cooldown/releases/latest" target="_blank" rel="noopener"><i class="bi bi-android2" aria-hidden="true"></i> Get the Android app</a>
        <button type="button" class="btn btn-outline-info w-100 mt-2" data-action="guardSample" aria-pressed="${sample}">${sample ? 'Hide the sample report' : 'See a sample report'}</button>
      </div></div>
      <div id="guardReport" class="mt-2"></div>`;
  }

  // ---------- choosing apps ----------

  function renderPicker(body) {
    if (!picker) {
      body.innerHTML = '<p class="text-secondary"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Reading the apps on this phone…</p>';
      setTimeout(() => {
        const res = json(G().apps(), { apps: [] });
        const st = state();
        const chosen = new Map(watched(st).map((a) => [a.pkg, a]));
        picker = { apps: res.apps || [], usage: res.usage, chosen, filter: '' };
        renderPicker(body);
      }, 30);
      return;
    }
    const f = picker.filter.toLowerCase();
    const list = picker.apps.filter((a) => !f || a.label.toLowerCase().includes(f));
    body.innerHTML = `<a href="#/guard" class="back-link"><i class="bi bi-chevron-left" aria-hidden="true"></i> Guard</a>
      <h1 class="h3">Apps to watch</h1>
      <p class="small text-secondary">${picker.usage ? 'Most used first, with your average minutes a day this week.' : 'Turn on Usage access to sort by how much you use each app.'}</p>
      <input type="search" class="form-control mb-2" placeholder="Search apps" aria-label="Search apps" id="guardSearch" value="${esc(picker.filter)}">
      <div class="list-group guard-pick">${list.map((a) => `<label class="list-group-item d-flex align-items-center gap-3">
        <img src="${a.icon}" alt="" width="36" height="36" loading="lazy">
        <span class="flex-fill min-w-0"><span class="d-block fw-semibold small text-truncate">${esc(a.label)}</span>
          <span class="tiny text-secondary">${CATS[a.cat]}${a.perDay ? ` · ${a.perDay} min a day` : ''}</span></span>
        <input class="form-check-input" type="checkbox" data-guard-pick="${esc(a.pkg)}" ${picker.chosen.has(a.pkg) ? 'checked' : ''} aria-label="Watch ${esc(a.label)}">
      </label>`).join('') || '<div class="list-group-item small text-secondary">No app matches.</div>'}</div>
      <div class="guard-pick-bar"><button type="button" class="btn btn-primary btn-lg w-100" data-action="guardPickDone">Done · ${picker.chosen.size} chosen</button></div>`;
    const search = $('#guardSearch');
    search.addEventListener('input', () => {
      picker.filter = search.value;
      const pos = search.selectionStart;
      renderPicker(body);
      const s2 = $('#guardSearch');
      s2.focus();
      s2.setSelectionRange(pos, pos);
    });
  }

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.guardPick != null && picker) {
      const a = picker.apps.find((x) => x.pkg === t.dataset.guardPick);
      if (!a) return;
      if (t.checked) picker.chosen.set(a.pkg, { pkg: a.pkg, label: a.label, cat: a.cat, limit: a.cat === 0 ? 60 : 30 });
      else picker.chosen.delete(a.pkg);
      const done = $('[data-action=guardPickDone]');
      if (done) done.textContent = `Done · ${picker.chosen.size} chosen`;
      return;
    }
    if (!G()) return;
    const st = state();
    const apps = watched(st);
    if (t.dataset.guardLimit != null) {
      apps[Number(t.dataset.guardLimit)].limit = Number(t.value);
      save({ apps });
    } else if (t.dataset.guardCat != null) {
      apps[Number(t.dataset.guardCat)].cat = Number(t.value);
      save({ apps });
      render();
    } else if (t.dataset.guardOpt) {
      save({ [t.dataset.guardOpt]: t.checked });
    } else if (t.hasAttribute('data-guard-testlog')) {
      G().testLog(t.checked);
      toast(t.checked ? 'Test log on. It records only while the Guard watches one of your apps.' : 'Test log off. What it recorded is kept until you send or delete it.', 'info');
      setTimeout(render, 300);
    } else if (t.dataset.guardMode != null) {
      save({ mode: t.value });
      render();
    }
  });

  // ---------- actions ----------

  ACTIONS.guardPickDone = () => {
    if (!picker) return;
    save({ apps: [...picker.chosen.values()] });
    picker = null;
    location.hash = '#/guard';
  };
  ACTIONS.guardAllow = (el) => G()?.open(el.dataset.what);
  ACTIONS.guardStart = () => {
    syncProfile();
    const r = json(G().start(), { ok: false });
    if (r.ok) {
      toast('The Guard is on. Open one of your apps to try it.', 'success');
      setTimeout(render, 600);
      return;
    }
    const names = { camera: 'the camera', usage: 'Usage access', overlay: 'Show over other apps', apps: 'at least one app' };
    toast(`First allow ${(r.missing || []).map((k) => names[k] || k).join(', ')}.`, 'warn');
  };
  ACTIONS.guardStop = () => {
    G()?.stop();
    setTimeout(render, 400);
  };
  ACTIONS.guardDemo = () => {
    G()?.demo();
    toast('Now open one of your watched apps. The break card appears after 10 seconds.', 'info');
  };
  ACTIONS.guardPause = () => {
    G()?.pause(30);
    setTimeout(render, 400);
  };
  ACTIONS.guardResume = () => {
    G()?.pause(0);
    setTimeout(render, 400);
  };
  ACTIONS.guardWipe = async () => {
    const ok = await confirmDialog({
      title: 'Delete the Guard’s data?',
      body: 'This stops the Guard and deletes its daily numbers, the nudge policy and what StrainNet learned about you. Your chosen apps and limits go too. This cannot be undone.',
      ok: 'Delete', danger: true,
    });
    if (!ok) return;
    G()?.wipe();
    toast('Guard data deleted.', 'success');
    setTimeout(render, 600);
  };
  ACTIONS.guardLogSend = () => G()?.testLogSend();
  ACTIONS.guardPerf = () => {
    const r = json(G()?.perf?.(true) ?? 'null', null);
    if (!r?.ok) {
      toast(r?.why === 'overlay' ? 'First allow Show over other apps (in Set up the Guard).' : r?.why === 'camera' ? 'First allow the front camera.' : r?.why === 'apps' ? 'Add a game to watch first.' : 'The test could not start. Close Cooldown and open it again.', 'warn');
      return;
    }
    toast('Game test started. Open your game and play for 13 minutes.', 'success');
    setTimeout(render, 1200);
  };
  ACTIONS.guardPerfStop = () => {
    G()?.perf?.(false);
    setTimeout(render, 800);
  };
  ACTIONS.guardCheck = () => {
    const r = json(G()?.check?.() ?? 'null', null);
    if (!r?.ok) {
      toast(r?.why === 'overlay' ? 'First allow Show over other apps (in Set up the Guard).' : r?.why === 'camera' ? 'First allow the front camera.' : 'The check could not start. Close Cooldown and open it again.', 'warn');
      return;
    }
    // With the Guard off there is no live poll, so watch for the result here and redraw when it lands.
    clearInterval(checkPoll);
    const until = Date.now() + 10 * 60_000;
    checkPoll = setInterval(() => {
      if (Date.now() > until) return clearInterval(checkPoll);
      if (S.route !== 'guard' || document.hidden) return;
      const st = state();
      if ((settings(st).check?.t || 0) !== shownCheckT) {
        clearInterval(checkPoll);
        render();
      }
    }, 2000);
  };
  ACTIONS.guardLogDelete = async () => {
    const ok = await confirmDialog({
      title: 'Delete the test log?',
      body: 'This deletes everything the test log recorded on this phone. Send it first if you want to keep it.',
      ok: 'Delete', danger: true,
    });
    if (!ok) return;
    G()?.testLogDelete();
    toast('Test log deleted.', 'success');
    setTimeout(render, 300);
  };
  ACTIONS.guardSample = () => {
    sample = !sample;
    render();
  };

  // ---------- the report ----------

  // Totals per app over the days: minutes (from Android), and the camera's numbers where the Guard watched.
  function summarize(rep) {
    const per = {};
    const meta = Object.fromEntries((rep.apps || []).map((a) => [a.pkg, a]));
    const days = rep.days || [];
    for (const d of days) {
      for (const pkg of new Set([...Object.keys(d.usage || {}), ...Object.keys(d.apps || {})])) {
        const g = d.apps?.[pkg] || {};
        const m = meta[pkg] || {};
        const p = (per[pkg] ||= { pkg, label: m.label || g.label || pkg, cat: m.cat ?? g.cat ?? 3, limit: m.limit ?? g.limit ?? 0, minutes: [], over: 0, frames: 0, faceMs: 0, blinks: 0, partials: 0, closedMs: 0, distSum: 0, distN: 0, nearFrames: 0, neckSum: 0, neckN: 0, neckHigh: 0, late: 0, nudges: 0, breaks: 0, strainSum: 0, strainN: 0 });
        const min = d.usage?.[pkg] ?? g.min ?? 0;
        p.minutes.push(min);
        if (p.limit && min > p.limit) p.over++;
        for (const k of ['frames', 'faceMs', 'blinks', 'partials', 'closedMs', 'distSum', 'distN', 'nearFrames', 'neckSum', 'neckN', 'neckHigh', 'nudges', 'breaks', 'strainSum', 'strainN']) p[k] += g[k] || 0;
        p.late += g.lateMin || 0;
      }
    }
    return Object.values(per)
      .filter((p) => meta[p.pkg] || p.faceMs > 0)
      .map((p) => ({
        ...p,
        perDay: avg(p.minutes) || 0,
        blinkRate: p.faceMs > 30_000 ? (p.blinks * 60_000) / p.faceMs : null,
        closurePct: p.faceMs > 30_000 ? (100 * p.closedMs) / p.faceMs : null,
        fullPct: p.blinks + p.partials >= 20 ? (100 * p.blinks) / (p.blinks + p.partials) : null,
        distance: p.distN ? p.distSum / p.distN : null,
        nearPct: p.distN ? (100 * p.nearFrames) / p.distN : null,
        neck: p.neckN ? p.neckSum / p.neckN : null,
        strain: p.strainN ? p.strainSum / p.strainN : null,
      }))
      .sort((a, b) => b.perDay - a.perDay);
  }

  function renderReport(el, rep, isSample) {
    if (!el) return;
    if (!rep || !rep.days) {
      el.innerHTML = '<p class="small text-secondary">No report yet.</p>';
      return;
    }
    const apps = summarize(rep);
    const days = rep.days.length;
    if (!apps.length) {
      el.innerHTML = '<div class="card"><div class="card-body small text-secondary">Your report starts once the Guard has watched one of your apps.</div></div>';
      return;
    }
    const base = rep.profile?.blinkBase || S.profile?.blinkBaseline || 15;
    const minD = rep.profile?.minDistanceCm || 30;
    const total = apps.reduce((a, p) => a + p.perDay, 0);
    const lateAll = apps.reduce((a, p) => a + p.late, 0) / days;
    const maxDay = Math.max(1, ...apps.flatMap((p) => p.minutes));
    const checked = !!rep.check || isSample;
    const tips = tipsFor(apps, { base, minD, days, lateAll, checked });
    const yearDays = (total * 365) / 60 / 24;
    const last = (rep.days.flatMap((d) => d.sessions || []).sort((a, b) => b.end - a.end))[0];
    const pol = rep.policy;
    el.innerHTML = `${isSample ? '<div class="alert alert-info small py-2">Sample data, to show what the report looks like.</div>' : ''}
      <div class="card"><div class="card-body">
        <div class="eyebrow">Last ${days} days</div>
        <div class="d-flex align-items-baseline gap-2"><span class="display-6 fw-semibold">${fmt(total / 60, 1)}</span><span class="text-secondary">hours a day in watched apps</span></div>
        <p class="small text-secondary mb-2">At this pace that is about <b>${Math.round((total * 30) / 60)} hours a month</b>, or ${fmt(yearDays, 0)} full days a year.</p>
        ${apps.map((p) => `<div class="guard-app-row">
          <div class="d-flex justify-content-between small"><span class="fw-semibold"><i class="bi ${CAT_ICON[p.cat]}" aria-hidden="true"></i> ${esc(p.label)}</span><span>${Math.round(p.perDay)} min a day${p.limit ? ` · limit ${p.limit}` : ''}</span></div>
          <div class="guard-days" aria-label="${esc(p.label)}: minutes each day, oldest first">${[...p.minutes].reverse().map((m) => `<span style="height:${Math.max(4, (100 * m) / maxDay)}%" class="${p.limit && m > p.limit ? 'over' : ''}" title="${Math.round(m)} min"></span>`).join('')}</div>
          <div class="guard-stats tiny text-secondary">
            ${p.blinkRate != null ? `<span><i class="bi bi-eye" aria-hidden="true"></i> ${Math.round(p.blinkRate)} blinks/min</span>` : ''}
            ${p.distance != null ? `<span><i class="bi bi-rulers" aria-hidden="true"></i> ${Math.round(p.distance)} cm${p.nearPct != null ? `, ${Math.round(p.nearPct)}% too close` : ''}</span>` : ''}
            ${p.neck != null ? `<span><i class="bi bi-person-standing" aria-hidden="true"></i> ${Math.round(p.neck)}° ≈ ${Math.round(neckLoadKg(p.neck))} kg</span>` : ''}
            ${p.nudges ? `<span><i class="bi bi-bell" aria-hidden="true"></i> ${p.breaks}/${p.nudges} breaks</span>` : ''}
            ${p.faceMs === 0 ? `<span>${p.frames > 0 ? 'Watched, but the camera has not seen your face yet: check the light and that nothing covers the front camera' : 'Time only: the Guard has not watched it yet'}</span>` : ''}
          </div></div>`).join('')}
      </div></div>
      ${last?.curve?.length >= 2 ? `<div class="card mt-2"><div class="card-body">
        <div class="eyebrow">Last session: ${esc(last.label)}, ${fmt(last.min, 0)} min</div>
        <div class="small text-secondary mb-1">StrainNet's reading each minute. Peaks: eyes ${last.peakEye}, neck ${last.peakNeck}, tiredness ${last.peakFatigue}.</div>
        ${spark(last.curve.map((c) => c[0]), { label: 'Eye strain each minute', color: '#3ccfe0' })}
        ${spark(last.curve.map((c) => c[1]), { label: 'Neck load each minute', color: '#ffc14d' })}
        <div class="tiny text-secondary"><span style="color:#3ccfe0">●</span> eye strain <span style="color:#ffc14d" class="ms-2">●</span> neck load</div>
      </div></div>` : ''}
      ${tips.length ? `<h2 class="section-title">What to change</h2><div class="list-group">${tips.slice(0, 6).map(([i, t, src]) => `<div class="list-group-item d-flex gap-3 small"><i class="bi ${i} text-info fs-5" aria-hidden="true"></i><div>${esc(t)}${src ? `<div class="tiny text-secondary mt-1"><i class="bi bi-journal-medical" aria-hidden="true"></i> ${esc(src)}</div>` : ''}</div></div>`).join('')}</div>` : ''}
      ${pol && pol.shown >= 5 ? policyCard(pol) : ''}`;
  }

  function policyCard(pol) {
    // Best nudge in games and in other apps (medium strain, daytime, within the limit).
    const best = (ctx) => {
      const row = pol.beliefs[ctx];
      const k = row.indexOf(Math.max(...row));
      return `${pol.actions[k]} (${Math.round(row[k] * 100)}%)`;
    };
    return `<div class="card mt-2"><div class="card-body small"><div class="eyebrow">What works for you</div>
      ${pol.taken} of ${pol.shown} nudges led to a break. In games: <b>${esc(best(16))}</b>. In other apps: <b>${esc(best(4))}</b>.</div></div>`;
  }

  // ---------- sample data for the browser ----------

  function sampleReport() {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const apps = [
      { pkg: 'com.pubg.imobile', label: 'BGMI', cat: 0, limit: 60 },
      { pkg: 'com.instagram.android', label: 'Instagram', cat: 1, limit: 30 },
      { pkg: 'com.google.android.youtube', label: 'YouTube', cat: 2, limit: 45 },
    ];
    const prof = { base: [95, 42, 50], blink: [6.5, 9, 10], dist: [24, 29, 33], neck: [38, 33, 24] };
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = { date: `day-${i}`, usage: {}, apps: {}, sessions: [] };
      apps.forEach((a, k) => {
        const min = Math.round(prof.base[k] * (0.6 + rnd() * 0.8));
        d.usage[a.pkg] = min;
        const faceMs = min * 60_000 * 0.8;
        d.apps[a.pkg] = {
          faceMs, blinks: Math.round((prof.blink[k] * faceMs) / 60_000), closedMs: faceMs * 0.06,
          distSum: prof.dist[k] * 1000, distN: 1000, nearFrames: Math.round(1000 * (k === 0 ? 0.62 : k === 1 ? 0.45 : 0.2)),
          neckSum: prof.neck[k] * 1000, neckN: 1000, neckHigh: 500, nudges: k === 0 ? 3 : 1, breaks: k === 0 ? 2 : 1,
          lateMin: k === 1 ? 14 + rnd() * 20 : k === 0 ? 10 * rnd() : 0,
        };
      });
      days.push(d);
    }
    const curve = [];
    for (let m = 0; m < 48; m++) curve.push([Math.round(20 + 55 * (1 - Math.exp(-m / 22)) + 4 * Math.sin(m)), Math.round(15 + 40 * (1 - Math.exp(-m / 30))), Math.round(25 + m * 0.6), Math.max(0, 40 - m)]);
    days[0].sessions.push({ label: 'BGMI', min: 48, end: Date.now(), peakEye: 74, peakNeck: 54, peakFatigue: 53, curve });
    return { days, apps, profile: { blinkBase: 16, minDistanceCm: 30 }, policy: { shown: 31, taken: 19, actions: ['vibrate', 'chip', 'card', 'chip+vibrate'], beliefs: Array.from({ length: 24 }, (_, c) => (c >= 12 ? [0.42, 0.68, 0.3, 0.55] : [0.35, 0.5, 0.61, 0.47])) } };
  }

  // ---------- Home card ----------

  function homeCard() {
    const el = $('#homeGuard');
    if (!el) return;
    if (!G()) {
      el.querySelector('.guard-home-text').textContent = 'Watch Instagram, games and YouTube for eye and neck strain, with time limits.';
      el.querySelector('.guard-home-sub').textContent = 'In the Android app';
      return;
    }
    const st = state();
    const apps = watched(st);
    const live = st?.live;
    let text;
    let sub;
    if (!st?.running) {
      text = apps.length ? `Off · ${apps.length} app${apps.length === 1 ? '' : 's'} chosen` : 'Protect your eyes in other apps too';
      sub = apps.length ? 'Tap to start' : 'Choose apps and daily limits';
    } else if (live?.paused) {
      text = 'Paused';
      sub = 'Tap to resume';
    } else if (live?.app) {
      text = `Watching ${live.app.label}`;
      sub = `${Math.round(live.app.todayMin)}${live.app.limit ? ` of ${live.app.limit}` : ''} min today${live.strain ? ` · break in ${live.strain.minutes} min` : ''}`;
    } else {
      text = `On · watching ${apps.length} app${apps.length === 1 ? '' : 's'}`;
      sub = 'Camera off until one opens';
    }
    el.querySelector('.guard-home-text').textContent = text;
    el.querySelector('.guard-home-sub').textContent = sub;
  }

  return { render, stopPoll, syncProfile, reactionLabel, homeCard, isOn: () => !!G(), isSetUp: () => watched(state()).length > 0 };
}
