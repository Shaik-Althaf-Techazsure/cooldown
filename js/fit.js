// The posture coach: a camera check of how you stand, a week of exercise and food ideas (from an AI model, or made on
// the phone), each exercise shown and counted, the change from day to day, and reminders.
// The camera pictures are read in memory and dropped. Only angles, choices and counts are kept, encrypted on the phone.
import { IN_APP } from './config.js';
import { store } from './store.js';
import { $, $$, esc, fmtDate, uid, ring, spark, toast, confirmDialog, sizeCanvas } from './ui.js';
import { speak } from './coach.js';
import { keepAwake } from './sensors.js';
import { Sfx, wait } from './arcade/kit.js';
import { FRONT, SIDE, between, drawFigure } from './fit/figure.js';
import { toBody, viewOf, coverage, frontReading, sideReading, settle, makeCheck, findings, compare, daily, previousDay, rollOf, MEASURES, NOISE_DEG } from './fit/posture.js';
import { FORM } from './fit/form.js';
import { MOVES, MOVE_IDS, MoveWatcher, demoPose, simPose, fixText } from './fit/moves.js';
import { GOALS, AGES, LEVELS, FOODS, AVOIDS, PAINS, CAREFUL, DAYS, DEFAULT_ANSWERS, buildPlan, cleanPlan, dayIndex, minutesFor, unitOf, doneOn, fitStreak, REST_S } from './fit/plan.js';
import { AI_HOME, DEFAULT_MODEL, COACH_MODELS, coachFacts, cleanBase, askWithKey, askCare, AiError } from './fit/ai.js';
import { careApi } from './care.js';

const HOLD_MS = 3000; // how long the player stands still for each view
const MIN_FRAMES = 12;
const KEEP_CHECKS = 400;
const TABS = [['', 'Today'], ['plan', 'Plan'], ['progress', 'Progress'], ['moves', 'Exercises']];
const TONE = { ok: '#4cd08a', mild: '#ffc14d', clear: '#ff7a50' };
const WORD = { ok: 'Straight', mild: 'A little off', clear: 'Work on this' };
const dayStr = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const deg = (v) => `${Math.round(Math.abs(v))}°`;
const scoreTone = (s) => (s >= 80 ? TONE.ok : s >= 60 ? TONE.mild : TONE.clear);
const scoreWord = (s) => (s >= 80 ? 'Standing well' : s >= 60 ? 'A few things to work on' : 'Your posture needs some care');
const amountText = (x) => `${x.sets} × ${unitOf(x.id) === 'hold' ? `${x.hold} s` : MOVES[x.id].sides ? `${x.reps} holds, change sides` : x.reps}`;
const DEFAULT_REMIND = { posture: { on: false, at: '09:00' }, workout: { on: false, at: '18:00' }, nudge: { on: false } };

export function createFit({ S, ACTIONS, ensurePose, releaseVision, cameraError }) {
  let d = null; // { answers, checks, plan, log, remind, ai }
  let hasKey = false;
  let care = null; // { care, info }: the connected account, and whether its server can write plans
  let asking = false; // an AI plan is on its way
  let run = null; // the full-screen check or workout in progress
  let arg = '';
  const sfx = new Sfx();
  const voice = (text) => speak(text, 'en', S.settings.voice);

  async function load() {
    if (d) return d;
    const x = await store.get('fit', {});
    d = {
      answers: x.answers || null, checks: Array.isArray(x.checks) ? x.checks : [], plan: x.plan || null, log: Array.isArray(x.log) ? x.log : [],
      remind: Object.fromEntries(Object.entries(DEFAULT_REMIND).map(([k, v]) => [k, { ...v, ...x.remind?.[k] }])),
      ai: { via: 'care', base: AI_HOME, model: DEFAULT_MODEL, careModel: '', agreed: null, ...x.ai },
    };
    hasKey = !!(await store.get('fitKey', ''));
    syncReminders();
    return d;
  }
  async function save() {
    d.checks = d.checks.slice(-KEEP_CHECKS);
    d.log = d.log.slice(-3000);
    await store.set('fit', d);
    syncReminders();
  }
  const last = () => d.checks[d.checks.length - 1] || null;
  const answers = () => ({ ...DEFAULT_ANSWERS, ...d.answers });
  const today = () => d.plan?.week[dayIndex()] || null;
  /** Today's exercises with the sets already done. */
  const todayItems = () => {
    const log = doneOn(d.log);
    return (today()?.items || []).map((x) => ({ ...x, done: log.filter((l) => l.id === x.id).reduce((s, l) => s + l.sets, 0) }));
  };
  const todayDone = () => todayItems().length > 0 && todayItems().every((x) => x.done >= x.sets);

  // ---------- reminders ----------
  const N = () => globalThis.CooldownNative;
  const canRemind = () => IN_APP && !!N()?.setReminders;
  function notesOn() {
    try {
      return JSON.parse(globalThis.CooldownGuard.state()).permissions.notifications;
    } catch {
      return false;
    }
  }
  function reminders() {
    const r = d.remind;
    const list = [];
    const minute = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
    const same = (text) => Array(7).fill(text);
    if (r.posture.on) {
      const c = last();
      const worst = c && findings(c)[0];
      const text = !c ? 'Take your first posture check. It takes a minute.'
        : worst.level === 'ok' ? `Your last score was ${c.score}. Check that you still stand well.`
          : `Last time: ${worst.text.toLowerCase()} (${deg(worst.value)}). See if it changed.`;
      list.push({ id: 'posture', minute: minute(r.posture.at), title: 'Posture check', texts: same(text), done: c ? dayStr(c.at) : '' });
    }
    if (r.workout.on && d.plan) {
      list.push({ id: 'workout', minute: minute(r.workout.at), title: 'Time to move',
        texts: d.plan.week.map((w) => `${w.title}, ${minutesFor(w.items)} min: ${w.items.slice(0, 3).map((x) => MOVES[x.id].name.toLowerCase()).join(', ')}.`), done: todayDone() ? dayStr(Date.now()) : '' });
    }
    if (r.nudge.on) {
      const tips = ['Sit back, and bring your phone up to eye level.', 'Stand up and walk for two minutes.', 'Roll your shoulders back, and look at something far away.', 'Have a glass of water and stretch your arms up.', 'Slide your head back over your shoulders, five times.'];
      for (let i = 0; i < 5; i++) list.push({ id: 'nudge', minute: 660 + i * 120, title: 'Posture break', texts: DAYS.map((_, k) => tips[(i + k) % tips.length]), done: '' });
    }
    return list;
  }
  function syncReminders() {
    if (canRemind()) N().setReminders(JSON.stringify(reminders()));
  }
  ACTIONS.fitRemind = async (btn) => {
    const r = d.remind[btn.dataset.key];
    r.on = btn.checked;
    await save();
    if (r.on && !notesOn()) globalThis.CooldownGuard?.open?.('notifications');
    if (btn.dataset.key === 'workout' && r.on && !d.plan) toast('Make a plan first, so the reminder knows what to say.', 'info');
    draw();
  };

  // ---------- screens ----------
  async function render(a) {
    await load();
    arg = a || '';
    draw();
    if (arg === 'ai' || (arg === 'plan' && !care)) loadCare();
  }
  function draw() {
    const el = $('#fitRoot');
    if (!el) return;
    const tab = TABS.some(([k]) => k === arg) ? arg : null;
    const top = tab != null
      ? `<h1 class="h3 mb-2">Posture coach</h1><nav class="fit-tabs" aria-label="Posture coach">${TABS.map(([k, name]) => `<a href="#/fit${k ? `/${k}` : ''}" class="${k === arg ? 'on' : ''}" ${k === arg ? 'aria-current="page"' : ''}>${name}</a>`).join('')}</nav>`
      : `<a href="#/fit${arg.startsWith('move-') ? '/moves' : '/plan'}" class="back-link"><i class="bi bi-chevron-left" aria-hidden="true"></i> Posture coach</a>`;
    const body = arg === '' ? todayScreen() : arg === 'plan' ? planScreen() : arg === 'progress' ? progressScreen() : arg === 'moves' ? movesScreen()
      : arg === 'setup' ? setupScreen() : arg === 'ai' ? aiScreen() : arg.startsWith('move-') && MOVES[arg.slice(5)] ? moveScreen(arg.slice(5)) : todayScreen();
    el.innerHTML = `${top}${body}`;
    startFigures(el);
  }
  const safety = '<p class="privacy-line"><i class="bi bi-shield-check" aria-hidden="true"></i> General wellbeing advice, not medical care. Stop if something hurts, and see a doctor about pain that stays.</p>';

  // Small looping figures. One timer draws all that are on screen.
  let loop = 0;
  function startFigures(root) {
    cancelAnimationFrame(loop);
    const list = $$('canvas[data-move], canvas[data-check]', root);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now();
    let shown = 0;
    const frame = (now) => {
      if (!root.isConnected || !list.some((c) => c.isConnected)) return;
      loop = requestAnimationFrame(frame);
      if (now - shown < 33) return;
      shown = now;
      for (const c of list) {
        const r = c.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || !r.width) continue;
        if (c.dataset.check) {
          if (!c.dataset.drawn) drawCheck(c, d.checks.find((x) => x.id === c.dataset.check), d.checks.find((x) => x.id === c.dataset.before));
          c.dataset.drawn = 1;
        } else drawMove(c, c.dataset.move, still ? MOVES[c.dataset.move].secs * 0.4 : (now - t0) / 1000);
      }
    };
    if (list.length) loop = requestAnimationFrame(frame);
  }

  /** The figure doing an exercise, sized to the canvas, with the floor and a wall where one is used. */
  function drawMove(c, id, t) {
    sizeCanvas(c);
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    const m = MOVES[id];
    g.clearRect(0, 0, W, H);
    const low = m.floor || ['plank', 'cat_cow'].includes(id);
    const h = m.close ? H * 1.5 : low ? Math.min(W * 0.78, H * 1.15) : Math.min(H * 0.8, W * 1.05);
    const y = m.close ? H * 1.6 : H * 0.9; // close: head to waist
    const x = low ? (id === 'plank' ? W * 0.5 : id === 'glute_bridge' ? W * 0.56 : W * 0.46) : W * 0.5;
    g.strokeStyle = 'rgba(183,200,208,.28)';
    g.lineWidth = Math.max(1.5, H / 110);
    if (!m.close) {
      g.beginPath();
      g.moveTo(W * 0.06, y + h * 0.02);
      g.lineTo(W * 0.94, y + h * 0.02);
      g.stroke();
    }
    if (m.wall === 'front' || id === 'chest_stretch') {
      const wx = x + h * (id === 'chest_stretch' ? 0.2 : 0.43);
      g.beginPath();
      g.moveTo(wx, H * 0.05);
      g.lineTo(wx, y + h * 0.02);
      g.stroke();
    } else if (m.wall === 'back') {
      g.fillStyle = 'rgba(183,200,208,.07)';
      g.fillRect(W * 0.1, H * 0.04, W * 0.8, y + h * 0.02 - H * 0.04);
    }
    drawFigure(g, demoPose(id, t), { x, y, h });
  }

  /** The player's own measured posture, front and side, next to a straight dashed line. before is drawn faint behind. */
  function drawCheck(c, check, before) {
    if (!check) return;
    sizeCanvas(c);
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);
    const poses = (k) => {
      const v = k.values;
      const x = v.hipShift || 0;
      return [
        { ...FRONT, t: v.sway || 0, n: 0, st: (v.shoulders || 0) + (v.sway || 0), et: v.head || 0 },
        { ...SIDE, t: v.trunk || 0, n: v.headFwd || 0, lL: [-x, -x], lR: [-x, -x] },
      ];
    };
    const worst = findings(check)[0];
    const at = { headFwd: 'ear', trunk: 'sh', hipShift: 'hip', shoulders: check.values.shoulders > 0 ? 'shL' : 'shR', head: 'ear', sway: 'sh' }[worst?.key];
    [['Front', 0.27], ['Side', 0.73]].forEach(([name, k], i) => {
      const o = { x: W * k, y: H * 0.88, h: H * 0.84 };
      g.save();
      if (!i) { // the front view as a mirror shows it, like the camera picture: their left on the left
        g.translate(2 * o.x, 0);
        g.scale(-1, 1);
      }
      const measured = Object.keys(check.values).some((m) => MEASURES[m].view === (i ? 'side' : 'front'));
      if (measured) {
        if (before && Object.keys(before.values).some((m) => MEASURES[m].view === (i ? 'side' : 'front'))) {
          g.save();
          g.globalAlpha = 0.22;
          drawFigure(g, poses(before)[i], { ...o, color: '#eef3f5', far: '#8fa3ad' });
          g.restore();
        }
        const here = worst && worst.level !== 'ok' && MEASURES[worst.key].view === (i ? 'side' : 'front');
        drawFigure(g, poses(check)[i], { ...o, mark: here ? { at, color: TONE[worst.level] } : null });
        drawFigure(g, i ? SIDE : FRONT, { ...o, color: 'rgba(255,255,255,.85)', ghost: true });
      }
      g.restore();
      g.fillStyle = '#b7c8d0';
      g.font = `500 ${Math.round(H * 0.055)}px Rubik, system-ui, sans-serif`;
      g.textAlign = 'center';
      g.fillText(measured ? name : `${name}: not seen`, W * k, H * 0.975);
    });
  }

  // ---------- today ----------
  function todayScreen() {
    const c = last();
    const fresh = c && dayStr(c.at) === dayStr(Date.now());
    const streak = fitStreak(d.checks, d.log);
    return `
      ${c ? checkCard(c, fresh) : `<div class="card fit-hero"><div class="card-body text-center">
        <canvas class="fit-fig" data-move="side_bend" role="img" aria-label="A figure bending from side to side"></canvas>
        <h2 class="h4 mb-1">See how you stand</h2>
        <p class="text-secondary">Prop up the phone and step back. In about a minute it measures your head, shoulders and back. The pictures are never saved.</p>
        <button type="button" class="btn btn-primary btn-lg w-100" data-action="fitCheck"><i class="bi bi-person-bounding-box" aria-hidden="true"></i> Check my posture</button>
      </div></div>`}
      ${todayCard()}
      ${streak > 1 ? `<p class="text-center mt-3 mb-0"><i class="bi bi-fire text-info" aria-hidden="true"></i> <b>${streak} days in a row.</b> Keep it going.</p>` : ''}
      ${remindCard()}
      ${safety}`;
  }

  function checkCard(c, fresh) {
    const prev = previousDay(d.checks, c.at);
    const list = findings(c).filter((f) => f.level !== 'ok').slice(0, 3);
    return `<div class="card fit-hero"><div class="card-body">
      <div class="d-flex justify-content-between align-items-center">
        <div><div class="eyebrow">${fresh ? 'Today' : esc(fmtDate(c.at, { weekday: 'short', day: 'numeric', month: 'short' }))}${c.simulated ? ' · simulated' : ''}</div>
          <h2 class="h4 mb-0">${scoreWord(c.score)}</h2></div>
        ${ring(c.score, { size: 72, stroke: 8, color: scoreTone(c.score), label: 'Posture score' })}
      </div>
      <canvas class="fit-fig fit-mine" data-check="${esc(c.id)}" role="img" aria-label="Your posture from the front and the side: ${esc(findings(c).map((f) => f.text).join('. '))}"></canvas>
      ${changeLine(c, prev)}
      ${list.length ? `<ul class="fit-finds">${list.map(findRow).join('')}</ul>` : '<p class="mb-2">Everything it measured was straight. Keep doing what you do.</p>'}
      <button type="button" class="btn ${fresh ? 'btn-outline-info' : 'btn-primary'} btn-lg w-100" data-action="fitCheck"><i class="bi bi-person-bounding-box" aria-hidden="true"></i> ${fresh ? 'Check again' : 'Today’s posture check'}</button>
    </div></div>`;
  }
  const findRow = (f) => `<li><span class="dot" style="background:${TONE[f.level]}"></span><span><b>${esc(f.text)}</b> <span class="text-secondary">${deg(f.value)}</span><small>${esc(f.why)}</small></span></li>`;

  function changeLine(c, prev) {
    if (!prev) return '<p class="small text-secondary mb-2">Check again tomorrow to see the change from day to day.</p>';
    const moved = compare(c, prev).filter((x) => x.kind !== 'same').sort((a, b) => a.delta - b.delta);
    const since = dayStr(prev.at) === dayStr(c.at - 864e5) ? (dayStr(c.at) === dayStr(Date.now()) ? 'yesterday' : 'the day before') : fmtDate(prev.at, { day: 'numeric', month: 'short' });
    const s = c.score - prev.score;
    const chip = `<span class="fit-chip" style="--t:${s > 2 ? TONE.ok : s < -2 ? TONE.clear : '#b7c8d0'}">${s > 0 ? '+' : s < 0 ? '−' : '±'}${Math.abs(s)} points</span>`;
    const words = moved.length
      ? moved.slice(0, 2).map((x) => `${x.name.toLowerCase()} ${Math.abs(Math.round(x.delta))}° ${x.kind === 'better' ? 'straighter' : 'further off'}`).join(', ')
      : 'about the same';
    return `<p class="mb-2">${chip} <span class="small">Since ${since}: ${esc(words)}.</span></p>`;
  }

  function todayCard() {
    if (!d.plan) {
      return `<h2 class="section-title">Your plan</h2><div class="card"><div class="card-body">
        <h3 class="h5">Get a week that fits you</h3>
        <p class="text-secondary mb-3">Tell the coach your goal, how much time you have and what you eat. You get exercises for your posture and food ideas, from an AI model or made on this phone.</p>
        <a href="#/fit/setup" class="btn btn-primary w-100">Make my plan</a></div></div>`;
    }
    const w = today();
    const items = todayItems();
    const left = items.filter((x) => x.done < x.sets);
    return `<h2 class="section-title">Today · ${esc(w.title)}</h2>
      <div class="card"><div class="card-body">
        <ul class="fit-list">${items.map((x) => `<li class="${x.done >= x.sets ? 'done' : ''}"><a href="#/fit/move-${x.id}"><i class="bi ${x.done >= x.sets ? 'bi-check-circle-fill' : 'bi-circle'}" aria-hidden="true"></i>
          <span><b>${esc(MOVES[x.id].name)}</b><small>${esc(MOVES[x.id].part)}</small></span><span class="amt">${x.done && x.done < x.sets ? `${x.done} of ${x.sets} sets` : amountText(x)}</span></a></li>`).join('')}</ul>
        ${left.length ? `<button type="button" class="btn btn-primary btn-lg w-100" data-action="fitWorkout"><i class="bi bi-play-fill" aria-hidden="true"></i> ${left.length < items.length || left.some((x) => x.done) ? 'Carry on' : 'Start'} · ${minutesFor(left)} min</button>`
    : '<p class="text-success text-center mb-0"><i class="bi bi-check-circle-fill" aria-hidden="true"></i> Done for today. Well done.</p>'}
      </div></div>
      <div class="card mt-2"><div class="card-body"><div class="eyebrow">Food for today</div>
        <ul class="fit-food">${d.plan.food.meals.map((m) => `<li><b>${esc(m.meal)}</b><span>${esc(m.options[dayIndex() % m.options.length])}</span></li>`).join('')}</ul>
        <a href="#/fit/plan" class="small">More food ideas <i class="bi bi-chevron-right" aria-hidden="true"></i></a></div></div>`;
  }

  function remindCard() {
    const row = (key, title, sub, time) => `<div class="fit-remind"><div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" id="fr-${key}" data-change="fitRemind" data-key="${key}" ${d.remind[key].on ? 'checked' : ''}></div>
      <label for="fr-${key}"><b>${title}</b><small>${sub}</small></label>${time ? `<input type="time" class="form-control form-control-sm" aria-label="Time for ${title}" data-change="fitRemindAt" data-key="${key}" value="${esc(d.remind[key].at)}">` : ''}</div>`;
    const any = Object.values(d.remind).some((x) => x.on);
    return `<h2 class="section-title">Reminders</h2><div class="card"><div class="card-body">
      ${canRemind() ? `${row('posture', 'Posture check', 'Once a day, unless you have done it', true)}
        ${row('workout', 'Exercise', 'What today’s session is, unless it is done', true)}
        ${row('nudge', 'Posture breaks', 'Every 2 hours from 11 am to 7 pm')}
        ${any && !notesOn() ? '<button type="button" class="btn btn-outline-info btn-sm w-100 mt-2" data-action="fitNotes"><i class="bi bi-bell" aria-hidden="true"></i> Allow notifications, so they can show</button>' : ''}`
    : '<p class="small text-secondary mb-0">Daily reminders work in the Cooldown Android app.</p>'}</div></div>`;
  }
  ACTIONS.fitNotes = () => globalThis.CooldownGuard?.open?.('notifications');
  ACTIONS.fitRemindAt = async (el) => {
    if (!/^\d\d:\d\d$/.test(el.value)) return;
    d.remind[el.dataset.key].at = el.value;
    d.remind[el.dataset.key].on = true;
    await save();
    draw();
  };

  // ---------- the plan ----------
  function planScreen() {
    const p = d.plan;
    if (!p) return asking ? `<div class="card"><div class="card-body">${askButtons()}</div></div>` : todayCard();
    const now = dayIndex();
    const newer = last() && p.checkId !== last().id;
    return `
      <div class="card fit-hero"><div class="card-body">
        <div class="eyebrow">${p.by === 'ai' ? `<i class="bi bi-stars" aria-hidden="true"></i> Written by AI · ${esc(p.model || '')}` : 'Made on this phone'} · ${esc(fmtDate(p.at, { day: 'numeric', month: 'short' }))}</div>
        <p class="mt-1 mb-2">${esc(p.summary)}</p>
        ${newer ? '<p class="small text-info mb-2"><i class="bi bi-info-circle" aria-hidden="true"></i> You have a newer posture check. Update the plan to use it.</p>' : ''}
        ${askButtons()}
      </div></div>
      <h2 class="section-title">Your week</h2>
      <div class="list-group fit-week">${p.week.map((w, i) => `<details class="list-group-item" ${i === now ? 'open' : ''}><summary><span class="d ${i === now ? 'on' : ''}">${DAYS[i].slice(0, 3)}</span><span class="flex-fill"><b>${esc(w.title)}</b></span><span class="small text-secondary">${minutesFor(w.items)} min</span></summary>
        <ul class="fit-list mt-2 mb-0">${w.items.map((x) => `<li><a href="#/fit/move-${x.id}"><i class="bi bi-dot" aria-hidden="true"></i><span><b>${esc(MOVES[x.id].name)}</b></span><span class="amt">${amountText(x)}</span></a></li>`).join('')}</ul></details>`).join('')}</div>
      <h2 class="section-title">What to eat</h2>
      <div class="card"><div class="card-body"><p>${esc(p.food.idea)}</p>
        ${p.food.meals.map((m) => `<div class="fit-meal"><b>${esc(m.meal)}</b><ul>${m.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>`).join('')}
        <div class="row g-2 mt-1"><div class="col-6"><div class="eyebrow">More of</div><ul class="fit-dots">${p.food.more.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
          <div class="col-6"><div class="eyebrow">Less of</div><ul class="fit-dots">${p.food.less.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>
        <p class="small text-secondary mb-0 mt-2">Fits: ${esc(FOODS[answers().food].toLowerCase())}${answers().avoid.length ? `, without ${esc(answers().avoid.map((x) => AVOIDS[x].toLowerCase()).join(', '))}` : ''}. Always check the label if you have an allergy.</p></div></div>
      <h2 class="section-title">Daily habits</h2>
      <div class="card"><div class="card-body"><ul class="fit-dots mb-0">${p.habits.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>
      <a href="#/fit/setup" class="btn btn-outline-secondary w-100 mt-3">Change my answers</a>
      ${safety}`;
  }

  /** Where an AI plan would come from right now: { via, ready, where, model } */
  function aiWay() {
    if (d.ai.via === 'key') return { via: 'key', ready: hasKey, where: (cleanBase(d.ai.base) || '').replace(/^https:\/\//, '').split('/')[0], model: d.ai.model };
    const info = care?.info;
    return { via: 'care', ready: !!info?.enabled, where: 'your Cooldown Care server and its AI service', model: info?.models.includes(d.ai.careModel) ? d.ai.careModel : info?.models[0] || '' };
  }
  const modelName = (id) => COACH_MODELS.find((m) => m.id === id)?.name || id;

  function askButtons() {
    if (asking) return `<div class="fit-wait" role="status"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span> ${esc(modelName(aiWay().model))} is writing your week. This can take a minute.</div>`;
    const w = aiWay();
    const teen = answers().age === 'teen';
    return `<div class="d-grid gap-2">
      ${teen ? '<p class="small text-secondary mb-0">AI plans are for adults, so this phone makes yours itself.</p>'
    : w.ready ? `<button type="button" class="btn btn-primary" data-action="fitAsk"><i class="bi bi-stars" aria-hidden="true"></i> ${d.plan?.by === 'ai' ? 'Update with AI' : 'Ask AI for my plan'}</button>
          <a href="#/fit/ai" class="small text-center">Model: ${esc(modelName(w.model))} · change</a>`
      : '<a href="#/fit/ai" class="btn btn-primary"><i class="bi bi-stars" aria-hidden="true"></i> Set up AI plans</a>'}
      <button type="button" class="btn btn-outline-info" data-action="fitOwnPlan">${d.plan ? 'Remake on this phone' : 'Make it on this phone'}</button></div>`;
  }

  async function usePlan(p) {
    d.plan = p;
    await save();
    if (location.hash !== '#/fit/plan') location.hash = '#/fit/plan';
    else draw();
    window.scrollTo(0, 0);
  }
  ACTIONS.fitOwnPlan = async () => {
    await usePlan(buildPlan(answers(), last()));
    toast('Your week is ready.', 'ok');
  };

  async function agree(w, facts) {
    if (d.ai.agreed === w.via) return true;
    const ok = await confirmDialog({
      title: 'Send these numbers to an AI?',
      body: `<p>To write your plan, your posture angles and the answers you picked go to <b>${esc(w.where)}</b> and the AI model <b>${esc(modelName(w.model))}</b>.</p>
        <p><b>Not sent:</b> camera pictures, your name, your email, or which health box you ticked.</p>
        <details><summary>See exactly what is sent</summary><pre class="fit-json">${esc(JSON.stringify(facts, null, 1))}</pre></details>`,
      ok: 'Send and make my plan', cancel: 'Not now',
    });
    if (ok) {
      d.ai.agreed = w.via;
      await save();
    }
    return ok;
  }
  ACTIONS.fitAsk = async () => {
    if (asking || answers().age === 'teen') return;
    const w = aiWay();
    if (!w.ready) return void (location.hash = '#/fit/ai');
    const a = answers();
    const check = last();
    const facts = coachFacts(a, d.checks, d.log);
    if (!(await agree(w, facts))) return;
    asking = true;
    if (arg !== 'plan') location.hash = '#/fit/plan';
    draw();
    try {
      const got = w.via === 'key' ? { plan: await askWithKey({ base: d.ai.base, key: await store.get('fitKey', ''), model: w.model }, facts), model: w.model } : await askCare(care.care, facts, w.model);
      const p = cleanPlan(got.plan, a, check);
      if (!p) throw new AiError('The AI’s plan did not fit what this app can show. Try again, or pick another model.');
      asking = false;
      p.model = modelName(got.model);
      await usePlan(p);
      toast(p.dropped ? `Your AI plan is ready. ${p.dropped} ${p.dropped === 1 ? 'idea' : 'ideas'} that did not fit you ${p.dropped === 1 ? 'was' : 'were'} left out.` : 'Your AI plan is ready.', 'ok');
    } catch (err) {
      asking = false;
      if (!(err instanceof AiError)) console.error(err);
      const own = !d.plan;
      if (own) {
        d.plan = buildPlan(a, check);
        await save();
      }
      draw();
      toast(`${err instanceof AiError ? err.message : 'Something went wrong while asking the AI.'}${own ? ' Here is a plan made on this phone.' : ' Your plan has not changed.'}`, 'warn');
    }
  };

  // ---------- the questions ----------
  function setupScreen() {
    const a = answers();
    const pick = (name, map, cols = '') => `<div class="fit-picks ${cols}">${Object.entries(map).map(([k, v]) => `<label><input type="radio" name="${name}" value="${k}" ${String(a[name]) === k ? 'checked' : ''}><span>${esc(v)}</span></label>`).join('')}</div>`;
    const many = (name, map) => `<div class="fit-picks">${Object.entries(map).map(([k, v]) => `<label><input type="checkbox" name="${name}" value="${k}" ${a[name].includes(k) ? 'checked' : ''}><span>${esc(v)}</span></label>`).join('')}</div>`;
    const q = (text, html) => `<fieldset class="fit-q"><legend>${text}</legend>${html}</fieldset>`;
    return `<h1 class="h3">About you</h1>
      <form id="fitForm"><div class="card"><div class="card-body">
        ${q('What do you want most?', pick('goal', GOALS))}
        ${q('Your age', pick('age', AGES))}
        ${q('How often do you exercise now?', pick('level', LEVELS))}
        ${q('Training days a week', pick('days', { 2: '2', 3: '3', 4: '4', 5: '5', 6: '6' }, 'small'))}
        ${q('Time for each session', pick('minutes', { 10: '10 min', 15: '15 min', 20: '20 min', 30: '30 min' }, 'small'))}
        ${q('What do you eat?', pick('food', FOODS))}
        ${q('Anything to leave out?', many('avoid', AVOIDS))}
        ${q('Where does it hurt, if anywhere?', many('pain', PAINS))}
        ${q('Do any of these apply to you?', many('careful', CAREFUL))}
        <p class="small text-secondary mb-0" id="fitCare" ${a.careful.length ? '' : 'hidden'}><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> Ask your doctor before you start. Your plan will have only gentle exercises.</p>
      </div></div>
      <div class="mt-3" id="fitMake">${askButtons()}</div></form>${safety}`;
  }
  function readForm() {
    const f = new FormData($('#fitForm'));
    const goal = f.get('goal');
    d.answers = {
      goal: f.get('age') === 'teen' && goal === 'weight' ? 'stamina' : goal, // no weight goal for someone still growing
      age: f.get('age'), level: f.get('level'), days: Number(f.get('days')), minutes: Number(f.get('minutes')), food: f.get('food'),
      avoid: f.getAll('avoid'), pain: f.getAll('pain'), careful: f.getAll('careful'),
    };
  }
  async function formChanged() {
    readForm();
    $('#fitCare').hidden = !d.answers.careful.length;
    $('#fitMake').innerHTML = askButtons();
    await save();
  }

  // ---------- AI settings ----------
  async function loadCare() {
    const c = await store.get('care', null);
    care = { care: c, info: null, error: '' };
    if (c) {
      try {
        care.info = await careApi.coach(c);
      } catch (err) {
        care.error = err.status === 404 ? 'That server is an older version without AI plans.' : 'The server could not be reached just now.';
      }
    }
    if (['ai', 'plan', 'setup'].includes(arg) && !run) draw();
  }
  function aiScreen() {
    const { via } = d.ai;
    const known = COACH_MODELS.some((m) => m.id === d.ai.model);
    const c = care;
    const careSays = !c ? 'Looking…' : !c.care ? 'This phone is not connected to an account yet.' : c.info?.enabled ? 'Ready. The key stays on the server, not on this phone.' : c.info ? 'Your server has no AI key yet. Its owner can add one.' : c.error;
    const option = (k, title, sub) => `<label class="fit-way ${via === k ? 'on' : ''}"><input type="radio" name="fitVia" value="${k}" data-change="fitVia" ${via === k ? 'checked' : ''}><span><b>${title}</b><small>${sub}</small></span></label>`;
    const models = (list, value, change) => `<select class="form-select" id="fitModel" data-change="${change}">${list.map((m) => `<option value="${esc(m.id)}" ${m.id === value ? 'selected' : ''}>${esc(m.name)}${m.note ? ` · ${esc(m.note)}` : ''}${m.cost === 'high' ? ' · uses credits fast' : m.cost === 'medium' ? ' · costs more' : ''}</option>`).join('')}${change === 'fitModelKey' ? `<option value="" ${known ? '' : 'selected'}>Another model…</option>` : ''}</select>`;
    return `<h1 class="h3">AI for your plan</h1>
      <p class="text-secondary">An AI model turns your posture numbers and answers into a week of exercise and food ideas. The app checks every line before it shows it.</p>
      <div class="d-grid gap-2 mb-3">
        ${option('care', 'My Cooldown Care account', esc(careSays))}
        ${option('key', 'My own API key', hasKey ? 'A key is saved on this phone, encrypted.' : 'For any AI service that speaks the Anthropic Messages format, like the Reskilll credits gateway.')}
      </div>
      ${via === 'care' ? `<div class="card"><div class="card-body">
        ${!c?.care ? '<a href="#/account" class="btn btn-primary w-100">Connect my account</a>' : c.info?.enabled ? `<label class="form-label" for="fitModel">Model</label>${models(c.info.models.map((id) => COACH_MODELS.find((m) => m.id === id) || { id, name: id }), aiWay().model, 'fitModelCare')}`
    : '<button type="button" class="btn btn-outline-info w-100" data-action="fitCareAgain">Look again</button>'}</div></div>`
    : `<div class="card"><div class="card-body">
        <label class="form-label" for="fitModel">Model</label>${models(COACH_MODELS, d.ai.model, 'fitModelKey')}
        ${known ? '' : `<label class="form-label mt-2" for="fitOther">Model name, as the service writes it</label><input class="form-control" id="fitOther" data-change="fitModelOther" value="${esc(d.ai.model)}" placeholder="maker/model" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="80">`}
        <label class="form-label mt-3" for="fitBase">Service address</label>
        <input class="form-control" id="fitBase" data-change="fitBase" value="${esc(d.ai.base)}" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200">
        <label class="form-label mt-3" for="fitKey">API key</label>
        ${hasKey ? '<div class="d-flex gap-2 align-items-center"><span class="flex-fill text-success"><i class="bi bi-lock-fill" aria-hidden="true"></i> Saved</span><button type="button" class="btn btn-outline-danger btn-sm" data-action="fitKeyRemove">Remove</button></div>'
    : '<input class="form-control" id="fitKey" type="password" autocomplete="off" maxlength="300" placeholder="Paste your key"><button type="button" class="btn btn-primary w-100 mt-2" data-action="fitKeySave">Save the key</button>'}
        <p class="small text-secondary mt-2 mb-0">The key is kept encrypted on this phone, is left out of data exports, and is sent only to the address above. A plan costs well under one US cent with most models.</p>
      </div></div>`}
      ${aiWay().ready && answers().age !== 'teen' ? `<button type="button" class="btn btn-primary btn-lg w-100 mt-3" data-action="fitAsk" ${asking ? 'disabled' : ''}><i class="bi bi-stars" aria-hidden="true"></i> Ask AI for my plan</button>` : ''}
      ${safety}`;
  }
  ACTIONS.fitVia = async (el) => {
    d.ai.via = el.value;
    await save();
    draw();
  };
  ACTIONS.fitModelCare = async (el) => {
    d.ai.careModel = el.value;
    await save();
  };
  ACTIONS.fitModelKey = async (el) => {
    d.ai.model = el.value;
    await save();
    draw();
    if (!el.value) $('#fitOther')?.focus();
  };
  ACTIONS.fitModelOther = async (el) => {
    const v = el.value.trim();
    if (!/^[\w./:@-]{2,80}$/.test(v)) return void toast('That does not look like a model name.', 'warn');
    d.ai.model = v;
    await save();
  };
  ACTIONS.fitBase = async (el) => {
    const b = cleanBase(el.value);
    if (!b) {
      toast('The address must start with https://.', 'warn');
      el.value = d.ai.base;
      return;
    }
    if (b !== d.ai.base) d.ai.agreed = null; // a new place to send to: ask again
    d.ai.base = b;
    el.value = b;
    await save();
  };
  ACTIONS.fitKeySave = async () => {
    const key = $('#fitKey').value.replace(/\s/g, '');
    if (!/^[\w.~+/=-]{8,300}$/.test(key)) return void toast('That does not look like an API key.', 'warn');
    await store.set('fitKey', key);
    hasKey = true;
    draw();
    toast('Key saved on this phone.', 'ok');
  };
  ACTIONS.fitKeyRemove = async () => {
    await store.set('fitKey', '');
    hasKey = false;
    draw();
    toast('Key removed.', 'ok');
  };
  ACTIONS.fitCareAgain = () => {
    care = null;
    draw();
    loadCare();
  };

  // ---------- progress ----------
  function progressScreen() {
    const days = daily(d.checks);
    const c = days[days.length - 1];
    const first = days[0];
    const week = [...Array(7)].map((_, i) => Date.now() - (6 - i) * 864e5);
    const did = week.map((t) => ({ t, check: d.checks.some((x) => dayStr(x.at) === dayStr(t)), sets: doneOn(d.log, t).reduce((s, x) => s + x.sets, 0) }));
    const rows = c ? findings(c) : [];
    const diff = Object.fromEntries((days.length > 1 ? compare(c, first) : []).map((x) => [x.key, x]));
    return `
      <div class="card"><div class="card-body"><div class="eyebrow">Last 7 days</div>
        <div class="fit-days">${did.map((x) => `<div class="${x.sets ? 'on' : ''} ${dayStr(x.t) === dayStr(Date.now()) ? 'today' : ''}" aria-label="${esc(fmtDate(x.t, { weekday: 'long' }))}: ${x.sets} sets${x.check ? ', posture checked' : ''}"><span>${esc(fmtDate(x.t, { weekday: 'short' }))}</span><b>${x.sets || '–'}</b><i class="bi ${x.check ? 'bi-person-check-fill' : 'bi-dash'}" aria-hidden="true"></i></div>`).join('')}</div>
        <p class="small text-secondary mb-0">Sets done each day, and <i class="bi bi-person-check-fill" aria-hidden="true"></i> a posture check.${fitStreak(d.checks, d.log) > 1 ? ` ${fitStreak(d.checks, d.log)} days in a row.` : ''}</p></div></div>
      ${c ? `<h2 class="section-title">Posture score, day by day</h2>
      <div class="card"><div class="card-body">${spark(days.slice(-30).map((x) => x.score), { label: 'Posture score by day', empty: 'Check on two different days to see the line move.' })}
        ${days.length > 1 ? `<div class="d-flex justify-content-between small text-secondary"><span>${esc(fmtDate(days.slice(-30)[0].at, { day: 'numeric', month: 'short' }))}: ${days.slice(-30)[0].score}</span><span>${esc(fmtDate(c.at, { day: 'numeric', month: 'short' }))}: ${c.score}</span></div>` : ''}</div></div>
      <h2 class="section-title">${days.length > 1 ? 'Then and now' : 'What was measured'}</h2>
      <div class="card"><div class="card-body">
        <canvas class="fit-fig fit-mine" data-check="${esc(c.id)}" ${days.length > 1 ? `data-before="${esc(first.id)}"` : ''} role="img" aria-label="Your posture now${days.length > 1 ? ', over your first check' : ''}"></canvas>
        ${days.length > 1 ? `<p class="small text-secondary text-center">Bright: now. Faint: ${esc(fmtDate(first.at, { day: 'numeric', month: 'short' }))}. Dashed: straight.</p>` : ''}
        <table class="table tbl mb-0"><thead><tr><th scope="col">Measure</th>${days.length > 1 ? '<th scope="col">First</th>' : ''}<th scope="col">Now</th><th scope="col"></th></tr></thead><tbody>
        ${rows.map((f) => `<tr><th scope="row">${esc(f.name)}</th>${days.length > 1 ? `<td>${first.values[f.key] == null ? '–' : deg(first.values[f.key])}</td>` : ''}<td><b>${deg(f.value)}</b></td><td class="small" style="color:${days.length > 1 && diff[f.key] ? { better: TONE.ok, worse: TONE.clear, same: '#b7c8d0' }[diff[f.key].kind] : TONE[f.level]}">${days.length > 1 && diff[f.key] ? { better: 'Straighter', worse: 'Further off', same: 'Same' }[diff[f.key].kind] : WORD[f.level]}</td></tr>`).join('')}</tbody></table>
        <p class="small text-secondary mt-2 mb-0">0° is straight. Two checks can differ by about ${NOISE_DEG}° just from how you stood, so smaller changes count as the same.${c.simulated ? ' These are simulated signals.' : ''}</p></div></div>
      <button type="button" class="btn btn-outline-danger btn-sm w-100 mt-3" data-action="fitClear">Delete my posture history</button>`
    : '<div class="card mt-3"><div class="card-body text-center"><p>Take a posture check each day to see your change here.</p><button type="button" class="btn btn-primary w-100" data-action="fitCheck">Check my posture</button></div></div>'}
      ${safety}`;
  }
  ACTIONS.fitClear = async () => {
    if (!(await confirmDialog({ title: 'Delete your posture history?', body: `This deletes ${d.checks.length} posture checks and ${d.log.length} exercise records from this phone. Your plan stays. It can’t be undone.`, ok: 'Delete', danger: true }))) return;
    d.checks = [];
    d.log = [];
    await save();
    draw();
  };

  // ---------- exercises ----------
  const CAM_TAG = '<span class="fit-tag cam"><i class="bi bi-camera-video" aria-hidden="true"></i> Camera coaches you</span>';
  const where = (m) => (m.close ? 'Phone about 1 metre away, so it sees you from your head to your hips.' : m.floor ? 'Phone low down, at your side, so it sees your whole body.' : 'Phone at waist height, about 2 metres away, so it sees your whole body.');
  const movesScreen = () => `<p class="text-secondary">The camera watches every exercise. It tells you what to fix, and counts only the ones you do right.</p>
    <div class="fit-grid">${MOVE_IDS.map((id) => `<a href="#/fit/move-${id}" class="card card-link"><canvas class="fit-fig small" data-move="${id}" aria-hidden="true"></canvas><div class="card-body"><b>${esc(MOVES[id].name)}</b><small>${esc(MOVES[id].part)}</small>${CAM_TAG}</div></a>`).join('')}</div>${safety}`;
  function moveScreen(id) {
    const m = MOVES[id];
    return `<h1 class="h3 mb-1">${esc(m.name)}</h1><p class="text-secondary mb-2">${esc(m.why)}</p>
      <div class="card"><canvas class="fit-fig big" data-move="${id}" role="img" aria-label="A figure doing ${esc(m.name.toLowerCase())}"></canvas></div>
      <ol class="guide-steps mt-3">${m.steps.map((s) => `<li><span>${esc(s)}</span></li>`).join('')}</ol>
      <p class="fit-where"><i class="bi bi-phone" aria-hidden="true"></i><span>${where(m)}</span></p>
      <h2 class="section-title">What the camera checks</h2>
      <ul class="fit-checks">${[...FORM[id].faults, ...(FORM[id].miss || [])].map((f) => `<li>${esc(f.say)}</li>`).join('')}</ul>
      <button type="button" class="btn btn-primary btn-lg w-100" data-action="fitMove" data-id="${id}"><i class="bi bi-play-fill" aria-hidden="true"></i> Try it now</button>${safety}`;
  }

  // ---------- the full-screen view ----------
  const V = (sel) => $(`#fitView ${sel}`);
  function openView(title) {
    sfx.on = S.settings.sfx !== false;
    sfx.unlock();
    $('#fitView').hidden = false;
    document.body.classList.add('overlay-open');
    V('.fit-title').textContent = title;
    V('.fit-stage').innerHTML = '';
    V('.fit-steps').innerHTML = '';
    const ctl = new AbortController();
    run = { ctl, signal: ctl.signal, off: [], g: null };
    const motion = (e) => {
      const r = rollOf(e.accelerationIncludingGravity);
      if (r != null && run) run.roll = run.roll == null ? r : run.roll + 0.1 * (r - run.roll);
    };
    window.addEventListener('devicemotion', motion);
    run.off.push(() => window.removeEventListener('devicemotion', motion));
    keepAwake().then((w) => (run ? run.off.push(() => w?.release?.()) : w?.release?.()));
    return run;
  }
  function closeView() {
    if (!run) return;
    const r = run;
    run = null;
    r.ctl.abort();
    r.off.forEach((f) => f());
    releaseVision();
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* voice is optional */
    }
    $('#fitView').hidden = true;
    V('.fit-stage').innerHTML = '';
    document.body.classList.remove('overlay-open');
    draw();
  }
  ACTIONS.fitQuit = () => {
    if (run?.unsaved) toast('Saved what you finished.', 'ok');
    closeView();
  };
  /** Shows a panel with buttons and waits for one: resolves with its data-fit value. */
  function panel(html, { speakText } = {}) {
    V('.fit-stage').innerHTML = `<div class="fit-panel">${html}</div>`;
    startFigures(V('.fit-stage'));
    if (speakText) voice(speakText);
    return new Promise((resolve, reject) => {
      V('.fit-panel').addEventListener('click', (e) => {
        const b = e.target.closest('[data-fit]');
        if (b) resolve(b.dataset.fit);
      });
      run.signal.addEventListener('abort', () => reject(Object.assign(new Error('closed'), { name: 'AbortError' })), { once: true });
    });
  }

  /** Starts the camera behind a live picture; returns { onBody, done }. look(body) is told each reading. */
  async function camera(status) {
    const v = await ensurePose(status);
    if (!run) {
      releaseVision();
      throw Object.assign(new Error('closed'), { name: 'AbortError' });
    }
    run.pose = v;
    return v;
  }
  function live(v, opts, look) {
    V('.fit-stage').innerHTML = `<canvas class="fit-cam"></canvas><div class="fit-say" aria-live="polite"></div><div class="fit-pip" hidden><canvas></canvas></div><div class="fit-foot"></div>`;
    const c = V('.fit-cam');
    let raf = 0;
    let body = null;
    const off = v.on((s) => {
      body = s.lm ? toBody(s.lm, s.vw, s.vh, v.simulated ? 0 : run?.roll || 0) : null;
      look(body, s.t);
    });
    const frame = () => {
      raf = requestAnimationFrame(frame);
      sizeCanvas(c);
      v.drawPreview(c, opts);
    };
    frame();
    const stop = () => {
      off();
      cancelAnimationFrame(raf);
    };
    run.off.push(stop);
    return stop;
  }
  let said = { text: '', at: 0 };
  /** Puts an instruction on screen, and says it once, then again if it stands for a while. */
  function tell(text, { tone = '', loud = true, again = 7000 } = {}) {
    const el = V('.fit-say');
    if (el && el.textContent !== text) {
      el.textContent = text;
      el.dataset.tone = tone;
    }
    const now = performance.now();
    if (loud && text && (text !== said.text || now - said.at > again)) {
      said = { text, at: now };
      voice(text);
    }
  }

  // With "simulated signals" on, the app watches a drawn figure. Nobody should train that way without knowing it.
  const simNote = () => (S.settings.simulate ? '<div class="alert alert-warning"><b>Simulated signals are on.</b> The app would watch a drawn figure, not you.<button type="button" class="btn btn-warning w-100 mt-2" data-fit="real"><i class="bi bi-camera-video" aria-hidden="true"></i> Use my camera</button></div>' : '');
  async function realCamera(pick) {
    if (pick !== 'real') return;
    S.settings.simulate = false;
    await store.set('settings', S.settings);
    $('#simBadge').hidden = true;
  }

  // ---------- the posture check ----------
  ACTIONS.fitCheck = async () => {
    if (run) return;
    openView('Posture check');
    const me = run;
    try {
      const ready = await panel(`<div class="fit-scene" aria-hidden="true"><i class="bi bi-phone"></i><span></span><i class="bi bi-person-standing"></i></div>
        <h2 class="h4">Set up in four steps</h2>
        <ol class="guide-steps"><li><span>Stand the phone upright on a table or shelf, about waist to chest high, with the screen facing you.</span></li>
          <li><span>Step back about 2 metres, until your whole body is in the picture.</span></li>
          <li><span>Wear something close-fitting, and stand the way you normally do. Don’t pose.</span></li>
          <li><span>Listen: it tells you when to face the phone and when to turn sideways.</span></li></ol>
        ${simNote()}<button type="button" class="btn ${S.settings.simulate ? 'btn-outline-secondary' : 'btn-primary'} btn-lg w-100" data-fit="go">${S.settings.simulate ? 'Start the simulation' : 'I’m ready'}</button>
        <p class="small text-secondary text-center mt-2 mb-0">Pictures are read in memory and dropped. Nothing is saved but the angles.</p>`);
      await realCamera(ready);
      V('.fit-stage').innerHTML = '<div class="fit-panel text-center"><div class="spinner-border text-info mx-auto" aria-hidden="true"></div><p class="mt-3" role="status" id="fitStatus">Starting…</p></div>';
      const v = await camera((m) => $('#fitStatus') && ($('#fitStatus').textContent = m));
      const got = {};
      let cover = 'full';
      for (const view of ['front', 'side']) {
        const r = await standStill(v, view);
        got[view] = r.values;
        if (r.cover === 'upper') cover = 'upper';
        sfx.go?.();
        navigator.vibrate?.(60);
      }
      v.stopCamera();
      const check = makeCheck({ id: uid(), front: got.front, side: got.side, coverage: cover, simulated: v.simulated });
      d.checks.push(check);
      await save();
      if (run !== me) return;
      await showResult(check);
    } catch (err) {
      if (run !== me || err.name === 'AbortError') return;
      await failed(err);
    }
    closeView();
  };

  async function failed(err) {
    console.warn(err);
    releaseVision();
    const choice = await panel(`<div class="icon-badge" aria-hidden="true"><i class="bi bi-camera-video-off"></i></div><h2 class="h4 text-center">That didn’t work</h2>
      <p class="text-center">${esc(err.say || cameraError(err))}</p>
      <button type="button" class="btn btn-primary btn-lg w-100" data-fit="again">Try again</button>
      <button type="button" class="btn btn-outline-secondary w-100 mt-2" data-fit="no">Close</button>`).catch(() => 'no');
    if (choice === 'again') setTimeout(() => ACTIONS[run?.redo || 'fitCheck'](run?.redoBtn), 50);
  }

  /** Guides the player into one view, then reads it while they stand still. Resolves with { values, cover }. */
  function standStill(v, view) {
    const turnText = view === 'front' ? 'Face the phone and stand as you normally do' : 'Now turn sideways. Either side is fine';
    if (v.simulated) v.play((t) => simStand(view, t));
    return new Promise((resolve, reject) => {
      let frames = [];
      let goodSince = null;
      let lastHip = null;
      let upperSince = null;
      let tick = 0;
      const t0 = performance.now();
      const stop = live(v, view === 'side' ? { plumb: '#ffc35a' } : {}, (b, t) => {
        const now = performance.now();
        const steps = V('.fit-foot');
        if (!steps) return;
        const cover = coverage(b);
        const which = viewOf(b);
        let need = null;
        if (!b) need = 'Step into the picture';
        else if (!v.simulated && Math.abs(run.roll ?? 0) > 12) need = 'Stand the phone up straight';
        else if (!cover) need = 'Step back, so I can see your head and hips';
        else if (cover === 'upper' && now - (upperSince ??= now) < 12000) need = 'Step back, so I can see your feet';
        else if (which !== view) need = turnText;
        else if (lastHip && Math.hypot(b.hip.x - lastHip.x, b.hip.y - lastHip.y) > 0.012) need = 'Stand still';
        if (cover === 'full') upperSince = null;
        if (b) lastHip = b.hip;
        if (need) {
          // A short wobble only pauses the reading; a real interruption starts it again.
          if (goodSince != null && need === 'Stand still' && ++tick < 4) return;
          goodSince = null;
          frames = [];
          tick = 0;
          tell(need, { tone: 'ask' });
          foot(view, 0);
          if (now - t0 > 90000) finish(reject, Object.assign(new Error('not seen'), { say: 'I could not see you well enough. Try more light, a plain background, and the phone about 2 metres away.' }));
          return;
        }
        tick = 0;
        if (goodSince == null) {
          goodSince = t;
          tell('Good. Hold still', { tone: 'ok' });
        }
        const r = view === 'front' ? frontReading(b) : sideReading(b);
        if (r) frames.push(r);
        foot(view, Math.min(1, (t - goodSince) / HOLD_MS));
        if (t - goodSince < HOLD_MS || frames.length < MIN_FRAMES) return;
        finish(resolve, { values: settle(frames).values, cover });
      });
      const finish = (f, x) => {
        stop();
        f(x);
      };
      run.signal.addEventListener('abort', () => finish(reject, Object.assign(new Error('closed'), { name: 'AbortError' })), { once: true });
    });
  }
  function foot(view, f) {
    const el = V('.fit-foot');
    if (!el) return;
    el.innerHTML = `<div class="fit-phase ${view === 'side' ? 'done' : 'on'}">1 Front</div><div class="fit-hold"><div style="width:${Math.round(f * 100)}%"></div></div><div class="fit-phase ${view === 'side' ? 'on' : ''}">2 Side</div>`;
  }
  // Demo mode: someone whose head sits forward, a little straighter after each check already saved.
  function simStand(view, t) {
    const k = Math.min(6, d.checks.length);
    const sway = Math.sin(t * 1.3) * 0.4;
    if (view === 'front') return { ...FRONT, st: 5.5 - k * 0.5 + sway, et: 2, t: sway };
    const s = { ...SIDE, n: 25 - k * 2 + sway, t: 6 - k * 0.6, lL: [-4, -4], lR: [-4, -4] };
    return t < 1 ? between({ ...FRONT, view: 'side' }, s, t) : s;
  }

  async function showResult(c) {
    const prev = previousDay(d.checks, c.at);
    const list = findings(c);
    const off = list.filter((f) => f.level !== 'ok');
    const words = `Your posture score is ${c.score} out of 100. ${off.length ? off.slice(0, 2).map((f) => f.text).join('. ') : 'Everything I measured was straight'}.`;
    const pick = await panel(`
      <div class="d-flex justify-content-between align-items-center"><div><div class="eyebrow">Your posture${c.simulated ? ' · simulated signals' : ''}</div><h2 class="h3 mb-0">${scoreWord(c.score)}</h2></div>${ring(c.score, { size: 88, stroke: 9, color: scoreTone(c.score), label: 'Posture score' })}</div>
      <canvas class="fit-fig fit-mine" data-check="${esc(c.id)}" role="img" aria-label="${esc(list.map((f) => f.text).join('. '))}"></canvas>
      ${changeLine(c, prev)}
      <ul class="fit-finds">${(off.length ? off : list.slice(0, 3)).map(findRow).join('')}</ul>
      ${c.coverage === 'upper' ? '<p class="small text-secondary">Your feet were out of the picture, so hips over feet was not measured.</p>' : ''}
      <button type="button" class="btn btn-primary btn-lg w-100" data-fit="plan">${d.plan ? 'See my plan' : 'Get a plan for this'}</button>
      <button type="button" class="btn btn-outline-secondary w-100 mt-2" data-fit="done">Done</button>`, { speakText: words });
    location.hash = pick === 'plan' ? (d.plan ? '#/fit/plan' : '#/fit/setup') : '#/fit';
  }

  // ---------- working out ----------
  ACTIONS.fitWorkout = (btn) => {
    const items = todayItems().filter((x) => x.done < x.sets).map((x) => ({ ...x, sets: x.sets - x.done }));
    if (items.length) workout(today().title, items, 'fitWorkout', btn);
  };
  ACTIONS.fitMove = (btn) => {
    const id = btn.dataset.id;
    if (!MOVES[id]) return;
    const planned = d.plan?.week.flatMap((w) => w.items).find((x) => x.id === id);
    const m = MOVES[id];
    workout(m.name, [{ ...(planned || { id, ...(m.count === 'hold' ? { hold: 15 } : { reps: m.secs >= 20 ? 2 : m.quick ? 20 : 8 }) }), sets: 1 }], 'fitMove', btn);
  };

  async function workout(title, items, redo, btn) {
    if (run) return;
    openView(title);
    const me = run;
    Object.assign(me, { redo, redoBtn: btn });
    const done = [];
    try {
      const pick = await panel(`<h2 class="h4">Before you start</h2>
          <ul class="fit-list">${items.map((x) => `<li><span class="row-in"><i class="bi bi-camera-video" aria-hidden="true"></i><span><b>${esc(MOVES[x.id].name)}</b></span><span class="amt">${amountText(x)}</span></span></li>`).join('')}</ul>
          <p>${items.length > 1 ? 'Stand the phone upright about 2 metres away, so it sees your whole body. It says when to move it.' : where(MOVES[items[0].id])} Clear some space, and wear shoes or stand on a mat. <b>Stop if something hurts.</b></p>
          <p>The camera watches how you move. It tells you what to fix, and <b>counts only the ones you do right</b>.</p>
          ${simNote()}
          <button type="button" class="btn ${S.settings.simulate ? 'btn-outline-secondary' : 'btn-primary'} btn-lg w-100" data-fit="cam"><i class="bi bi-camera-video" aria-hidden="true"></i> ${S.settings.simulate ? 'Start the simulation' : 'Start · the camera coaches you'}</button>
          <button type="button" class="btn btn-outline-info w-100 mt-2" data-fit="voice">No camera, just lead me</button>`);
      await realCamera(pick);
      const cam = pick === 'cam' || pick === 'real';
      let v = null;
      if (cam) {
        V('.fit-stage').innerHTML = '<div class="fit-panel text-center"><div class="spinner-border text-info mx-auto" aria-hidden="true"></div><p class="mt-3" role="status" id="fitStatus">Starting…</p></div>';
        v = await camera((m) => $('#fitStatus') && ($('#fitStatus').textContent = m));
      }
      const total = items.reduce((s, x) => s + x.sets, 0);
      let n = 0;
      for (const [i, x] of items.entries()) {
        for (let set = 1; set <= x.sets; set++) {
          V('.fit-steps').innerHTML = items.map((_, k) => `<span class="${k < i ? 'done' : k === i ? 'on' : ''}"></span>`).join('');
          const go = await getReady(x, set, n === 0 ? 16 : set > 1 ? REST_S : REST_S + 5, n > 0, v && set === 1 && (!i || where(MOVES[items[i - 1].id]) !== where(MOVES[x.id])));
          if (go === 'skip') break;
          const m = MOVES[x.id];
          const r = v ? await watched(v, x, set) : await paced(x, set);
          if (r.amount > 0) {
            const rec = { at: Date.now(), id: x.id, sets: r.full ? 1 : 0, ...(m.count === 'hold' ? { secs: r.amount } : { reps: r.amount }), by: r.by, ...(r.missed?.length ? { missed: r.missed.length, fix: topOf(r.missed) } : {}), ...(v?.simulated && r.by === 'camera' ? { simulated: true } : {}) };
            d.log.push(rec);
            done.push(rec);
            me.unsaved = true;
            await save();
          }
          n++;
          if (r.full) {
            sfx.go?.();
            navigator.vibrate?.([40, 40, 80]);
          }
        }
      }
      releaseVision();
      me.unsaved = false;
      await finishPanel(done, total);
    } catch (err) {
      if (run !== me || err.name === 'AbortError') return;
      await failed(err);
    }
    closeView();
  }

  /** Shows what is next while a countdown runs. Resolves 'go' or 'skip'. */
  async function getReady(x, set, secs, resting, tellWhere) {
    const m = MOVES[x.id];
    run.pose?.pause?.();
    let left = secs;
    const p = panel(`<div class="text-center"><div class="eyebrow">${resting ? 'Rest · next up' : 'First up'}</div><h2 class="h3 mb-0">${esc(m.name)}</h2>
        <div class="text-secondary">Set ${set} of ${x.sets} · ${unitOf(x.id) === 'hold' ? `${x.hold} seconds` : `${x.reps} ${m.sides ? 'holds' : 'times'}`}</div></div>
      <canvas class="fit-fig big" data-move="${x.id}" role="img" aria-label="A figure doing ${esc(m.name.toLowerCase())}"></canvas>
      <ol class="guide-steps">${m.steps.map((s) => `<li><span>${esc(s)}</span></li>`).join('')}</ol>
      ${run.pose ? `<p class="fit-where"><i class="bi bi-phone" aria-hidden="true"></i><span>${where(m)}</span></p>` : ''}
      <div class="d-flex gap-2"><button type="button" class="btn btn-outline-secondary btn-lg" data-fit="skip">Skip</button><button type="button" class="btn btn-primary btn-lg flex-fill" data-fit="go">Start now · <span id="fitLeft">${left}</span></button></div>`,
    { speakText: `${resting ? 'Rest. Next, ' : ''}${m.name}. ${tellWhere ? `${where(m)} ` : ''}${set === 1 ? m.steps.join(' ') : `Set ${set}.`}` });
    const timer = new Promise((resolve) => {
      const id = setInterval(() => {
        left--;
        if ($('#fitLeft')) $('#fitLeft').textContent = Math.max(0, left);
        if (left <= 3 && left > 0) sfx.count();
        if (left <= 0) resolve('go');
      }, 1000);
      run.off.push(() => clearInterval(id));
      p.then(() => clearInterval(id), () => clearInterval(id));
    });
    // The first time through, let the instructions be read out: the countdown button starts it sooner.
    const r = await Promise.race([p, timer]);
    run?.pose?.start?.();
    return r;
  }

  const hud = (big, of, unit, missed = 0) => {
    const el = V('.fit-foot');
    if (el) el.innerHTML = `<div class="fit-count"><b>${big}</b><span>${of ? `of ${of}` : ''} ${unit}${missed ? `<em>${missed} not counted</em>` : ''}</span></div><button type="button" class="btn btn-outline-light" data-fitend>Skip</button>`;
  };

  const topOf = (list) => [...new Set(list)].sort((a, b) => list.filter((x) => x === b).length - list.filter((x) => x === a).length)[0];
  const COLORS = { still: '#3ccfe0', good: '#4cd08a' };

  /** One set coached by the camera: it names each mistake as it happens, and counts only what was done right. */
  function watched(v, x) {
    const m = MOVES[x.id];
    const w = new MoveWatcher(x.id);
    const timed = m.count === 'hold';
    const goal = timed ? x.hold : x.reps;
    if (v.simulated) v.play((t) => simPose(x.id, t));
    const look = { color: COLORS.still, bad: null };
    return new Promise((resolve, reject) => {
      let shown = '';
      let began = false;
      let lostSince = null;
      let lastMove = performance.now();
      let cueAt = 0;
      let fault = { id: null, at: 0, off: 0 };
      let busyUntil = 0; // a correction is being read out: numbers wait, so they don't cut it off
      let inRow = 0;
      let over = false;
      const end = (full) => {
        if (over) return;
        over = true;
        stop();
        resolve({ amount: timed ? Math.round(w.held / 1000) : w.reps, full: full || (timed ? w.held / 1000 : w.reps) >= goal * 0.6, by: 'camera', missed: w.missed });
      };
      const pip = V.bind(null, '.fit-pip');
      const correct = (text, tone, now) => {
        tell(text, { tone, again: 0 });
        busyUntil = now + 900 + text.length * 62;
      };
      const stop = live(v, look, (b, t) => {
        if (over || !V('.fit-foot')) return;
        const now = performance.now();
        const r = w.feed(b, t);
        const moving = r.depth > 0.15;
        look.bad = (!r.starting && r.fault?.at) || null;
        look.color = !r.lost && !r.calm && moving && !r.fault ? COLORS.good : COLORS.still;
        const n = timed ? Math.floor(r.held / 1000) : r.reps;

        if (r.lost || r.calm) {
          // A moment out of view is normal in a fast move; say something only if it lasts.
          if (now - (lostSince ??= now) > (r.calm ? 0 : began ? 1200 : 500)) tell(r.cue, { tone: 'ask' });
          lastMove = now;
        } else {
          if (!began) {
            began = true;
            tell(m.say?.[0] || (timed ? 'Hold it there' : 'Go'), { tone: 'ok' });
          } else if (lostSince) tell('', { loud: false });
          lostSince = null;
        }

        // What to fix, the moment it is seen; again every few seconds while it lasts.
        if (r.fault && !r.event) {
          if (r.fault.id !== fault.id || now - fault.at > 4500) {
            fault = { id: r.fault.id, at: now, off: 0 };
            correct(r.fault.say, r.fault.soft || r.starting ? 'ask' : 'bad', now);
            if (!r.starting) navigator.vibrate?.([60, 50, 60]);
          }
          fault.off = 0;
          lastMove = now;
        } else if (fault.id && !r.event) {
          fault.off ||= now;
          if (now - fault.off > 700) {
            if (moving || m.count !== 'reps') tell('That is right', { tone: 'ok', loud: now > busyUntil });
            else tell('', { loud: false });
            fault = { id: null, at: 0, off: 0 };
            cueAt = now;
          }
        }

        if (r.event === 'bad' || r.event === 'early') {
          sfx.miss?.();
          navigator.vibrate?.(160);
          const fresh = now - fault.at > 2500 || fault.id !== r.fault?.id;
          const el = V('.fit-say');
          correct(fresh || r.event === 'early' ? `Not counted. ${r.cue}` : 'Not counted', 'bad', now);
          if (el) el.textContent = `Not counted. ${r.cue}`;
          fault = { id: null, at: 0, off: 0 };
          cueAt = now;
          lastMove = now;
          if (++inRow >= 3) {
            // Three in a row: show it large again before going on.
            inRow = 0;
            pip()?.classList.add('big');
            setTimeout(() => pip()?.classList.remove('big'), 6000);
            correct(`Let us look at it once more. ${r.cue}. ${m.steps[1]}`, 'ask', now);
          }
        } else if (r.event === 'held') {
          if (now > busyUntil) tell(m.say?.[1] ? m.say[1][0].toUpperCase() + m.say[1].slice(1) : 'And let go', { tone: 'ok', again: 0 });
        } else if (r.event === 'rep') {
          const better = inRow > 0;
          inRow = 0;
          sfx.hit(n % 8);
          navigator.vibrate?.(20);
          lastMove = now;
          const left = goal - n;
          if (m.count === 'stretch') {
            if (left > 0) correct(`Good. ${m.turn}`, 'ok', now);
          } else {
            tell(better ? 'Better. That one counts' : '', { tone: 'ok', loud: false });
            if (better) {
              voice(`Better. ${n}`);
              cueAt = now;
            } else if (now > busyUntil) voice(left === 3 && goal > 6 ? 'Three more' : m.quick && n % 5 ? '' : String(n));
          }
        } else if (!r.lost && !r.calm && !r.fault && r.cue && now - cueAt > 3500 && now > busyUntil) {
          cueAt = now;
          tell(r.cue, { tone: 'ask' });
          setTimeout(() => !over && V('.fit-say')?.textContent === r.cue && tell('', { loud: false }), 2500);
        } else if (began && !r.lost && !r.calm && !r.fault && now - lastMove > 14000) {
          lastMove = now;
          if (m.count === 'reps') tell('Copy the figure in the corner', { tone: 'ask' });
        }
        if (fault.id == null && now - Math.max(cueAt, busyUntil) > 2500 && ['Go', 'That is right', 'Better. That one counts'].includes(V('.fit-say')?.textContent)) tell('', { loud: false });

        const state = `${n}|${r.missed}|${r.left ?? ''}`;
        if (state !== shown) {
          if (timed && n && n % 10 === 0 && !shown.startsWith(`${n}|`)) voice(`${n} seconds`);
          if (r.left === 10 && !shown.endsWith('|10') && now > busyUntil) voice('Ten more seconds');
          shown = state;
          if (m.count === 'stretch') hud(r.left ?? m.hold, 0, `${r.left === 1 ? 'second' : 'seconds'} left · ${Math.min(goal, n + 1)} of ${goal}`);
          else hud(n, goal, timed ? 'seconds' : '', r.missed);
        }
        if (n >= goal) {
          voice('Done');
          end(true);
        }
      });
      pip().hidden = false;
      const t0 = performance.now();
      const draw1 = () => {
        const el = pip();
        if (over || !el?.isConnected) return;
        drawMove($('canvas', el), x.id, (performance.now() - t0) / 1000);
        requestAnimationFrame(draw1);
      };
      draw1();
      V('.fit-foot').addEventListener('click', (e) => e.target.closest('[data-fitend]') && end(false));
      hud(0, goal, timed ? 'seconds' : '');
      tell('Get into position', { tone: 'ask', loud: false });
      run.signal.addEventListener('abort', () => {
        over = true;
        reject(Object.assign(new Error('closed'), { name: 'AbortError' }));
      }, { once: true });
    });
  }

  /** One set led by the voice and a timer, with the figure large. */
  async function paced(x) {
    const m = MOVES[x.id];
    V('.fit-stage').innerHTML = `<canvas class="fit-cam"></canvas><div class="fit-say" aria-live="polite"></div><div class="fit-foot"></div>`;
    const c = V('.fit-cam');
    const t0 = performance.now();
    let over = false;
    const still = { on: true };
    const frame = () => {
      if (over || !c.isConnected) return;
      drawMove(c, x.id, (performance.now() - t0) / 1000);
      requestAnimationFrame(frame);
    };
    frame();
    const signal = run.signal;
    let skipped = false;
    const skip = new Promise((resolve) => V('.fit-foot').addEventListener('click', (e) => {
      if (!e.target.closest('[data-fitend]')) return;
      skipped = true;
      resolve();
    }));
    const rest = (ms) => Promise.race([wait(ms, signal), skip]);
    let n = 0;
    try {
      if (m.count === 'hold') {
        tell('Get into the plank and hold', { tone: 'ok' });
        await rest(3000);
        for (; n < x.hold && !skipped; n++) {
          hud(n, x.hold, 'seconds');
          if (n && n % 10 === 0) voice(`${n} seconds`);
          await rest(1000);
        }
      } else {
        const say = m.say || [m.name, ''];
        for (; n < x.reps && !skipped; ) {
          hud(n, x.reps, m.sides ? 'holds' : '');
          if (m.quick) {
            tell('Keep the beat', { tone: 'ok', loud: n === 0 });
            sfx.tick();
            await rest(m.secs * 500);
          } else {
            const ms = m.secs * 1000;
            const hold = (m.hold ?? 0) * 1000;
            const side = m.sides ? (n % 2 ? 'Other side. ' : 'First side. ') : '';
            tell(m.say ? `${side}${say[0]}` : 'Follow the figure', { tone: 'ok', again: 1500, loud: !!m.say || n === 0 });
            sfx.tick();
            if (hold >= 10000) {
              for (let s = hold / 1000; s > 0 && !skipped; s--) {
                hud(s, 0, s === 1 ? 'second left' : 'seconds left');
                if (s === 10) voice('Ten more seconds');
                await rest(1000);
              }
            } else await rest(ms * 0.6);
            if (skipped) break;
            if (m.say) tell(say[1][0].toUpperCase() + say[1].slice(1), { tone: '', again: 1500, loud: n < 2 || hold >= 10000 });
            await rest(hold >= 10000 ? 2500 : ms * 0.4);
          }
          if (!skipped) n++;
        }
      }
      hud(n, unitOf(x.id) === 'hold' ? x.hold : x.reps, unitOf(x.id) === 'hold' ? 'seconds' : '');
      if (!skipped) {
        voice('Done');
        await wait(600, signal);
      }
    } finally {
      over = true;
      still.on = false;
    }
    const goal = m.count === 'hold' ? x.hold : x.reps;
    return { amount: n, full: n >= goal * 0.6, by: 'timer' };
  }

  /** What to work on next time, from the reps that were not counted. */
  function fixLine(id, xs) {
    const bad = xs.filter((x) => x.missed);
    if (!bad.length) return xs[0].by === 'camera' ? '<small class="fit-good"><i class="bi bi-check2" aria-hidden="true"></i> Good form</small>' : '';
    const all = bad.reduce((s, x) => s + x.missed, 0);
    return `<small class="fit-fix">${all} not counted. Next time: ${esc(fixText(id, topOf(bad.map((x) => x.fix))).toLowerCase())}</small>`;
  }
  async function finishPanel(done, total) {
    const sets = done.reduce((s, x) => s + x.sets, 0);
    const by = new Map();
    for (const x of done) by.set(x.id, [...(by.get(x.id) || []), x]);
    const rows = [...by].map(([id, xs]) => `<li><span class="row-in"><i class="bi bi-check-circle-fill text-success" aria-hidden="true"></i><span><b>${esc(MOVES[id].name)}</b><small>${xs[0].by === 'camera' ? 'Checked by the camera' : 'Led by the voice'}${xs[0].simulated ? ', simulated signals' : ''}</small>${fixLine(id, xs)}</span><span class="amt">${xs.map((x) => (x.secs != null ? `${x.secs} s` : x.reps)).join(' + ')}</span></span></li>`).join('');
    const streak = fitStreak(d.checks, d.log);
    if (sets) sfx.go?.();
    const pick = await panel(`<div class="icon-badge" aria-hidden="true"><i class="bi ${sets ? 'bi-trophy' : 'bi-emoji-smile'}"></i></div>
      <h2 class="h3 text-center">${sets >= total ? 'Session done' : sets ? 'Good work' : 'Maybe later'}</h2>
      <p class="text-center text-secondary">${sets} of ${total} sets${streak > 1 ? ` · ${streak} days in a row` : ''}</p>
      ${rows ? `<ul class="fit-list">${rows}</ul>` : ''}
      ${sets ? '<p class="text-center">Drink some water, and walk around for a minute.</p>' : ''}
      ${sets && !(last() && dayStr(last().at) === dayStr(Date.now())) ? '<button type="button" class="btn btn-outline-info w-100 mb-2" data-fit="check">Check my posture now</button>' : ''}
      <button type="button" class="btn btn-primary btn-lg w-100" data-fit="done">Done</button>`, { speakText: sets ? 'Well done. That is your session finished.' : '' });
    if (pick === 'check') setTimeout(() => ACTIONS.fitCheck(), 50);
  }

  // ---------- events ----------
  document.addEventListener('change', (e) => {
    const el = e.target.closest?.('[data-change]');
    if (el && el.dataset.change.startsWith('fit')) ACTIONS[el.dataset.change]?.(el);
    else if (e.target.closest?.('#fitForm')) formChanged();
  });
  document.addEventListener('submit', (e) => e.target.id === 'fitForm' && e.preventDefault());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && run) closeView(); // Android takes the camera away in the background
    else if (!document.hidden && d && location.hash.startsWith('#/fit') && !run) draw();
  });
  const changed = window.__guardChanged;
  window.__guardChanged = () => {
    changed?.();
    if (d && location.hash === '#/fit' && !run) draw(); // notifications were just allowed or not
  };

  return {
    render,
    load,
    /** One line each for the Home and Body cards. */
    async teaser() {
      await load();
      const c = last();
      const w = today();
      if (!c && !d.plan) return { text: 'See how you stand', sub: 'Posture check, exercise and food plan' };
      const fresh = c && dayStr(c.at) === dayStr(Date.now());
      return {
        text: w && !todayDone() ? `${w.title} · ${minutesFor(todayItems().filter((x) => x.done < x.sets))} min` : c ? `Posture score ${c.score}` : 'Take your first posture check',
        sub: !fresh ? 'Today’s posture check is waiting' : w && todayDone() ? 'Done for today' : `Posture score ${c.score} today`,
        score: c?.score ?? null,
      };
    },
    /** For the data export: everything but the key. */
    async data() {
      await load();
      return { answers: d.answers, checks: d.checks, plan: d.plan, log: d.log, remind: d.remind };
    },
    clearReminders() {
      if (canRemind()) N().setReminders('[]');
    },
  };
}
