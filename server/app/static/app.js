/* Cooldown Care: the clinicians' dashboard. One ES module, no build step, no external requests.
   Every string from the API reaches the page through html`` (which escapes it) or textContent. */

// ================================================================ helpers: escaping, templates, DOM
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Safe(String(s));
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const part = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join('') : v == null || v === false ? '' : esc(v));
/** Tagged template: interpolated values are escaped unless they are Safe (made by html`` or raw()). */
function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += part(v) + strings[i + 1]; });
  return new Safe(out);
}
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
function mount(el, content) { if (!el) return; el.innerHTML = part(content); drawCharts(el); }
const main = () => $('#main');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ================================================================ formatting
const LOCALE = 'en-GB';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const fmtN = (v, dp = 0) => (isNum(v) ? v.toLocaleString(LOCALE, { minimumFractionDigits: dp, maximumFractionDigits: dp }) : '—');
const f1 = (v) => Math.round(v * 10) / 10;
/** API timestamps are UTC; SQLite hands them back without an offset, so add one. */
function ts(s) {
  if (!s) return null;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z');
  return Number.isNaN(d.getTime()) ? null : d;
}
/** 'YYYY-MM-DD' as a local calendar date. */
function dateOnly(s) {
  if (!s) return null;
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}
const fmtDate = (d) => (d ? d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtDay = (d) => (d ? d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }) : '—');
const fmtDateTime = (d) => (d ? d.toLocaleString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const rtfLong = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' }), rtfShort = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto', style: 'short' });
function ago(d, short = false) {
  if (!d) return '—';
  const rtf = short ? rtfShort : rtfLong, s = (d.getTime() - Date.now()) / 1000, a = Math.abs(s);
  if (a < 60) return 'just now';
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (a < 86400 * 45) return rtf.format(Math.round(s / 86400), 'day');
  return rtf.format(Math.round(s / (86400 * 30)), 'month');
}
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => isoDay(new Date());
const daysUntil = (s) => Math.round((dateOnly(s) - dateOnly(todayISO())) / 86400000);
function hm(min) {
  if (!isNum(min)) return '—';
  const t = Math.round(min), h = Math.floor(t / 60), m = t % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
const period = (r) => (r ? `${fmtDay(dateOnly(r.periodStart))} – ${fmtDate(dateOnly(r.periodEnd))}` : '—');
const words = (k) => String(k).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const cap = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** Load on the neck by forward head bend, interpolated from Hansraj (2014): the same table as server/app/risk.py. */
function neckLoadKg(deg) {
  const pts = [[0, 5.4], [15, 12.2], [30, 18.1], [45, 22.2], [60, 27.2]];
  const d = Math.max(0, Math.min(60, deg));
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    if (d <= x1) return y0 + ((d - x0) / (x1 - x0)) * (y1 - y0);
  }
  return 27.2;
}

// ================================================================ vocabulary
const STATUSES = ['new', 'reviewing', 'follow_up', 'stable', 'closed'];
const STATUS = { new: 'New', reviewing: 'Reviewing', follow_up: 'Follow-up', stable: 'Stable', closed: 'Closed' };
const PRIORITY = { high: 'High', normal: 'Normal', low: 'Low' };
const LEVEL = { low: 'Low', moderate: 'Moderate', high: 'High', unknown: 'No data' };
const SEVERITY = { urgent: 'Urgent', high: 'High', warn: 'Warning', info: 'Info' };
const SEV_ICON = { urgent: 'bi-exclamation-octagon-fill', high: 'bi-exclamation-triangle-fill', warn: 'bi-exclamation-circle', info: 'bi-info-circle' };
const AREAS = ['eye', 'neck', 'sleep'];
const AREA = { eye: 'Eyes', neck: 'Neck', sleep: 'Sleep' };
const AREA_ICON = { eye: 'bi-eye', neck: 'bi-person-standing', sleep: 'bi-moon-stars' };
const SERIES = { eye: 's1', neck: 's2', sleep: 's3' };
const NOTE_KIND = { note: ['Note', 'bi-journal-text'], call: ['Call', 'bi-telephone'], advice: ['Advice given', 'bi-chat-heart'], referral: ['Referral', 'bi-signpost-split'] };
const RED_FLAGS = new Set(['double_vision', 'vision_loss', 'eye_pain_red']);
const lvKey = (l) => (l in LEVEL ? l : 'unknown');
const sevKey = (s) => (s in SEVERITY ? s : 'info');
const stKey = (s) => (s in STATUS ? s : 'new');
/** The parts of each score and their maximum points, as built by server/app/risk.py. */
const PARTS = {
  eye: { screenTime: ['Daily screen time', 30], blinkRate: ['Blink rate vs resting', 25], incompleteBlinks: ['Incomplete blinks', 15],
    nearScreen: ['Screen held close', 15], fewBreaks: ['Few breaks', 10], symptoms: ['Reported discomfort, symptoms', 25] },
  neck: { flexion: ['Forward head bend', 45], duration: ['Time spent bent', 20], peaks: ['Peak bend', 10], symptoms: ['Reported pain, symptoms', 30] },
  sleep: { lateNight: ['Use after 11 pm', 50], fatigue: ['Tiredness (phone estimate)', 30], symptoms: ['Poor sleep reported', 20] },
};
const RULES_DOC = {
  eye: { screenTime: 'Hours a day in the watched apps: 0 at 2 h or less, rising to 30 at 6 h or more. With the survey model installed: 30 × its probability of eye symptoms (fading to 0 from 4 h down to 2 h).',
    blinkRate: 'Blinks a minute while playing against the patient\'s own resting rate: 0 at 90% of resting or more, 25 at 40% or less.',
    incompleteBlinks: 'Share of blinks that close fully: 0 at 80% or more, 15 at 40% or less.',
    nearScreen: 'Share of time closer than 30 cm: 0 at 20% or less, 15 at 70% or more.',
    fewBreaks: 'Breaks an hour, when screen time is at least 1 h a day: 0 at one an hour, 10 at none.',
    symptoms: 'Eye discomfort (0-10) × 1.5, plus 3 for each eye symptom (up to 10).' },
  neck: { flexion: 'Average forward head bend: 0 at 10° or less, 45 at 50° or more.',
    duration: 'Only when the bend is over 20°: 0 at 1 h a day, 20 at 5 h or more.',
    peaks: 'Peak head bend: 0 at 40° or less, 10 at 60° or more.',
    symptoms: 'Neck pain (0-10) × 2, plus 5 for each neck or shoulder symptom (up to 10).' },
  sleep: { lateNight: 'Minutes a night on screen after 11 pm: 0 at 10 min or less, 50 at 70 min or more.',
    fatigue: 'The phone\'s on-device tiredness estimate (0-100) × 0.3.',
    symptoms: '20 if the patient reports poor sleep.' },
};
const SUMMARY_FIELDS = [
  ['watchedMinPerDay', 'Screen time a day', (v) => hm(v)],
  ['blinkRate', 'Blinks a minute while playing', (v) => fmtN(v, 1)],
  ['blinkBase', 'Blinks a minute at rest', (v) => fmtN(v, 1)],
  ['fullBlinkPct', 'Blinks that close fully', (v) => `${fmtN(v)}%`],
  ['nearPct', 'Time closer than 30 cm', (v) => `${fmtN(v)}%`],
  ['distanceCm', 'Median viewing distance', (v) => `${fmtN(v)} cm`],
  ['neckDeg', 'Average head bend', (v) => `${fmtN(v)}° (about ${fmtN(neckLoadKg(v))} kg)`],
  ['neckPeakDeg', 'Peak head bend', (v) => `${fmtN(v)}°`],
  ['breaksPerHour', 'Breaks an hour', (v) => fmtN(v, 1)],
  ['lateNightMinPerDay', 'Use after 11 pm, a night', (v) => `${fmtN(v)} min`],
  ['strainEye', 'Eye strain (phone estimate)', (v) => `${fmtN(v)}/100`],
  ['strainNeck', 'Neck load (phone estimate)', (v) => `${fmtN(v)}/100`],
  ['strainFatigue', 'Tiredness (phone estimate)', (v) => `${fmtN(v)}/100`],
];
const DISCLAIMER = "Cooldown is a wellness and screening aid, not a medical device. Findings are for a clinician's review and are not a diagnosis.";

// ================================================================ state, session and the API
const state = {
  seq: 0, authMsg: '', screening: null, rows: null, alertList: null, detail: null,
  patients: { q: '', status: '', sort: 'attention', dir: 1, view: localStorage.getItem('cd.view') === 'pipeline' ? 'pipeline' : 'table' },
  alerts: { open: true, sev: '' },
};
const live = (seq) => seq === state.seq;
const session = {
  get token() { return sessionStorage.getItem('cd.token'); },
  get doctor() { try { return JSON.parse(sessionStorage.getItem('cd.doctor') || 'null'); } catch { return null; } },
  set(token, doctor) { sessionStorage.setItem('cd.token', token); sessionStorage.setItem('cd.doctor', JSON.stringify(doctor)); },
  clear() { sessionStorage.removeItem('cd.token'); sessionStorage.removeItem('cd.doctor'); },
  /** Who is signed in: 'doctor', or 'patient' (an app user). The server decides what each may see; this picks the pages. */
  get role() { return this.doctor?.role === 'patient' ? 'patient' : 'doctor'; },
};
const CONSENT_VERSION = '2026-12-20';
const home = () => (session.role === 'patient' ? '#/my' : '#/overview');
/** The side last used on this computer. New visitors are most likely app users. */
const signInPage = () => (localStorage.getItem('cd.role') === 'doctor' ? '#/signin' : '#/my/signin');
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const FIELD = { email: 'Email', password: 'Password', name: 'Name', clinic: 'Clinic', specialty: 'Specialty', signupCode: 'Sign-up code',
  shareCode: 'Share code', body: 'Note', kind: 'Kind', nextFollowUp: 'Follow-up date', tags: 'Tags' };
/** FastAPI's `detail` is a sentence, or for invalid input a list of {loc, msg}: make either readable. */
function detailText(d) {
  if (!d) return '';
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) {
    return d.map((e) => {
      const loc = (e.loc || []).filter((x) => typeof x === 'string' && x !== 'body');
      const f = loc.length ? FIELD[loc[loc.length - 1]] || words(loc[loc.length - 1]) : '';
      return (f ? `${f}: ` : '') + String(e.msg || '').replace(/^Value error, /, '');
    }).join(' ');
  }
  return String(d);
}
async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = session.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`/api/v1${path}`, { method, headers, cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Cannot reach the Cooldown Care server. Check your connection and try again.');
  }
  let data = null;
  if (res.status !== 204) { try { data = await res.json(); } catch { data = null; } }
  if (res.status === 401 && token) {
    expire(detailText(data?.detail));
    throw new ApiError(401, 'Your sign-in has expired.');
  }
  if (!res.ok) throw new ApiError(res.status, detailText(data?.detail) || `The server could not do that (error ${res.status}). Please try again.`);
  return data;
}
/** Any 401 with a token: forget it and go back to sign-in. */
function expire(msg) {
  session.clear();
  state.authMsg = msg || 'Your sign-in has expired. Sign in again.';
  if (location.hash === signInPage()) route(); else location.hash = signInPage();
}
function signOut() {
  session.clear();
  state.rows = state.detail = state.alertList = null;
  state.authMsg = 'You have signed out.';
  location.hash = signInPage();
}
async function screening() {
  if (!state.screening) state.screening = await api('/screening');
  return state.screening;
}
const symLabel = (code) => cap(state.screening?.symptoms?.[code] || words(code));

// ================================================================ small UI pieces
function toast(msg, kind = 'ok') {
  const t = document.createElement('div');
  t.className = `toast-x${kind === 'err' ? ' err' : ''}`;
  t.innerHTML = `<i class="bi ${kind === 'err' ? 'bi-exclamation-triangle' : 'bi-check2-circle'}" aria-hidden="true"></i><span></span>`;
  t.lastChild.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'err' ? 7000 : 4000);
}
const demoBadge = (on) => (on ? html`<span class="badge-demo" title="Made-up data for demonstration, not a real patient"><i class="bi bi-cone-striped" aria-hidden="true"></i>Demo</span>` : '');
const statusBadge = (s) => html`<span class="status st-${stKey(s)}">${STATUS[stKey(s)]}</span>`;
const prioBadge = (p) => html`<span class="prio prio-${p in PRIORITY ? p : 'normal'}">${p === 'high' ? html`<i class="bi bi-flag-fill" aria-hidden="true"></i>` : ''}${PRIORITY[p] || 'Normal'}</span>`;
const sevBadge = (s) => html`<span class="sev sev-${sevKey(s)}"><i class="bi ${SEV_ICON[sevKey(s)]}" aria-hidden="true"></i>${SEVERITY[sevKey(s)]}</span>`;
/** A score with its level written out, so colour is never the only signal. */
function levelBadge(r, { icon = '', short = false } = {}) {
  if (!r || !isNum(r.score)) return html`<span class="lvl lvl-unknown" title="No report yet">${icon ? html`<i class="bi ${icon}" aria-hidden="true"></i>` : ''}—<span class="visually-hidden"> no data</span></span>`;
  const lv = lvKey(r.level), word = short && lv === 'moderate' ? html`<abbr title="Moderate">Mod</abbr>` : LEVEL[lv];
  return html`<span class="lvl lvl-${lv}">${icon ? html`<i class="bi ${icon}" aria-hidden="true"></i>` : ''}<span class="num">${r.score}</span>${word}</span>`;
}
const loadingView = (label = 'Loading…') => html`<div class="loading" role="status"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span>${label}</div>
  <div class="grid grid-3"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>`;
function showError(e) {
  if (e?.status === 401) return;
  const notFound = e?.status === 404;
  mount(main(), html`<div class="error-box" role="alert"><h2 class="mb-2">${notFound ? 'Not found' : 'Something went wrong'}</h2>
    <p class="mb-3">${e?.message || 'Unexpected error.'}</p>
    ${notFound ? html`<a class="btn btn-primary" href="#/patients">Back to patients</a>` : html`<button type="button" class="btn btn-primary" data-action="retry">Try again</button>`}</div>`);
}
function showFormError(form, msg) {
  const box = form.querySelector('.form-error');
  if (!box) { if (msg) toast(msg, 'err'); return; }
  box.textContent = msg || '';
  box.hidden = !msg;
}
function setBusy(btn, on) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Please wait…'; }
  else if (btn.dataset.label) { btn.innerHTML = btn.dataset.label; btn.disabled = false; delete btn.dataset.label; }
}

// ---- dialog (native <dialog>: focus trap and Escape come free)
const dlg = () => $('#dlg');
function openDialog(content, { wide = false } = {}) {
  const d = dlg();
  d.className = `dlg${wide ? ' wide' : ''}`;
  d.returnValue = '';
  mount(d, content);
  if (!d.open) d.showModal();
  (d.querySelector('[autofocus]') || d.querySelector('button, input, select, textarea'))?.focus();
  return d;
}
function closeDialog() { const d = dlg(); if (d?.open) d.close(); }
const dlgHead = (title) => html`<div class="dlg-head"><h2 id="dlg-title">${title}</h2>
  <button type="button" class="icon-btn" data-action="dlg-close" aria-label="Close"><i class="bi bi-x-lg" aria-hidden="true"></i></button></div>`;
function confirmBox({ title, body, ok = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const d = openDialog(html`<form method="dialog">${dlgHead(title)}<div>${body}</div>
      <div class="dlg-foot"><button class="btn btn-quiet" value="no" autofocus>Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" value="yes">${ok}</button></div></form>`);
    d.addEventListener('close', () => resolve(d.returnValue === 'yes'), { once: true });
  });
}

// ================================================================ charts: hand-made SVG, sized to their box
const pendingCharts = new Map();
let chartSeq = 0;
/** A placeholder that drawCharts fills once it is on the page (it needs the real width). */
function chart(draw, label, fixedWidth = 0) {
  const id = `ch${++chartSeq}`;
  pendingCharts.set(id, { draw, fixedWidth });
  return html`<div class="chart" data-chart="${id}" role="img" aria-label="${label}"></div>`;
}
function paintChart(el) {
  const w = el._fixed || Math.max(260, Math.round(el.clientWidth || 480));
  el.innerHTML = part(el._draw(w));
}
function drawCharts(root = document) {
  for (const el of $$('[data-chart]', root)) {
    const c = pendingCharts.get(el.dataset.chart);
    if (c) { el._draw = c.draw; el._fixed = c.fixedWidth; pendingCharts.delete(el.dataset.chart); }
    if (el._draw) paintChart(el);
  }
}
window.addEventListener('resize', debounce(() => $$('[data-chart]').forEach((el) => el._draw && !el._fixed && paintChart(el)), 150));
const svg = (w, h, body) => raw(`<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true" focusable="false">${body}</svg>`);
/** A bar with a rounded data end and a square baseline end. */
function barPath(x, y, w, base, r = 4) {
  const rr = Math.min(r, w / 2, Math.max(0, base - y));
  return `M${f1(x)},${f1(base)}V${f1(y + rr)}Q${f1(x)},${f1(y)} ${f1(x + rr)},${f1(y)}H${f1(x + w - rr)}Q${f1(x + w)},${f1(y)} ${f1(x + w)},${f1(y + rr)}V${f1(base)}Z`;
}
/** Line chart over dated rows. series: [{key: 's1'|'s2'|'s3'|'ref', name, get(row)}]; one y-axis only. */
function lineChart(w, { rows, series, h = 180, yMin = 0, yMax, ticks, fmt = (v) => fmtN(v), bands = [], refs = [], tip, endFmt = (v) => fmtN(v), right = 56 }) {
  const m = { l: 34, r: right, t: 12, b: 24 }, iw = w - m.l - m.r, ih = h - m.t - m.b, n = rows.length;
  const xs = rows.map((r) => r.x.getTime()), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const X = (t) => (x1 === x0 ? m.l + iw / 2 : m.l + ((t - x0) / (x1 - x0)) * iw);
  const Y = (v) => m.t + ih - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ih;
  let s = '';
  for (const b of bands) s += `<rect class="band-${b.cls}" x="${m.l}" y="${f1(Y(b.to))}" width="${f1(iw)}" height="${f1(Y(b.from) - Y(b.to))}"/>`;
  for (const t of ticks) s += `<line class="gridline" x1="${m.l}" x2="${f1(m.l + iw)}" y1="${f1(Y(t))}" y2="${f1(Y(t))}"/><text class="ax ax-end" x="${m.l - 6}" y="${f1(Y(t) + 3.5)}">${esc(fmt(t))}</text>`;
  const step = Math.ceil(n / Math.max(2, Math.floor(iw / 64)));
  rows.forEach((r, i) => { if ((n - 1 - i) % step === 0) s += `<text class="ax ax-mid" x="${f1(X(xs[i]))}" y="${h - 6}">${esc(fmtDay(r.x))}</text>`; });
  for (const rf of refs) s += `<line class="refline" x1="${m.l}" x2="${f1(m.l + iw)}" y1="${f1(Y(rf.y))}" y2="${f1(Y(rf.y))}"/><text class="reflabel" x="${f1(m.l + iw / 2)}" y="${f1(Y(rf.y) + 12)}" text-anchor="middle">${esc(rf.label)}</text>`;
  const ends = [];
  for (const se of series) {
    const pts = rows.map((r, i) => [X(xs[i]), se.get(r)]);
    let d = '', pen = false;
    for (const [x, v] of pts) {
      if (!isNum(v)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${f1(x)},${f1(Y(v))}`; pen = true;
    }
    if (d) s += `<path class="ln ln-${se.key}" d="${d}"/>`;
    for (const [x, v] of pts) if (isNum(v)) s += `<circle class="dot dot-${se.key}" cx="${f1(x)}" cy="${f1(Y(v))}" r="4"/>`;
    const last = [...pts].reverse().find(([, v]) => isNum(v));
    if (last) ends.push({ x: last[0], y: Y(last[1]), label: se.name ? `${se.name} ${endFmt(last[1])}` : endFmt(last[1]) });
  }
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 12) ends[i].y = ends[i - 1].y + 12;
  for (const e of ends) s += `<text class="endlabel" x="${f1(e.x + 8)}" y="${f1(e.y + 3.5)}">${esc(e.label)}</text>`;
  rows.forEach((r, i) => {
    const xa = i ? (X(xs[i - 1]) + X(xs[i])) / 2 : m.l, xb = i < n - 1 ? (X(xs[i]) + X(xs[i + 1])) / 2 : m.l + iw;
    s += `<g class="hit" data-tip="${esc(tip(r))}"><line class="xhair" x1="${f1(X(xs[i]))}" x2="${f1(X(xs[i]))}" y1="${m.t}" y2="${m.t + ih}"/>`
      + `<rect class="hit-r" x="${f1(xa)}" y="${m.t}" width="${f1(Math.max(1, xb - xa))}" height="${ih}"/></g>`;
  });
  return svg(w, h, s);
}
/** Column chart. rows: [{label, value, tip, over}]. */
function barChart(w, { rows, h = 170, yMax, ticks, fmt = (v) => fmtN(v), ref, labelEvery = 1 }) {
  const m = { l: 32, r: 10, t: 12, b: 24 }, iw = w - m.l - m.r, ih = h - m.t - m.b, n = rows.length;
  const slot = iw / Math.max(1, n), gap = Math.max(2, slot * 0.28), bw = Math.min(40, slot - gap);
  const Y = (v) => m.t + ih - (Math.max(0, Math.min(yMax, v)) / yMax) * ih, base = m.t + ih;
  let s = '';
  for (const t of ticks) s += `<line class="gridline" x1="${m.l}" x2="${f1(m.l + iw)}" y1="${f1(Y(t))}" y2="${f1(Y(t))}"/><text class="ax ax-end" x="${m.l - 6}" y="${f1(Y(t) + 3.5)}">${esc(fmt(t))}</text>`;
  rows.forEach((r, i) => {
    const cx = m.l + slot * i + slot / 2, x = cx - bw / 2;
    s += `<g class="hit" data-tip="${esc(r.tip)}"><rect class="hit-r" x="${f1(m.l + slot * i)}" y="${m.t}" width="${f1(slot)}" height="${ih}"/>`;
    if (isNum(r.value) && r.value > 0) s += `<path class="bar${r.over ? ' bar-over' : ''}" d="${barPath(x, Y(r.value), bw, base)}"/>`;
    s += '</g>';
    if ((n - 1 - i) % labelEvery === 0) s += `<text class="ax ax-mid" x="${f1(cx)}" y="${h - 6}">${esc(r.label)}</text>`;
  });
  s += `<line class="baseline" x1="${m.l}" x2="${f1(m.l + iw)}" y1="${base}" y2="${base}"/>`;
  if (ref) s += `<line class="refline" x1="${m.l}" x2="${f1(m.l + iw)}" y1="${f1(Y(ref.y))}" y2="${f1(Y(ref.y))}"/><text class="reflabel" x="${f1(m.l + iw)}" y="${f1(Y(ref.y) - 4)}" text-anchor="end">${esc(ref.label)}</text>`;
  return svg(w, h, s);
}
/** One horizontal bar split by risk level, with a 2px gap between parts. */
function stackBar(w, area, counts) {
  const order = ['low', 'moderate', 'high', 'unknown'].filter((k) => counts[k]);
  const total = order.reduce((a, k) => a + counts[k], 0), h = 16;
  if (!total) return svg(w, h, `<rect class="bar-track" x="0" y="0" width="${w}" height="${h}" rx="4"/>`);
  let x = 0, s = '';
  const room = w - 2 * (order.length - 1);
  for (const k of order) {
    const sw = (counts[k] / total) * room;
    s += `<g class="hit" data-tip="${esc(`${AREA[area]}: ${counts[k]} ${LEVEL[k].toLowerCase()} (${Math.round((100 * counts[k]) / total)}%)`)}"><rect class="seg-${k}" x="${f1(x)}" y="0" width="${f1(Math.max(1, sw))}" height="${h}" rx="3"/></g>`;
    x += sw + 2;
  }
  return svg(w, h, s);
}
/** A thin meter for a value out of max (scales with its box). */
const meter = (v, max, cls) => raw(`<svg class="meter" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="meter-track" width="100" height="8" rx="3"/>`
  + `<rect class="${cls}" width="${f1(Math.max(0, Math.min(100, (100 * (isNum(v) ? v : 0)) / (max || 1))))}" height="8" rx="3"/></svg>`);
function ring(r) {
  const lv = lvKey(r?.level), v = isNum(r?.score) ? Math.max(0, Math.min(100, r.score)) : 0, C = 2 * Math.PI * 36;
  return raw(`<svg class="ring" viewBox="0 0 86 86" aria-hidden="true" focusable="false"><circle class="ring-track" cx="43" cy="43" r="36" stroke-width="8"/>`
    + `<circle class="ring-val st-lv-${lv}" cx="43" cy="43" r="36" stroke-width="8" stroke-dasharray="${f1((C * v) / 100)} ${f1(C)}" transform="rotate(-90 43 43)"/>`
    + `<text class="ring-num" x="43" y="50" text-anchor="middle">${isNum(r?.score) ? esc(r.score) : '—'}</text><text class="ring-sub" x="43" y="63" text-anchor="middle">of 100</text></svg>`);
}
/** Ticks from 0 to a round top that covers the data. */
function niceTop(max, steps = [5, 10, 15, 20, 30, 40, 60, 80, 100, 120]) { return steps.find((s) => s >= max) || Math.ceil(max / 50) * 50; }
/** 0..top in 2 to 5 equal whole-number steps. */
function ticksFor(top) {
  const n = [4, 3, 5, 2].find((k) => Number.isInteger(top / k)) || 4;
  return Array.from({ length: n + 1 }, (_, i) => f1((top * i) / n));
}

// ---- the patient's trend charts (also used, smaller, in the print summary)
function trendRows(reports) {
  return [...reports].reverse().map((r) => ({ ...r, x: dateOnly(r.periodEnd), s: r.summary || {} }));
}
function scoreChart(rows, w, h) {
  return lineChart(w, { rows, h, yMax: 100, ticks: [0, 35, 60, 100], right: 62,
    bands: [{ from: 35, to: 60, cls: 'moderate' }, { from: 60, to: 100, cls: 'high' }],
    series: AREAS.map((a) => ({ key: SERIES[a], name: AREA[a], get: (r) => r.risk?.[a]?.score })),
    tip: (r) => [period(r), ...AREAS.map((a) => `${AREA[a]}: ${r.risk?.[a]?.score ?? '—'} (${LEVEL[lvKey(r.risk?.[a]?.level)].toLowerCase()})`)].join('\n') });
}
function blinkChart(rows, w, h) {
  const top = niceTop(Math.max(10, ...rows.flatMap((r) => [r.s.blinkRate, r.s.blinkBase]).filter(isNum)) + 1);
  return lineChart(w, { rows, h, yMax: top, ticks: ticksFor(top), right: 74, endFmt: (v) => fmtN(v, 1),
    series: [{ key: 's1', name: 'Playing', get: (r) => r.s.blinkRate }, { key: 'ref', name: 'At rest', get: (r) => r.s.blinkBase }],
    tip: (r) => `${period(r)}\nWhile playing: ${fmtN(r.s.blinkRate, 1)} a minute\nAt rest: ${fmtN(r.s.blinkBase, 1)} a minute`
      + (isNum(r.s.blinkRate) && isNum(r.s.blinkBase) ? `\n${Math.round((100 * r.s.blinkRate) / r.s.blinkBase)}% of resting` : '') });
}
function neckChart(rows, w, h) {
  const top = niceTop(Math.max(60, ...rows.map((r) => r.s.neckDeg).filter(isNum)), [60, 75, 90]);
  return lineChart(w, { rows, h, yMax: top, ticks: top === 60 ? [0, 15, 30, 45, 60] : ticksFor(top), fmt: (v) => `${fmtN(v)}°`, right: 92,
    refs: [{ y: 25, label: 'Flag above 25°' }], endFmt: (v) => `${fmtN(v)}° ≈ ${fmtN(neckLoadKg(v))} kg`,
    series: [{ key: 's1', name: '', get: (r) => r.s.neckDeg }],
    tip: (r) => `${period(r)}\nAverage head bend: ${fmtN(r.s.neckDeg)}°` + (isNum(r.s.neckDeg) ? `\nAbout ${fmtN(neckLoadKg(r.s.neckDeg))} kg on the neck (5 kg upright)` : '') });
}
function hoursChart(rows, w, h) {
  const hours = rows.map((r) => (isNum(r.s.watchedMinPerDay) ? r.s.watchedMinPerDay / 60 : null));
  const top = niceTop(Math.max(6, ...hours.filter(isNum)), [6, 8, 12, 16, 24]);
  return barChart(w, { rows: rows.map((r, i) => ({ label: fmtDay(r.x), value: hours[i], over: hours[i] >= 4,
    tip: `${period(r)}\n${isNum(hours[i]) ? `${fmtN(hours[i], 1)} hours a day` : 'Not measured'}` })),
  h, yMax: top, ticks: ticksFor(top), fmt: (v) => `${fmtN(v)} h`, ref: { y: 4, label: '4 h' },
  labelEvery: Math.ceil(rows.length / Math.max(2, Math.floor((w - 42) / 56))) });
}

// ================================================================ shell: sidebar, theme, router
function applyTheme(t) {
  document.documentElement.dataset.bsTheme = t;
  const b = $('#theme-btn');
  if (b) {
    b.setAttribute('aria-pressed', String(t === 'dark'));
    b.title = t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    b.firstElementChild.className = `bi ${t === 'dark' ? 'bi-sun' : 'bi-moon'}`;
  }
}
function toggleTheme() {
  const t = document.documentElement.dataset.bsTheme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('cd.theme', t);
  applyTheme(t);
}
function toggleRail() { localStorage.setItem('cd.rail', document.body.classList.toggle('nav-rail') ? '1' : '0'); }
function openNav() {
  document.body.classList.add('nav-open');
  $('.nav-backdrop').hidden = false;
  $('.menu-btn').setAttribute('aria-expanded', 'true');
  $('.nav-list a')?.focus();
}
function closeNav() {
  if (!document.body.classList.contains('nav-open')) return;
  document.body.classList.remove('nav-open');
  $('.nav-backdrop').hidden = true;
  $('.menu-btn').setAttribute('aria-expanded', 'false');
}
function showAuth() { $('#auth').hidden = false; $('#shell').hidden = true; }
function updateWho() {
  const d = session.doctor;
  mount($('#who'), d ? html`<strong>${d.name || d.email}</strong><span>${d.role === 'patient' ? (d.name ? d.email : '') : [d.specialty, d.clinic].filter(Boolean).join(' · ')}</span>` : '');
  $$('.nav-list [data-role]').forEach((a) => { a.hidden = a.dataset.role !== session.role; });
}
function showShell(section, crumbs, title) {
  $('#auth').hidden = true;
  $('#shell').hidden = false;
  $$('.nav-list a').forEach((a) => (a.dataset.nav === section ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  updateWho();
  setCrumbs(crumbs);
  document.title = `${title} · Cooldown Care`;
  closeNav();
}
function setCrumbs(items) {
  mount($('#crumbs'), items.map(([label, href], i) => (href
    ? html`<a href="${href}">${label}</a><i class="bi bi-chevron-right small" aria-hidden="true"></i>`
    : html`<span class="here" ${i === items.length - 1 ? raw('aria-current="page"') : ''}>${label}</span>`)));
}
async function refreshBadge(list) {
  try {
    const open = list || (await api('/doctor/alerts?open=true'));
    const b = $('#alert-badge'), urgent = open.filter((a) => a.severity === 'urgent').length;
    b.hidden = !open.length;
    b.textContent = open.length > 99 ? '99+' : String(open.length);
    b.classList.toggle('urgent', urgent > 0);
    b.title = `${plural(open.length, 'open alert')}${urgent ? `, ${urgent} urgent` : ''}`;
  } catch { /* the badge is a convenience: never block a page on it */ }
}
const ROUTES = [ // address, page, who it is for
  [/^#\/signin$/, viewSignIn, 'public'],
  [/^#\/signup$/, viewSignUp, 'public'],
  [/^#\/my\/signin$/, viewMySignIn, 'public'],
  [/^#\/my\/signup$/, viewMySignUp, 'public'],
  [/^#\/my$/, viewMy, 'patient'],
  [/^#\/my\/account$/, viewMyAccount, 'patient'],
  [/^#\/overview$/, viewOverview, 'doctor'],
  [/^#\/patients$/, viewPatients, 'doctor'],
  [/^#\/patients\/([A-Za-z0-9]{6,64})$/, viewPatient, 'doctor'],
  [/^#\/alerts$/, viewAlerts, 'doctor'],
  [/^#\/about$/, viewAbout, 'any'],
];
let firstRoute = true;
async function route() {
  const hash = location.hash, hit = ROUTES.find(([re]) => re.test(hash)), isPublic = hit?.[2] === 'public';
  if (!hit || (session.token ? ![session.role, 'any'].includes(hit[2]) : !isPublic)) {
    location.replace(session.token ? home() : signInPage());
    return;
  }
  const seq = ++state.seq;
  pendingCharts.clear();
  closeDialog();
  $('#tip').hidden = true;
  if (!firstRoute) window.scrollTo(0, 0);
  try {
    await hit[1](seq, ...hash.match(hit[0]).slice(1));
  } catch (e) {
    if (live(seq)) showError(e);
  }
  if (!firstRoute && !isPublic && live(seq)) main().focus({ preventScroll: true });
  firstRoute = false;
}

// ================================================================ sign in, create account
/** The two sides of the site, at the top of every sign-in form. */
const sides = (mine, page) => html`<nav class="sides" aria-label="Who are you?">
  <a href="#/my/${page}" ${mine === 'patient' ? raw('aria-current="page"') : ''}><i class="bi bi-phone" aria-hidden="true"></i>I use the app</a>
  <a href="#/${page}" ${mine === 'doctor' ? raw('aria-current="page"') : ''}><i class="bi bi-clipboard2-pulse" aria-hidden="true"></i>I'm a clinician</a></nav>`;
function viewSignIn() {
  showAuth();
  document.title = 'Sign in · Cooldown Care';
  const msg = state.authMsg;
  state.authMsg = '';
  mount($('#auth-card'), html`<form data-form="signin" novalidate>${sides('doctor', 'signin')}
    <h2>Clinician sign in</h2>
    <p class="muted mb-4">For clinicians reviewing Cooldown screening reports.</p>
    ${msg ? html`<p class="form-note" role="status">${msg}</p>` : ''}
    <div class="mb-3"><label class="form-label" for="si-email">Email</label>
      <input class="form-control" id="si-email" name="email" type="email" autocomplete="username" required></div>
    <div class="mb-3"><label class="form-label" for="si-pw">Password</label>
      <input class="form-control" id="si-pw" name="password" type="password" autocomplete="current-password" required></div>
    <div class="form-error mb-3" role="alert" hidden></div>
    <button class="btn btn-primary w-100" type="submit">Sign in</button>
    <p class="switch">New to Cooldown Care? <a href="#/signup">Create an account</a></p>
  </form>`);
  $('#si-email')?.focus();
}
function viewSignUp() {
  showAuth();
  document.title = 'Create account · Cooldown Care';
  mount($('#auth-card'), html`<form data-form="signup" novalidate>${sides('doctor', 'signup')}
    <h2>Create a clinician account</h2>
    <p class="muted mb-4">You need your clinic's sign-up code. Patients link to you with their own share code.</p>
    <div class="mb-3"><label class="form-label" for="su-name">Full name</label>
      <input class="form-control" id="su-name" name="name" autocomplete="name" minlength="2" maxlength="100" required></div>
    <div class="row g-2 mb-3">
      <div class="col-sm-6"><label class="form-label" for="su-clinic">Clinic</label>
        <input class="form-control" id="su-clinic" name="clinic" autocomplete="organization" maxlength="120"></div>
      <div class="col-sm-6"><label class="form-label" for="su-spec">Specialty</label>
        <input class="form-control" id="su-spec" name="specialty" maxlength="80" list="specialties">
        <datalist id="specialties"><option value="Optometry"><option value="Ophthalmology"><option value="Physiotherapy"><option value="General practice"><option value="Paediatrics"><option value="Sports medicine"></datalist></div>
    </div>
    <div class="mb-3"><label class="form-label" for="su-email">Work email</label>
      <input class="form-control" id="su-email" name="email" type="email" autocomplete="email" required></div>
    <div class="mb-3"><label class="form-label" for="su-pw">Password</label>
      <input class="form-control" id="su-pw" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required aria-describedby="su-pw-help">
      <div class="form-text" id="su-pw-help">At least 10 characters.</div></div>
    <div class="mb-3"><label class="form-label" for="su-code">Clinic sign-up code</label>
      <input class="form-control" id="su-code" name="signupCode" autocomplete="off" required></div>
    <div class="form-error mb-3" role="alert" hidden></div>
    <button class="btn btn-primary w-100" type="submit">Create account</button>
    <p class="switch">Already have an account? <a href="#/signin">Sign in</a></p>
  </form>`);
  $('#su-name')?.focus();
}
const AGE_BANDS = ['under-13', '13-17', '18-24', '25-34', '35-44', '45-59', '60+'];
function viewMySignIn() {
  showAuth();
  document.title = 'Sign in · Cooldown Care';
  const msg = state.authMsg;
  state.authMsg = '';
  mount($('#auth-card'), html`<form data-form="my-signin" novalidate>${sides('patient', 'signin')}
    <h2>Sign in</h2>
    <p class="muted mb-4">See your check-ups, connect your phone, and choose your doctors.</p>
    ${msg ? html`<p class="form-note" role="status">${msg}</p>` : ''}
    <div class="mb-3"><label class="form-label" for="ms-email">Email</label>
      <input class="form-control" id="ms-email" name="email" type="email" autocomplete="username" required></div>
    <div class="mb-3"><label class="form-label" for="ms-pw">Password</label>
      <input class="form-control" id="ms-pw" name="password" type="password" autocomplete="current-password" required></div>
    <div class="form-error mb-3" role="alert" hidden></div>
    <button class="btn btn-primary w-100" type="submit">Sign in</button>
    <p class="switch">New here? <a href="#/my/signup">Create your account</a></p>
  </form>`);
  $('#ms-email')?.focus();
}
function viewMySignUp() {
  showAuth();
  document.title = 'Create your account · Cooldown Care';
  mount($('#auth-card'), html`<form data-form="my-signup" novalidate>${sides('patient', 'signup')}
    <h2>Create your account</h2>
    <p class="muted mb-4">Then connect the Cooldown app, and your check-ups are saved here.</p>
    <div class="mb-3"><label class="form-label" for="mu-email">Email</label>
      <input class="form-control" id="mu-email" name="email" type="email" autocomplete="email" required></div>
    <div class="mb-3"><label class="form-label" for="mu-pw">Password</label>
      <input class="form-control" id="mu-pw" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required aria-describedby="mu-pw-help">
      <div class="form-text" id="mu-pw-help">At least 10 characters. Keep it safe: it cannot be reset by email yet.</div></div>
    <div class="mb-3"><label class="form-label" for="mu-name">Name your doctor will see (optional)</label>
      <input class="form-control" id="mu-name" name="nickname" autocomplete="nickname" maxlength="60"></div>
    <div class="row g-2 mb-3">
      <div class="col-sm-6"><label class="form-label" for="mu-age">Age</label>
        <select class="form-select" id="mu-age" name="ageBand"><option value="">Prefer not to say</option>${AGE_BANDS.map((a) => html`<option value="${a}">${a === 'under-13' ? 'Under 13' : a}</option>`)}</select></div>
      <div class="col-sm-6"><label class="form-label" for="mu-sex">Sex</label>
        <select class="form-select" id="mu-sex" name="sex"><option value="">Prefer not to say</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></div>
    </div>
    <div class="form-check mb-3"><input class="form-check-input" type="checkbox" id="mu-agree" name="consent">
      <label class="form-check-label small" for="mu-agree">I agree to my check-ups being saved here: screen time, blinks, distance, neck angle, late-night use, scores and my answers. Never camera images. Only doctors I give my share code to can see them, and I can delete everything at any time. If I am under 18, a parent or guardian agrees too.</label></div>
    <div class="form-error mb-3" role="alert" hidden></div>
    <button class="btn btn-primary w-100" type="submit">Create account</button>
    <p class="switch">Already have an account? <a href="#/my/signin">Sign in</a></p>
  </form>`);
  $('#mu-email')?.focus();
}

// ================================================================ the app user's own pages
async function loadMe(seq) {
  const [p, reports] = await Promise.all([api('/patients/me'), api('/patients/me/reports?limit=60'), screening().catch(() => null)]);
  if (!live(seq)) return false;
  state.connect = null;
  state.detail = { p, reports };
  return true;
}
async function viewMy(seq) {
  showShell('my', [['My health']], 'My health');
  mount(main(), loadingView('Loading your check-ups…'));
  if (!(await loadMe(seq))) return;
  const { p, reports } = state.detail, latest = reports[0];
  mount(main(), html`<div class="page-head"><div><h1>${p.nickname ? `Hello, ${p.nickname}` : 'My health'}</h1><p class="sub">${latest ? html`Your latest check-up: ${period(latest)}` : 'Your check-ups from the Cooldown app appear here.'}</p></div></div>
    ${p.phone ? '' : html`<section class="card-x mb-3" id="connect" aria-labelledby="cn-h"></section>`}
    ${latest ? html`
      ${(latest.selfReport?.symptoms || []).some((x) => RED_FLAGS.has(x)) ? html`<div class="banner banner-demo" role="note"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i><div><strong>See an eye doctor soon.</strong> You reported a symptom that screen use does not explain.</div></div>` : ''}
      <div class="risk-cards">${AREAS.map((a) => riskCard(a, latest.risk?.[a], reports[1]?.risk?.[a]))}</div>
      <div class="stack">
        <section class="card-x" aria-labelledby="mf-h"><header><h2 id="mf-h">What stood out</h2><span class="aside">${period(latest)}</span></header>
          <p class="small muted">Screening to help you and your doctor, not a diagnosis.</p>${findingsList(latest.findings)}</section>
        <section class="card-x" aria-labelledby="mm-h"><header><h2 id="mm-h">Measurements</h2><span class="aside">Measured on your phone</span></header>${measures(latest.summary)}</section>
        <section class="card-x" aria-labelledby="mt-h"><header><h2 id="mt-h">Trends</h2><span class="aside">${plural(reports.length, 'check-up')}</span></header>${trends(trendRows(reports))}</section>
        <section class="card-x flush" aria-labelledby="mh-h"><header><h2 id="mh-h">All check-ups</h2><span class="aside">Select one to see it</span></header>${historyTable(reports)}</section>
      </div>`
      : p.phone ? html`<section class="card-x empty"><i class="bi bi-clipboard2-pulse" aria-hidden="true"></i><h2>No check-ups yet</h2><p>Your phone is connected. In the app, open <b>Reports</b>, then <b>Health check-up</b>, and run one. It shows up here by itself.</p></section>` : ''}`);
  if (p.phone) waitForReports(seq, p.reports);
  else renderConnect();
}
/** Shows a new check-up soon after the phone saves it, while this page is open and in view. */
async function waitForReports(seq, count) {
  for (;;) {
    await new Promise((r) => setTimeout(r, 10000));
    if (!live(seq)) return;
    if (document.hidden || dlg()?.open) continue;
    const p = await api('/patients/me').catch(() => null);
    if (!live(seq)) return;
    if (p && p.reports !== count) { toast('New check-up saved.'); route(); return; }
  }
}
/** Getting a phone connected: how, and then the one-time code, while waiting for the phone to use it. */
function renderConnect() {
  const el = $('#connect'), cn = state.connect;
  const onPhone = /Android/i.test(navigator.userAgent);
  mount(el, html`<header><h2 id="cn-h"><i class="bi bi-phone me-1" aria-hidden="true"></i>Connect your phone</h2></header>
    ${cn ? html`<p class="mb-1">${onPhone ? 'On this phone, tap the button. On another phone, type this code in the app.' : 'In the app, open the account screen and type this code.'}</p>
        <div class="connect-code" aria-label="Code ${cn.code.split('').join(' ')}">${cn.code}</div>
        ${onPhone ? html`<p><a class="btn btn-primary" href="cooldown://connect/${cn.code}"><i class="bi bi-box-arrow-up-right me-1" aria-hidden="true"></i>Open Cooldown</a></p>` : ''}
        <p class="small muted" role="status"><span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Waiting for your phone. The code works once, for ${cn.minutes} minutes.</p>
        <button type="button" class="btn btn-quiet btn-sm" data-action="connect-code">New code</button>`
      : html`<ol class="steps"><li>Install <b>Cooldown</b> on your Android phone and open it.</li>
          <li>In the app, go to <b>Connect your account</b>. It is in the welcome guide, and later under <b>Me</b>.</li>
          <li>Get a code here and type it in the app.</li></ol>
        <button type="button" class="btn btn-primary" data-action="connect-code">Get my code</button>`}`);
}
async function getConnectCode(btn) {
  const seq = state.seq;
  setBusy(btn, true);
  try {
    const cn = await api('/accounts/connect-code', { method: 'POST' });
    if (!live(seq)) return;
    state.connect = cn;
    renderConnect();
    waitForPhone(seq, cn, Date.now() + cn.minutes * 60000);
  } catch (e) { setBusy(btn, false); toast(e.message, 'err'); }
}
/** Asks every few seconds whether the phone has used this code, until it has, it runs out, or the page changes. */
async function waitForPhone(seq, cn, until) {
  const before = state.detail?.p.phoneAt;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 3000));
    if (!live(seq) || state.connect !== cn) return;
    const p = await api('/patients/me').catch(() => null);
    if (!live(seq) || state.connect !== cn) return;
    if (p?.phone && p.phoneAt !== before) {
      state.connect = null;
      toast(`${p.phone} is connected.`);
      route();
      return;
    }
  }
  state.connect = null;
  renderConnect();
  toast('The code has run out. Get a new one.', 'err');
}
async function viewMyAccount(seq) {
  showShell('my-account', [['Phone and doctors']], 'Phone and doctors');
  mount(main(), loadingView());
  if (!(await loadMe(seq))) return;
  const { p } = state.detail;
  mount(main(), html`<div class="page-head"><div><h1>Phone and doctors</h1><p class="sub">What is connected, and who can see your check-ups.</p></div></div>
    <div class="grid grid-2">
      ${p.phone ? html`<section class="card-x" aria-labelledby="ph-h"><header><h2 id="ph-h"><i class="bi bi-phone me-1" aria-hidden="true"></i>Your phone</h2></header>
          <p><b>${p.phone}</b> <span class="lvl lvl-low">Connected</span><br><span class="small muted">Since ${fmtDateTime(ts(p.phoneAt))} · ${plural(p.reports, 'check-up')} saved</span></p>
          <p class="small muted">Got a new phone? Disconnect this one, then connect the new one. Your check-ups stay here.</p>
          <button type="button" class="btn btn-quiet btn-sm" data-action="my-disconnect">Disconnect this phone</button></section>`
        : html`<section class="card-x" id="connect" aria-labelledby="cn-h"></section>`}
      <section class="card-x" aria-labelledby="sh-h"><header><h2 id="sh-h"><i class="bi bi-person-badge me-1" aria-hidden="true"></i>Share with a doctor</h2></header>
        <p class="mb-1">Give your doctor this code. They add it in their dashboard and then see your check-ups, old and new.</p>
        <div class="connect-code" aria-label="Share code ${p.shareCode.split('').join(' ')}">${p.shareCode}</div>
        <h3 class="small-caps mb-2">Doctors who can see your check-ups</h3>
        ${p.doctors.length ? html`<ul class="doc-list">${p.doctors.map((d) => html`<li><span><b>${d.name}</b><br><span class="small muted">${[d.specialty, d.clinic].filter(Boolean).join(' · ')}</span></span>
            <button type="button" class="btn btn-quiet btn-sm" data-action="my-revoke" data-id="${d.linkId}" data-name="${d.name}">Stop sharing</button></li>`)}</ul>` : html`<p class="muted">Nobody yet.</p>`}
        <button type="button" class="btn btn-quiet btn-sm mt-2" data-action="my-new-code">Make a new share code</button></section>
      <section class="card-x" aria-labelledby="ac-h"><header><h2 id="ac-h"><i class="bi bi-person-circle me-1" aria-hidden="true"></i>Your account</h2></header>
        <dl class="kv mb-3"><dt>Email</dt><dd>${p.email}</dd><dt>Name</dt><dd>${p.nickname || 'Not given'}</dd><dt>Agreed on</dt><dd>${fmtDate(ts(p.consentAt))}</dd></dl>
        <p class="small muted">Doctors see your name, age band and sex, but not your email.</p>
        <button type="button" class="btn btn-outline-danger btn-sm" data-action="my-delete">Delete my account and data</button></section>
    </div>`);
  if (!p.phone) renderConnect();
}
/** Ask first, do it, say so, and show the page again. */
async function myChange(ask, path, method, done) {
  if (!(await confirmBox(ask))) return;
  try { await api(path, { method }); toast(done); route(); } catch (e) { toast(e.message, 'err'); }
}
async function myDelete() {
  if (!(await confirmBox({ title: 'Delete your account?', body: "This deletes your account, every check-up saved here and your doctors' notes about you. It cannot be undone. What is on your phone stays there.", ok: 'Delete everything', danger: true }))) return;
  try {
    await api('/patients/me', { method: 'DELETE' });
    signOut();
    toast('Your account and everything in it are deleted.');
  } catch (e) { toast(e.message, 'err'); }
}

// ================================================================ overview
async function viewOverview(seq) {
  showShell('overview', [['Overview']], 'Overview');
  mount(main(), loadingView('Loading your panel…'));
  const [an, alerts, rows] = await Promise.all([api('/doctor/analytics'), api('/doctor/alerts?open=true'), api('/doctor/patients')]);
  if (!live(seq)) return;
  refreshBadge(alerts);
  const d = session.doctor || {}, hour = new Date().getHours();
  const hello = `${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}${d.name ? `, ${d.name}` : ''}`;
  const head = html`<div class="page-head"><div><h1>Overview</h1><p class="sub">${hello}. ${new Date().toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' })}.</p></div>
    <div class="actions"><button type="button" class="btn btn-primary" data-action="add-patient"><i class="bi bi-person-plus me-1" aria-hidden="true"></i>Add patient</button></div></div>`;
  if (!rows.length) {
    mount(main(), html`${head}<section class="card-x empty"><i class="bi bi-people" aria-hidden="true"></i><h2>No patients yet</h2>
      <p>When a patient chooses to share from the Cooldown app, they get a share code. Enter it here to see their screening reports.</p>
      <button type="button" class="btn btn-primary" data-action="add-patient">Add your first patient</button></section>`);
    return;
  }
  const demo = rows.filter((r) => r.demo).length;
  const oa = an.openAlerts || {}, openTotal = Object.values(oa).reduce((a, b) => a + b, 0);
  const lv = an.riskLevels || {}, withReports = rows.filter((r) => r.risk).length;
  const days = Array.from({ length: 30 }, (_, i) => { const t = new Date(); t.setUTCDate(t.getUTCDate() - (29 - i)); return t.toISOString().slice(0, 10); });
  const perDay = days.map((k) => ({ k, v: an.reportsPerDay?.[k] || 0 }));
  const reports30 = perDay.reduce((a, x) => a + x.v, 0);
  const dayTop = niceTop(Math.max(4, ...perDay.map((x) => x.v)), [4, 8, 12, 20, 40, 60, 80, 100, 200, 400, 800]);
  const attention = needsAttention(rows, alerts);
  const top = an.topFindings || [], topMax = Math.max(1, withReports);
  const kpi = (icon, label, value, foot, { href = '', action = '', sort = '', cls = '' } = {}) => {
    const inner = html`<span class="label"><i class="bi ${icon}" aria-hidden="true"></i>${label}</span><span class="kpi-value">${value}</span><span class="foot">${foot}</span>`;
    return href ? html`<a class="kpi ${cls}" href="${href}" ${action ? raw(`data-action="${action}" data-sort="${sort}"`) : ''}>${inner}</a>` : html`<div class="kpi ${cls}">${inner}</div>`;
  };
  const sevFoot = ['urgent', 'high', 'warn', 'info'].filter((k) => oa[k]).map((k) => `${oa[k]} ${SEVERITY[k].toLowerCase()}`).join(' · ') || 'None open';
  const avg = an.averages || {};
  const avgItem = (label, value, sub = '') => html`<div><dt>${label}</dt><dd>${value}${sub ? html` <small>${sub}</small>` : ''}</dd></div>`;
  mount(main(), html`${head}
    ${demo ? html`<div class="banner banner-demo" role="note"><i class="bi bi-cone-striped" aria-hidden="true"></i><div><strong>This panel contains demo data.</strong>
      ${plural(demo, 'patient')} marked <em>Demo</em> ${demo === 1 ? 'is' : 'are'} made up for demonstration: not real people or real measurements.</div></div>` : ''}
    <div class="kpis">
      ${kpi('bi-people', 'Patients', an.patients, `${an.byStatus?.new || 0} new · ${an.byStatus?.follow_up || 0} in follow-up`, { href: '#/patients' })}
      ${kpi('bi-bell', 'Open alerts', openTotal, sevFoot, { href: '#/alerts', cls: oa.urgent ? 'alarm' : '' })}
      ${kpi('bi-calendar-check', 'Follow-ups due', an.followUpsDue || 0, 'Today or overdue', { href: '#/patients', action: 'goto-sort', sort: 'followup', cls: an.followUpsDue ? 'warm' : '' })}
      ${kpi('bi-eye', 'High eye risk', lv.eye?.high || 0, `of ${withReports} with reports`, { href: '#/patients', action: 'goto-sort', sort: 'eye' })}
      ${kpi('bi-person-standing', 'High neck risk', lv.neck?.high || 0, `of ${withReports} with reports`, { href: '#/patients', action: 'goto-sort', sort: 'neck' })}
      ${kpi('bi-file-earmark-medical', 'Reports, 30 days', reports30, 'Shared by your patients')}
    </div>
    <div class="ov">
      <section class="card-x" aria-labelledby="attn-h"><header><h2 id="attn-h">Needs attention</h2><span class="aside">Urgent and high alerts, follow-ups due, high priority</span></header>
        ${attention.length ? html`<ul class="attn">${attention.slice(0, 8).map(({ p, reasons }) => html`<li>
          <div class="who-cell"><a href="#/patients/${p.patientId}" class="fw-medium">${p.nickname}</a> ${demoBadge(p.demo)}<div class="small muted">${[p.ageBand, p.sex].filter(Boolean).join(' · ') || '—'} · ${statusBadge(p.status)}</div></div>
          <div class="why">${reasons}</div>
          <a class="btn btn-sm btn-quiet" href="#/patients/${p.patientId}" aria-label="Review ${p.nickname}">Review</a></li>`)}</ul>
          ${attention.length > 8 ? html`<p class="mt-2 mb-0 small"><a href="#/patients">${attention.length - 8} more in Patients</a></p>` : ''}`
        : html`<p class="muted mb-0"><i class="bi bi-check2-circle me-1" aria-hidden="true"></i>Nobody needs attention right now.</p>`}
      </section>
      <section class="card-x" aria-labelledby="dist-h"><header><h2 id="dist-h">Risk levels</h2><span class="aside">Latest report per patient</span></header>
        <div class="dist">${AREAS.map((a) => { const c = lv[a] || {}; return html`<div class="dist-row"><div class="dist-top"><span class="area"><i class="bi ${AREA_ICON[a]}" aria-hidden="true"></i>${AREA[a]}</span>
          <span class="dist-legend">${['low', 'moderate', 'high', 'unknown'].filter((k) => c[k] || k !== 'unknown').map((k) => html`<span class="key key-${k}">${LEVEL[k]} ${c[k] || 0}</span>`)}</span></div>
          ${chart((w) => stackBar(w, a, c), `${AREA[a]}: ${['low', 'moderate', 'high', 'unknown'].filter((k) => c[k]).map((k) => `${c[k]} ${LEVEL[k].toLowerCase()}`).join(', ')}`)}</div>`; })}</div>
        <p class="small muted mt-3 mb-0">Low under 35, moderate 35 to 59, high 60 and over (0-100). Screening levels, not diagnoses.</p>
      </section>
      <section class="card-x" aria-labelledby="rpd-h"><header><h2 id="rpd-h">Reports received</h2><span class="aside">Per day, last 30 days</span></header>
        ${chart((w) => barChart(w, { rows: perDay.map((x) => ({ label: fmtDay(dateOnly(x.k)), value: x.v, tip: `${fmtDate(dateOnly(x.k))}\n${plural(x.v, 'report')}` })),
          yMax: dayTop, ticks: ticksFor(dayTop), labelEvery: 7 }),
        `Reports per day over the last 30 days: ${reports30} in total`)}
      </section>
      <section class="card-x" aria-labelledby="tf-h"><header><h2 id="tf-h">Commonest findings</h2><span class="aside">Patients with each, latest report</span></header>
        ${top.length ? html`<ul class="findbars">${top.map(([title, n]) => html`<li><span>${title}</span><span class="num">${n}</span>${meter(n, topMax, 'fill-brand')}</li>`)}</ul>`
          : html`<p class="muted mb-0">No findings in the latest reports.</p>`}
      </section>
      <section class="card-x" aria-labelledby="pipe-h"><header><h2 id="pipe-h">Care pipeline</h2><span class="aside">Your status for each patient</span></header>
        <div class="pipe-strip">${STATUSES.map((s) => html`<a href="#/patients" data-action="goto-status" data-status="${s}">${statusBadge(s)}<span class="num">${an.byStatus?.[s] || 0}</span></a>`)}</div>
      </section>
      <section class="card-x" aria-labelledby="avg-h"><header><h2 id="avg-h">Panel averages</h2><span class="aside">Mean of each patient's latest report</span></header>
        <dl class="avg-grid">
          ${avgItem('Screen time a day', hm(avg.watchedMinPerDay))}
          ${avgItem('Blinks a minute', fmtN(avg.blinkRate, 1), isNum(avg.blinkBase) ? `vs ${fmtN(avg.blinkBase, 1)} at rest` : '')}
          ${avgItem('Blinks closing fully', isNum(avg.fullBlinkPct) ? `${fmtN(avg.fullBlinkPct)}%` : '—')}
          ${avgItem('Closer than 30 cm', isNum(avg.nearPct) ? `${fmtN(avg.nearPct)}%` : '—', 'of the time')}
          ${avgItem('Head bend', isNum(avg.neckDeg) ? `${fmtN(avg.neckDeg)}°` : '—', isNum(avg.neckDeg) ? `≈ ${fmtN(neckLoadKg(avg.neckDeg))} kg on the neck` : '')}
          ${avgItem('After 11 pm', isNum(avg.lateNightMinPerDay) ? `${fmtN(avg.lateNightMinPerDay)} min` : '—', 'a night')}
        </dl>
      </section>
    </div>`);
}
/** Patients with urgent or high open alerts, a follow-up due, or high priority; the most pressing first. */
function needsAttention(rows, alerts) {
  const by = new Map();
  for (const a of alerts) {
    const o = by.get(a.patientId) || { urgent: 0, high: 0 };
    if (a.severity in o) o[a.severity] += 1;
    by.set(a.patientId, o);
  }
  const today = todayISO();
  return rows.map((p) => {
    const al = by.get(p.patientId) || { urgent: 0, high: 0 };
    const due = p.nextFollowUp && p.nextFollowUp <= today ? daysUntil(p.nextFollowUp) : null;
    const reasons = [];
    if (al.urgent) reasons.push(html`<span class="sev sev-urgent"><i class="bi ${SEV_ICON.urgent}" aria-hidden="true"></i>${plural(al.urgent, 'urgent alert')}</span>`);
    if (al.high) reasons.push(html`<span class="sev sev-high"><i class="bi ${SEV_ICON.high}" aria-hidden="true"></i>${plural(al.high, 'high alert')}</span>`);
    if (due !== null) reasons.push(html`<span class="tag due"><i class="bi bi-calendar-event" aria-hidden="true"></i>${due === 0 ? 'Follow-up due today' : `Follow-up ${plural(-due, 'day')} overdue`}</span>`);
    if (p.priority === 'high') reasons.push(prioBadge('high'));
    return { p, reasons, rank: [-al.urgent, -al.high, due === null ? 1 : 0, p.priority === 'high' ? 0 : 1] };
  }).filter((x) => x.reasons.length).sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
    return 0;
  });
}

// ================================================================ patients: the CRM table and pipeline
const score = (r, a) => (isNum(r.risk?.[a]?.score) ? r.risk[a].score : -1);
const SORTS = {
  attention: ['Needs attention', (a, b) => a._i - b._i, 'none'],
  name: ['Name', (a, b) => a.nickname.localeCompare(b.nickname), 'ascending'],
  eye: ['Eye score', (a, b) => score(b, 'eye') - score(a, 'eye'), 'descending'],
  neck: ['Neck score', (a, b) => score(b, 'neck') - score(a, 'neck'), 'descending'],
  sleep: ['Sleep score', (a, b) => score(b, 'sleep') - score(a, 'sleep'), 'descending'],
  alerts: ['Open alerts', (a, b) => b.openAlerts - a.openAlerts, 'descending'],
  last: ['Last report', (a, b) => (b.lastReportAt || '').localeCompare(a.lastReportAt || ''), 'descending'],
  followup: ['Next follow-up', (a, b) => (a.nextFollowUp || '9999').localeCompare(b.nextFollowUp || '9999'), 'ascending'],
};
async function viewPatients(seq) {
  showShell('patients', [['Patients']], 'Patients');
  mount(main(), loadingView('Loading patients…'));
  const rows = await api('/doctor/patients');
  if (!live(seq)) return;
  rows.forEach((r, i) => { r._i = i; });
  state.rows = rows;
  renderPatients();
}
function renderPatients() {
  const st = state.patients, rows = state.rows;
  const demo = rows.filter((r) => r.demo).length;
  mount(main(), html`<div class="page-head"><div><h1>Patients</h1><p class="sub">${plural(rows.length, 'patient')} sharing screening reports with you${demo ? `, ${demo} of them demo` : ''}.</p></div>
    <div class="actions"><button type="button" class="btn btn-primary" data-action="add-patient"><i class="bi bi-person-plus me-1" aria-hidden="true"></i>Add patient</button></div></div>
    <div class="toolbar">
      <div class="search"><i class="bi bi-search" aria-hidden="true"></i><label class="visually-hidden" for="p-q">Search patients by nickname or tag</label>
        <input id="p-q" class="form-control" type="search" placeholder="Search nickname or tag" value="${st.q}" data-input="p-q" autocomplete="off"></div>
      <div class="seg" role="group" aria-label="View">
        <button type="button" data-action="set-view" data-view="table" aria-pressed="${st.view === 'table'}"><i class="bi bi-table" aria-hidden="true"></i>Table</button>
        <button type="button" data-action="set-view" data-view="pipeline" aria-pressed="${st.view === 'pipeline'}"><i class="bi bi-kanban" aria-hidden="true"></i>Pipeline</button></div>
      <label class="visually-hidden" for="p-sort">Sort by</label>
      <select id="p-sort" class="form-select sort" data-change="p-sort">${Object.entries(SORTS).map(([k, [label]]) => html`<option value="${k}" ${k === st.sort ? raw('selected') : ''}>Sort: ${label}</option>`)}</select>
    </div>
    <div id="p-body"></div>`);
  renderPatientBody();
}
function filteredRows() {
  const { q, sort, dir } = state.patients, ql = q.trim().toLowerCase();
  const rows = state.rows.filter((r) => !ql || r.nickname.toLowerCase().includes(ql) || (r.tags || []).some((t) => t.toLowerCase().includes(ql)));
  return rows.sort((a, b) => dir * SORTS[sort][1](a, b) || a._i - b._i);
}
function renderPatientBody() {
  const st = state.patients, all = filteredRows();
  const counts = Object.fromEntries(STATUSES.map((s) => [s, all.filter((r) => r.status === s).length]));
  const body = $('#p-body');
  if (!state.rows.length) {
    mount(body, html`<section class="card-x empty"><i class="bi bi-people" aria-hidden="true"></i><h2>No patients yet</h2>
      <p>Patients choose to share from the Cooldown app and read you an 8-character share code. Enter it to link them.</p>
      <button type="button" class="btn btn-primary" data-action="add-patient">Add patient</button></section>`);
    return;
  }
  if (st.view === 'pipeline') { mount(body, pipeline(all)); return; }
  const rows = st.status ? all.filter((r) => r.status === st.status) : all;
  mount(body, html`<div class="chip-row mb-3" role="group" aria-label="Filter by status">
      <button type="button" class="chip" data-action="status-filter" data-status="" aria-pressed="${!st.status}">All <span class="count">${all.length}</span></button>
      ${STATUSES.map((s) => html`<button type="button" class="chip" data-action="status-filter" data-status="${s}" aria-pressed="${st.status === s}">${STATUS[s]} <span class="count">${counts[s]}</span></button>`)}
    </div>
    ${rows.length ? patientTable(rows) : html`<section class="card-x empty"><i class="bi bi-search" aria-hidden="true"></i><h2>No matches</h2><p>No patient matches this search or filter.</p></section>`}`);
}
function patientTable(rows) {
  const { sort, dir } = state.patients;
  const th = (key, label) => {
    const on = sort === key, natural = SORTS[key][2];
    const ariaSort = on ? (dir === 1 ? natural : natural === 'ascending' ? 'descending' : 'ascending') : 'none';
    const icon = !on ? 'bi-arrow-down-up' : ariaSort === 'ascending' ? 'bi-sort-up' : 'bi-sort-down';
    return html`<th scope="col" aria-sort="${ariaSort}"><button type="button" data-action="sort" data-sort="${key}">${label}<i class="bi ${icon}" aria-hidden="true"></i></button></th>`;
  };
  const today = todayISO();
  return html`<p class="small muted mb-2">Scores 0-100 from each patient's latest report: Low under 35, Mod (moderate) 35-59, High 60 and over.</p>
  <div class="card-x flush"><div class="table-wrap"><table class="ptable">
    <caption class="visually-hidden">Patients, sorted by ${SORTS[sort][0].toLowerCase()}. Select a name to open the patient.</caption>
    <thead><tr>${th('name', 'Patient')}<th scope="col">Status</th>${th('eye', 'Eyes')}${th('neck', 'Neck')}${th('sleep', 'Sleep')}
      <th scope="col">Top finding</th>${th('alerts', 'Alerts')}${th('last', 'Last report')}${th('followup', 'Follow-up')}</tr></thead>
    <tbody>${rows.map((r) => { const lr = ts(r.lastReportAt); return html`<tr data-href="#/patients/${r.patientId}">
      <td><a class="pname" href="#/patients/${r.patientId}">${r.nickname}</a> ${demoBadge(r.demo)}
        <div class="meta">${[r.ageBand, r.sex].filter(Boolean).join(' · ') || 'Age and sex not given'}</div>
        ${r.tags?.length ? html`<div class="d-flex gap-1 flex-wrap mt-1">${r.tags.map((t) => html`<span class="tag">${t}</span>`)}</div>` : ''}</td>
      <td><div class="stack-cell">${statusBadge(r.status)}${prioBadge(r.priority)}</div></td>
      ${AREAS.map((a) => html`<td>${levelBadge(r.risk?.[a], { short: true })}</td>`)}
      <td><span class="finding" title="${r.topFindings?.[0] || ''}">${r.topFindings?.[0] || html`<span class="muted">None</span>`}</span>
        ${r.topFindings?.length > 1 ? html`<span class="meta">+${r.topFindings.length - 1} more</span>` : ''}</td>
      <td>${r.openAlerts ? html`<span class="alerts-count"><i class="bi bi-bell-fill" aria-hidden="true"></i>${r.openAlerts}</span>` : html`<span class="muted">0</span>`}</td>
      <td class="nowrap"><span title="${fmtDateTime(lr)}">${ago(lr, true)}</span></td>
      <td class="nowrap">${r.nextFollowUp ? html`<span class="${r.nextFollowUp <= today ? 'due' : ''}" title="${fmtDate(dateOnly(r.nextFollowUp))}">${fmtDay(dateOnly(r.nextFollowUp))}${r.nextFollowUp <= today ? html`<span class="visually-hidden"> (due)</span> <i class="bi bi-exclamation-circle" aria-hidden="true"></i>` : ''}</span>` : html`<span class="muted">—</span>`}</td>
    </tr>`; })}</tbody></table></div></div>`;
}
function pipeline(rows) {
  const today = todayISO();
  return html`<p class="small muted"><i class="bi bi-info-circle me-1" aria-hidden="true"></i>Drag a card to another column, or use its status menu, to move a patient.</p>
  <div class="board">${STATUSES.map((s) => { const list = rows.filter((r) => r.status === s); return html`<section class="col" data-drop="${s}" aria-labelledby="col-${s}">
    <header><span class="status st-${s}" id="col-${s}">${STATUS[s]}</span><span class="num">${list.length}</span></header>
    ${list.length ? list.map((r) => html`<article class="kcard" draggable="true" data-id="${r.patientId}" aria-label="${r.nickname}">
      <div class="top"><a href="#/patients/${r.patientId}" draggable="false">${r.nickname}</a> ${demoBadge(r.demo)} ${r.priority === 'high' ? prioBadge('high') : ''}</div>
      <div class="scores">${AREAS.map((a) => levelBadge(r.risk?.[a], { icon: AREA_ICON[a], short: true }))}</div>
      <div class="row-bot">
        ${r.openAlerts ? html`<span class="alerts-count"><i class="bi bi-bell-fill" aria-hidden="true"></i>${r.openAlerts}</span>` : ''}
        ${r.nextFollowUp ? html`<span class="${r.nextFollowUp <= today ? 'due' : ''}"><i class="bi bi-calendar-event" aria-hidden="true"></i> ${fmtDay(dateOnly(r.nextFollowUp))}</span>` : ''}
        <label class="visually-hidden" for="mv-${r.patientId}">Status for ${r.nickname}</label>
        <select id="mv-${r.patientId}" class="form-select" data-change="move" data-id="${r.patientId}">${STATUSES.map((o) => html`<option value="${o}" ${o === s ? raw('selected') : ''}>${STATUS[o]}</option>`)}</select>
      </div></article>`) : html`<p class="small muted text-center my-3">No patients</p>`}
  </section>`; })}</div>`;
}
async function movePatient(id, status) {
  const r = state.rows?.find((x) => x.patientId === id);
  if (!r || r.status === status) return;
  try {
    const out = await api(`/doctor/patients/${id}`, { method: 'PATCH', body: { status } });
    Object.assign(r, out);
    toast(`${r.nickname} moved to ${STATUS[stKey(status)]}`);
  } catch (e) { if (e.status !== 401) toast(e.message, 'err'); }
  if ($('#p-body')) { renderPatientBody(); $(`#mv-${id}`)?.focus(); }
}
function openAddPatient() {
  openDialog(html`<form data-form="add-patient" novalidate>${dlgHead('Add a patient')}
    <p class="muted mb-0">Patients choose to share from the Cooldown app, which shows them a share code. Ask them to read it to you. They can stop sharing at any time.</p>
    <div><label class="form-label" for="share-code">Share code</label>
      <input id="share-code" name="shareCode" class="form-control code-input" placeholder="XXXX-XXXX" maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" required autofocus data-input="share-code" aria-describedby="share-help">
      <div id="share-help" class="form-text">8 letters and digits. Codes never use 0, O, 1, I or L.</div></div>
    <div class="form-error" role="alert" hidden></div>
    <div class="dlg-foot"><button type="button" class="btn btn-quiet" data-action="dlg-close">Cancel</button><button class="btn btn-primary" type="submit">Link patient</button></div>
  </form>`);
}
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function formatCode(v) {
  const c = [...v.toUpperCase()].filter((ch) => CODE_CHARS.includes(ch)).join('').slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

// ================================================================ patient detail
async function viewPatient(seq, pid) {
  showShell('patients', [['Patients', '#/patients'], ['Patient']], 'Patient');
  mount(main(), loadingView('Loading the patient…'));
  const [p, reports, notes, alerts] = await Promise.all([api(`/doctor/patients/${pid}`), api(`/doctor/patients/${pid}/reports?limit=60`),
    api(`/doctor/patients/${pid}/notes`), api(`/doctor/alerts?open=false&patientId=${encodeURIComponent(pid)}`), screening().catch(() => null)]);
  if (!live(seq)) return;
  state.detail = { pid, p, reports, notes, alerts };
  renderPatient();
}
function renderPatient() {
  const { p, reports } = state.detail, latest = p.latest, prev = reports[1];
  setCrumbs([['Patients', '#/patients'], [p.nickname]]);
  document.title = `${p.nickname} · Cooldown Care`;
  const rows = trendRows(reports);
  mount(main(), html`
    ${p.demo ? html`<div class="banner banner-demo" role="note"><i class="bi bi-cone-striped" aria-hidden="true"></i><div><strong>Demo patient.</strong> Made-up data for demonstration: not a real person or real measurements.</div></div>` : ''}
    <section class="card-x" aria-label="Patient">
      <div class="p-head">
        <div class="avatar" aria-hidden="true">${(p.nickname || '?').slice(0, 1).toUpperCase()}</div>
        <div class="p-id"><h1>${p.nickname} ${demoBadge(p.demo)}</h1>
          <div class="p-meta">
            <span><i class="bi bi-person" aria-hidden="true"></i>${[p.ageBand ? `Age ${p.ageBand}` : '', cap(p.sex)].filter(Boolean).join(' · ') || 'Age and sex not given'}</span>
            <span><i class="bi bi-link-45deg" aria-hidden="true"></i>Sharing with you since ${fmtDate(ts(p.linkedAt))}</span>
            <span><i class="bi bi-clock-history" aria-hidden="true"></i>Last report ${ago(ts(p.lastReportAt))}</span>
            <span><i class="bi bi-files" aria-hidden="true"></i>${plural(p.reports || 0, 'report')}</span>
          </div></div>
        <div class="actions"><button type="button" class="btn btn-quiet" data-action="print" ${latest ? '' : raw('disabled')}><i class="bi bi-printer me-1" aria-hidden="true"></i>Print summary</button></div>
      </div>
    </section>
    ${latest ? html`<div class="risk-cards">${AREAS.map((a) => riskCard(a, latest.risk?.[a], prev?.risk?.[a]))}</div>`
      : html`<section class="card-x empty my-3"><i class="bi bi-hourglass" aria-hidden="true"></i><h2>No reports yet</h2><p>This patient is linked but has not shared a report. Reports arrive from the Cooldown app after a day or a week of use.</p></section>`}
    <div class="detail">
      <div class="stack">
        ${latest ? html`
        <section class="card-x" aria-labelledby="fd-h"><header><h2 id="fd-h">Screening findings</h2><span class="aside">Latest report, ${period(latest)}</span></header>
          <p class="small muted">Flags for your review, not diagnoses. Each shows the measurement, the threshold's source and a suggested next step.</p>
          ${findingsList(latest.findings)}</section>
        ${p.canSummarise ? html`<section class="card-x" id="p-ai" aria-labelledby="ai-h" aria-live="polite"></section>` : ''}
        <section class="card-x" aria-labelledby="sr-h"><header><h2 id="sr-h">What the patient reported</h2><span class="aside">${period(latest)}</span></header>${selfReport(latest.selfReport)}</section>
        <section class="card-x" aria-labelledby="ms-h"><header><h2 id="ms-h">Measurements</h2><span class="aside">Measured on the phone, ${period(latest)}</span></header>${measures(latest.summary)}</section>
        <section class="card-x" aria-labelledby="tr-h"><header><h2 id="tr-h">Trends</h2><span class="aside">${plural(reports.length, 'report')}</span></header>${trends(rows)}</section>
        <section class="card-x" aria-labelledby="dy-h"><header><h2 id="dy-h">Day by day</h2><span class="aside">Latest report</span></header>${dailyTable(latest.metrics)}</section>
        <section class="card-x flush" aria-labelledby="rh-h"><header><h2 id="rh-h">Report history</h2><span class="aside">Select a period to see its findings</span></header>${historyTable(reports)}</section>` : ''}
      </div>
      <div class="stack">
        <section class="card-x" id="crm" aria-labelledby="crm-h"></section>
        <section class="card-x" id="p-alerts" aria-labelledby="pa-h"></section>
        <section class="card-x" id="p-notes" aria-labelledby="nt-h"></section>
      </div>
    </div>
    <section id="print-summary" class="print-only ps" aria-hidden="true"></section>`);
  renderCrm();
  renderPatientAlerts();
  renderNotes();
  renderSummary();
  renderPrint();
}
/** The optional AI summary. The server offers it for demo patients only, and never sends it names or notes. */
function renderSummary() {
  const a = state.detail.summary, odd = a?.unmatchedNumbers || [];
  mount($('#p-ai'), html`<header><h2 id="ai-h"><i class="bi bi-stars me-1" aria-hidden="true"></i>AI summary</h2><span class="aside">${a ? `Written by ${a.model}` : 'Optional'}</span></header>
    ${a ? html`${a.text.split(/\n+/).filter((x) => x.trim()).map((x) => html`<p>${x}</p>`)}
      ${odd.length ? html`<div class="banner banner-demo" role="note"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i><div><strong>Check these numbers:</strong> ${odd.join(', ')}. They are in the text but not in the report.</div></div>` : ''}
      <p class="small muted mb-0">Written by AI from the latest report. It can be wrong: check it against the findings. It is not a diagnosis and does not change any score.</p>`
      : html`<p class="small muted">Puts the latest report into a short paragraph. The report's numbers, findings and symptoms, with the age band and sex, go to an outside AI service. The name, notes and share code do not. Available for demo patients only.</p>
      <button type="button" class="btn btn-quiet" data-action="ai-summary"><i class="bi bi-stars me-1" aria-hidden="true"></i>Write a summary</button>`}`);
}
async function writeSummary(btn) {
  const d = state.detail;
  setBusy(btn, true);
  try {
    d.summary = await api(`/doctor/patients/${d.pid}/summary`, { method: 'POST' });
    if (state.detail === d) renderSummary();
  } catch (e) { setBusy(btn, false); toast(e.message, 'err'); }
}
function riskCard(area, r, prev) {
  const lv = lvKey(r?.level), d = isNum(r?.score) && isNum(prev?.score) ? r.score - prev.score : null;
  const known = PARTS[area], parts = r?.parts || {};
  const list = [...Object.keys(known).filter((k) => k in parts), ...Object.keys(parts).filter((k) => !(k in known))];
  return html`<section class="card-x risk lv-${lv}" aria-labelledby="rk-${area}">
    ${ring(r)}
    <div class="title"><h2 id="rk-${area}"><i class="bi ${AREA_ICON[area]}" aria-hidden="true"></i>${AREA[area]}</h2>
      <div>${levelBadge(r)}</div>
      <span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d === null ? 'First report' : d === 0 ? 'No change since the last report'
        : html`<i class="bi ${d > 0 ? 'bi-arrow-up-right' : 'bi-arrow-down-right'}" aria-hidden="true"></i> ${d > 0 ? 'Up' : 'Down'} ${Math.abs(d)} since the last report`}</span></div>
    ${list.length ? html`<ul class="parts" aria-label="What makes up the ${AREA[area].toLowerCase()} score">${list.map((k) => { const [label, max] = known[k] || [words(k), 0]; return html`<li>
      <span>${label}</span>${meter(parts[k], max || 100, `fill-lvl-${lv}`)}<span class="pv">${fmtN(parts[k], 1)}${max ? `/${max}` : ''}</span></li>`; })}</ul>` : ''}
  </section>`;
}
function findingsList(fs) {
  if (!fs?.length) return html`<p class="muted mb-0"><i class="bi bi-check2-circle me-1" aria-hidden="true"></i>No findings: nothing in this report crossed a screening threshold.</p>`;
  return html`<ol class="findings">${fs.map((f) => html`<li class="finding-item sv-${sevKey(f.severity)}">
    <div class="ft">${sevBadge(f.severity)}<span>${f.title}</span></div>
    <div class="ev">${f.evidence}</div>
    <div class="sg"><b>Consider:</b> ${f.suggestion}</div>
    <div class="src"><i class="bi bi-journal-bookmark" aria-hidden="true"></i><span>Source: ${f.source}</span></div></li>`)}</ol>`;
}
function selfReport(sr = {}) {
  const row = (label, v) => html`<div class="feel-row"><span>${label}</span>${meter(v, 10, `fill-lvl-${!isNum(v) ? 'unknown' : v >= 7 ? 'high' : v >= 4 ? 'moderate' : 'low'}`)}
    <span class="num">${isNum(v) ? `${fmtN(v)}/10` : html`<span class="small muted">Not answered</span>`}</span></div>`;
  const sym = sr.symptoms || [];
  return html`<div class="feel">${row('Eye discomfort', sr.eyeStrain)}${row('Neck pain', sr.neckPain)}</div>
    <h3 class="small-caps mt-3 mb-2">Symptoms</h3>
    ${sym.length ? html`<ul class="sym-list">${sym.map((c) => (RED_FLAGS.has(c)
      ? html`<li class="sym red"><i class="bi bi-exclamation-octagon-fill me-1" aria-hidden="true"></i>Red flag: ${symLabel(c)}</li>`
      : html`<li class="sym">${symLabel(c)}</li>`))}</ul>` : html`<p class="muted mb-0">No symptoms reported.</p>`}
    ${sr.note ? html`<figure class="mt-3 mb-0"><blockquote class="quote pre-wrap mb-1">${sr.note}</blockquote><figcaption class="small muted">In their own words</figcaption></figure>` : ''}`;
}
function measures(s = {}) {
  const items = SUMMARY_FIELDS.filter(([k]) => isNum(s[k]));
  if (!items.length) return html`<p class="muted mb-0">No measurements in this report.</p>`;
  return html`<dl class="measures">${items.map(([k, label, f]) => html`<div><dt>${label}</dt><dd>${f(s[k])}</dd></div>`)}</dl>
    ${isNum(s.days) ? html`<p class="small muted mt-2 mb-0">Over ${plural(s.days, 'day')} of use. "Phone estimate" values come from Cooldown's on-device model.</p>` : ''}`;
}
function trends(rows) {
  const t = (title, legend, c) => html`<div class="trend"><h3>${title}</h3>${legend ? html`<div class="legend">${legend}</div>` : ''}${c}</div>`;
  const blinkVals = rows.some((r) => isNum(r.s.blinkRate)), neckVals = rows.some((r) => isNum(r.s.neckDeg)), hourVals = rows.some((r) => isNum(r.s.watchedMinPerDay));
  const none = html`<p class="small muted">Not measured in these reports.</p>`;
  return html`<div class="trends">
    ${t('Screening scores (0-100)', html`${AREAS.map((a) => html`<span class="key key-${SERIES[a]}">${AREA[a]}</span>`)}<span>Shaded: moderate 35+, high 60+</span>`,
      chart((w) => scoreChart(rows, w, 190), `Eye, neck and sleep scores over ${plural(rows.length, 'report')}`))}
    ${t('Blinks a minute: playing against resting', html`<span class="key key-s1">While playing</span><span class="key key-ref">At rest (dashed)</span>`,
      blinkVals ? chart((w) => blinkChart(rows, w, 190), 'Blink rate while playing compared with the resting rate') : none)}
    ${t('Average head bend', html`<span>Labels show the load on the neck (Hansraj 2014): about 5 kg upright</span>`,
      neckVals ? chart((w) => neckChart(rows, w, 190), 'Average forward head bend in degrees, with the neck load in kilograms') : none)}
    ${t('Screen time, hours a day', html`<span class="key key-brand">Under 4 h</span><span class="key key-hot">4 h or more</span>`,
      hourVals ? chart((w) => hoursChart(rows, w, 190), 'Hours a day in the watched apps, per report') : none)}
  </div>
  <details class="data-table"><summary>Show the trend data as a table</summary><div class="table-wrap mt-2"><table class="mini-table">
    <thead><tr><th>Period</th><th class="r">Eyes</th><th class="r">Neck</th><th class="r">Sleep</th><th class="r">Blinks/min</th><th class="r">At rest</th><th class="r">Head bend</th><th class="r">Neck load</th><th class="r">Hours/day</th></tr></thead>
    <tbody>${[...rows].reverse().map((r) => html`<tr><td>${period(r)}</td>${AREAS.map((a) => html`<td class="r">${r.risk?.[a]?.score ?? '—'} ${r.risk?.[a] ? LEVEL[lvKey(r.risk[a].level)].toLowerCase() : ''}</td>`)}
      <td class="r">${fmtN(r.s.blinkRate, 1)}</td><td class="r">${fmtN(r.s.blinkBase, 1)}</td><td class="r">${isNum(r.s.neckDeg) ? `${fmtN(r.s.neckDeg)}°` : '—'}</td>
      <td class="r">${isNum(r.s.neckDeg) ? `${fmtN(neckLoadKg(r.s.neckDeg))} kg` : '—'}</td><td class="r">${isNum(r.s.watchedMinPerDay) ? fmtN(r.s.watchedMinPerDay / 60, 1) : '—'}</td></tr>`)}</tbody>
  </table></div></details>`;
}
const DAY_COLS = { date: ['Date', (v) => fmtDate(dateOnly(v))], watchedMin: ['Screen time', hm], blinkRate: ['Blinks/min', (v) => fmtN(v, 1)],
  neckDeg: ['Head bend', (v) => `${fmtN(v)}°`], lateNightMin: ['After 11 pm', (v) => `${fmtN(v)} min`], nearPct: ['Closer than 30 cm', (v) => `${fmtN(v)}%`] };
function dailyTable(metrics) {
  const days = (metrics?.days || []).filter((d) => d && typeof d === 'object');
  if (!days.length) return html`<p class="muted mb-0">This report has no day-by-day rows.</p>`;
  const keys = [...new Set(days.flatMap((d) => Object.keys(d)))].sort((a, b) => (a === 'date' ? -1 : b === 'date' ? 1 : 0)).slice(0, 10);
  const cell = (k, v) => (v == null ? '—' : DAY_COLS[k] ? (k === 'date' || isNum(v) ? DAY_COLS[k][1](v) : String(v)) : isNum(v) ? fmtN(v, 1) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return html`<div class="table-wrap"><table class="mini-table"><thead><tr>${keys.map((k) => html`<th class="${k === 'date' ? '' : 'r'}">${DAY_COLS[k]?.[0] || words(k)}</th>`)}</tr></thead>
    <tbody>${days.map((d) => html`<tr>${keys.map((k) => html`<td class="${k === 'date' ? '' : 'r'}">${cell(k, d[k])}</td>`)}</tr>`)}</tbody></table></div>`;
}
function historyTable(reports) {
  return html`<div class="table-wrap px-3 pb-3"><table class="mini-table"><thead><tr><th>Period</th><th>Kind</th>${AREAS.map((a) => html`<th>${AREA[a]}</th>`)}<th class="r">Findings</th><th>Model</th></tr></thead>
    <tbody>${reports.map((r, i) => html`<tr>
      <td><button type="button" class="link-btn" data-action="open-report" data-id="${r.id}">${period(r)}</button>${i === 0 ? html`<span class="visually-hidden"> (latest)</span>` : ''}</td>
      <td>${cap(r.kind)}</td>${AREAS.map((a) => html`<td>${levelBadge(r.risk?.[a], { short: true })}</td>`)}<td class="r">${(r.findings || []).length}</td><td class="small">${r.model || '—'}</td></tr>`)}</tbody></table></div>`;
}
function openReport(id) {
  const r = state.detail?.reports.find((x) => x.id === id);
  if (!r) return;
  openDialog(html`<div class="dlg-in">${dlgHead(`Report: ${period(r)}`)}
    <p class="small muted mb-0">${cap(r.kind)} report, received ${fmtDateTime(ts(r.createdAt))}${r.device ? ` from ${r.device}` : ''}${r.appVersion ? `, app ${r.appVersion}` : ''}. Scored by ${r.model || 'the rules'}.</p>
    <div class="d-flex gap-2 flex-wrap">${AREAS.map((a) => html`<span class="d-inline-flex gap-1 align-items-center"><i class="bi ${AREA_ICON[a]}" aria-hidden="true"></i>${AREA[a]} ${levelBadge(r.risk?.[a])}</span>`)}</div>
    <div><h3 class="small-caps mb-2">Findings</h3>${findingsList(r.findings)}</div>
    <div><h3 class="small-caps mb-2">Self-reported</h3>${selfReport(r.selfReport)}</div>
    <div><h3 class="small-caps mb-2">Measurements</h3>${measures(r.summary)}</div>
    <div class="dlg-foot"><button type="button" class="btn btn-primary" data-action="dlg-close">Close</button></div></div>`, { wide: true });
}

// ---- care plan (the CRM fields), alerts and notes for this patient
function renderCrm() {
  const { p } = state.detail, due = p.nextFollowUp ? daysUntil(p.nextFollowUp) : null;
  mount($('#crm'), html`<header><h2 id="crm-h">Care plan</h2><span class="aside saved" id="crm-saved" role="status" aria-live="polite"></span></header>
    <div class="crm">
      <div class="row2">
        <div><label class="form-label" for="c-status">Status</label><select id="c-status" class="form-select" data-change="crm-status">
          ${STATUSES.map((s) => html`<option value="${s}" ${s === p.status ? raw('selected') : ''}>${STATUS[s]}</option>`)}</select></div>
        <div><label class="form-label" for="c-prio">Priority</label><select id="c-prio" class="form-select" data-change="crm-priority">
          ${Object.keys(PRIORITY).map((s) => html`<option value="${s}" ${s === p.priority ? raw('selected') : ''}>${PRIORITY[s]}</option>`)}</select></div>
      </div>
      <div><label class="form-label" for="c-fu">Next follow-up</label>
        <div class="d-flex gap-2"><input type="date" id="c-fu" class="form-control" value="${p.nextFollowUp || ''}" data-change="crm-followup" aria-describedby="c-fu-help">
          <button type="button" class="btn btn-quiet" data-action="clear-followup" ${p.nextFollowUp ? '' : raw('disabled')}>Clear</button></div>
        <div class="form-text" id="c-fu-help">${due === null ? 'No follow-up set.' : due < 0 ? html`<span class="due">Overdue by ${plural(-due, 'day')}.</span>` : due === 0 ? html`<span class="due">Due today.</span>` : `In ${plural(due, 'day')}.`}</div></div>
      <div><label class="form-label" for="c-tag">Tags</label>
        <div class="tags-edit" id="tags-edit">${tagChips(p.tags)}</div>
        <div class="form-text" id="tag-help">Press Enter to add a tag (up to 12, 30 characters each).</div></div>
      <hr class="my-1">
      <div><button type="button" class="btn btn-danger-quiet btn-sm" data-action="unlink"><i class="bi bi-person-dash me-1" aria-hidden="true"></i>Stop following this patient</button></div>
    </div>`);
}
const tagChips = (tags = []) => html`${tags.map((t) => html`<span class="tag">${t}<button type="button" data-action="remove-tag" data-tag="${t}" aria-label="Remove tag ${t}">×</button></span>`)}
  <input id="c-tag" maxlength="30" placeholder="${tags.length >= 12 ? 'Tag limit reached' : 'Add a tag…'}" data-key="tag-input" aria-describedby="tag-help" ${tags.length >= 12 ? raw('disabled') : ''} autocomplete="off">`;
async function saveCrm(body, msg = 'Saved') {
  const d = state.detail;
  try {
    const out = await api(`/doctor/patients/${d.pid}`, { method: 'PATCH', body });
    Object.assign(d.p, out);
    flashSaved(msg);
    renderPrint();
    return true;
  } catch (e) {
    if (e.status !== 401) { toast(e.message, 'err'); renderCrm(); }
    return false;
  }
}
function flashSaved(msg) {
  const el = $('#crm-saved');
  if (!el) return;
  el.textContent = `✓ ${msg}`;
  setTimeout(() => { if (el.isConnected && el.textContent === `✓ ${msg}`) el.textContent = ''; }, 2500);
}
async function addTag(input) {
  const t = input.value.replace(/,/g, ' ').trim().slice(0, 30), tags = state.detail.p.tags || [];
  if (!t) return;
  if (tags.some((x) => x.toLowerCase() === t.toLowerCase())) { input.value = ''; return; }
  if (tags.length >= 12) { toast('Up to 12 tags.', 'err'); return; }
  if (await saveCrm({ tags: [...tags, t] }, 'Tag added')) { mount($('#tags-edit'), tagChips(state.detail.p.tags)); $('#c-tag')?.focus(); }
  else input.value = t;
}
async function removeTag(t) {
  if (await saveCrm({ tags: (state.detail.p.tags || []).filter((x) => x !== t) }, 'Tag removed')) { mount($('#tags-edit'), tagChips(state.detail.p.tags)); $('#c-tag')?.focus(); }
}
async function setFollowUp(value) {
  const msg = value ? 'Follow-up set' : 'Follow-up cleared';
  if (await saveCrm(value ? { nextFollowUp: value } : { clearFollowUp: true }, msg)) { renderCrm(); flashSaved(msg); $('#c-fu')?.focus(); }
}
async function unlinkPatient() {
  const { p, pid } = state.detail;
  const ok = await confirmBox({ title: `Stop following ${p.nickname}?`, ok: 'Stop following', danger: true,
    body: html`<p>You will no longer see ${p.nickname}'s reports, alerts or your notes about them. Nothing is deleted from the patient's phone.</p>
      <p class="mb-0 muted">To follow them again, the patient must give you their share code again.</p>` });
  if (!ok) return;
  try {
    await api(`/doctor/patients/${pid}`, { method: 'DELETE' });
    toast(`You no longer follow ${p.nickname}`);
    location.hash = '#/patients';
  } catch (e) { if (e.status !== 401) toast(e.message, 'err'); }
}
function alertItem(a, { withPatient = false } = {}) {
  const sev = sevKey(a.severity), acked = ts(a.acknowledgedAt), made = ts(a.createdAt);
  const btn = acked ? html`<span class="small muted nowrap"><i class="bi bi-check2" aria-hidden="true"></i> Acknowledged</span>`
    : html`<button type="button" class="btn btn-sm btn-outline-primary" data-action="ack" data-id="${a.id}">Acknowledge</button>`;
  const when = html`<span title="${fmtDateTime(made)}">${ago(made)}</span>${acked ? html` · acknowledged ${ago(acked)}` : ''}`;
  if (withPatient) {
    return html`<li class="${sev === 'urgent' && !acked ? 'is-urgent' : ''} ${acked ? 'acked' : ''}">
      <span>${sevBadge(sev)}</span>
      <span><a href="#/patients/${a.patientId}" class="fw-medium">${a.nickname}</a> ${demoBadge(a.demo)}</span>
      <div class="msg">${a.message}<div class="when">${when}</div></div>
      <span>${btn}</span></li>`;
  }
  return html`<li class="${sev === 'urgent' && !acked ? 'is-urgent' : ''} ${acked ? 'acked' : ''}"><div class="arow">${sevBadge(sev)}<span class="small muted">${when}</span>${btn}</div><div>${a.message}</div></li>`;
}
function renderPatientAlerts() {
  const list = state.detail.alerts, open = list.filter((a) => !a.acknowledgedAt).length;
  mount($('#p-alerts'), html`<header><h2 id="pa-h">Alerts</h2><span class="aside">${open ? `${open} open` : 'None open'}</span></header>
    ${list.length ? html`<ul class="alist">${list.slice(0, 12).map((a) => alertItem(a))}</ul>${list.length > 12 ? html`<p class="small muted mt-2 mb-0">Showing the latest 12 of ${list.length}.</p>` : ''}`
      : html`<p class="muted mb-0">No alerts for this patient.</p>`}`);
}
function renderNotes() {
  const list = state.detail.notes;
  mount($('#p-notes'), html`<header><h2 id="nt-h">Notes</h2><span class="aside">Only you can see these</span></header>
    <form data-form="add-note" class="mb-3" novalidate>
      <div class="d-flex gap-2 mb-2"><label class="visually-hidden" for="n-kind">Kind of note</label>
        <select id="n-kind" name="kind" class="form-select form-select-sm w-auto">${Object.entries(NOTE_KIND).map(([k, [label]]) => html`<option value="${k}">${label}</option>`)}</select></div>
      <label class="visually-hidden" for="n-body">Note</label>
      <textarea id="n-body" name="body" class="form-control mb-2" rows="3" maxlength="4000" placeholder="Add a note, call summary, advice or referral…" required></textarea>
      <div class="form-error mb-2" role="alert" hidden></div>
      <button type="submit" class="btn btn-primary btn-sm">Add note</button>
    </form>
    ${list.length ? html`<ol class="timeline" aria-label="Notes, newest first">${list.map((n) => { const [label, icon] = NOTE_KIND[n.kind] || NOTE_KIND.note; return html`<li>
      <span class="ico"><i class="bi ${icon}" aria-hidden="true"></i></span>
      <div><div class="meta">${label} · <span title="${fmtDateTime(ts(n.createdAt))}">${ago(ts(n.createdAt))}</span></div><div class="body">${n.body}</div></div></li>`; })}</ol>`
      : html`<p class="muted mb-0">No notes yet.</p>`}`);
}

// ---- the print summary: one to two pages for the clinical record
function renderPrint() {
  const el = $('#print-summary');
  const { p, reports, notes } = state.detail || {};
  if (!el || !p?.latest) return;
  const latest = p.latest, prev = reports[1], d = session.doctor || {}, rows = trendRows(reports.slice(0, 12));
  const first = reports[reports.length - 1], sr = latest.selfReport || {};
  const contributors = (r, a) => Object.entries(r?.parts || {}).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]).slice(0, 2)
    .map(([k, v]) => `${(PARTS[a][k] || [words(k)])[0]} ${fmtN(v, 1)}`).join(', ') || '—';
  const pc = (title, c) => html`<div><h3>${title}</h3>${c}</div>`;
  mount(el, html`<div class="ps-head"><div><div class="brand">Cooldown Care · Screening summary</div><h1>${p.nickname}</h1>
      <div>${[p.ageBand ? `Age ${p.ageBand}` : '', cap(p.sex)].filter(Boolean).join(' · ') || 'Age and sex not given'} · sharing since ${fmtDate(ts(p.linkedAt))} · ${plural(p.reports || 0, 'report')}</div></div>
    <div class="text-end small">Printed ${fmtDateTime(new Date())}<br>${d.name || ''}${d.specialty ? `, ${d.specialty}` : ''}<br>${d.clinic || ''}</div></div>
    ${p.demo ? html`<div class="demo-flag">DEMO PATIENT: made-up data for demonstration. Not a real person or real measurements.</div>` : ''}
    <p class="mt-2 mb-1"><b>Period covered:</b> ${fmtDate(dateOnly(first.periodStart))} to ${fmtDate(dateOnly(latest.periodEnd))}. <b>Latest report:</b> ${period(latest)} (${latest.kind}, scored by ${latest.model || 'rules'}).</p>
    <p class="mb-0"><b>Status:</b> ${STATUS[stKey(p.status)]} · <b>Priority:</b> ${PRIORITY[p.priority] || 'Normal'} · <b>Next follow-up:</b> ${p.nextFollowUp ? fmtDate(dateOnly(p.nextFollowUp)) : 'none set'}${p.tags?.length ? html` · <b>Tags:</b> ${p.tags.join(', ')}` : ''}</p>
    <h2>Screening scores (latest report)</h2>
    <table class="keep"><thead><tr><th>Area</th><th>Score (0-100)</th><th>Level</th><th>Since previous</th><th>Main contributors</th></tr></thead>
      <tbody>${AREAS.map((a) => { const r = latest.risk?.[a], pv = prev?.risk?.[a]; const dd = isNum(r?.score) && isNum(pv?.score) ? r.score - pv.score : null; return html`<tr>
        <td>${AREA[a]}</td><td>${r?.score ?? '—'}</td><td>${levelBadge(r)}</td><td>${dd === null ? '—' : dd === 0 ? 'no change' : `${dd > 0 ? '+' : ''}${dd}`}</td><td>${contributors(r, a)}</td></tr>`; })}</tbody></table>
    <h2>Findings</h2>
    ${latest.findings?.length ? html`<ol>${latest.findings.map((f) => html`<li><b>${f.title}</b> (${SEVERITY[sevKey(f.severity)].toLowerCase()}). ${f.evidence} <i>Consider:</i> ${f.suggestion}<div class="src">Source: ${f.source}</div></li>`)}</ol>`
      : html`<p>No findings: nothing crossed a screening threshold.</p>`}
    <h2>Patient-reported</h2>
    <p class="mb-1">Eye discomfort: <b>${isNum(sr.eyeStrain) ? `${fmtN(sr.eyeStrain)}/10` : 'not answered'}</b> · Neck pain: <b>${isNum(sr.neckPain) ? `${fmtN(sr.neckPain)}/10` : 'not answered'}</b></p>
    <p class="mb-1">Symptoms: ${sr.symptoms?.length ? sr.symptoms.map((c, i) => html`${i ? ', ' : ''}${RED_FLAGS.has(c) ? html`<b>RED FLAG: ${symLabel(c)}</b>` : symLabel(c)}`) : 'none reported'}.</p>
    ${sr.note ? html`<p class="mb-1">Patient's note: “<span class="pre-wrap">${sr.note}</span>”</p>` : ''}
    <h2>Trends (last ${plural(rows.length, 'report')})</h2>
    <div class="ps-charts">
      ${pc('Screening scores: eyes (solid), neck (dashed), sleep (dotted)', chart((w) => scoreChart(rows, w, 150), 'Scores', 330))}
      ${pc('Blinks a minute: playing vs at rest (dashed)', chart((w) => blinkChart(rows, w, 150), 'Blink rate', 330))}
      ${pc('Average head bend, with neck load', chart((w) => neckChart(rows, w, 150), 'Head bend', 330))}
      ${pc('Screen time, hours a day (line: 4 h)', chart((w) => hoursChart(rows, w, 150), 'Hours', 330))}
    </div>
    <h2>Clinician notes (latest)</h2>
    ${notes.length ? html`<table><tbody>${notes.slice(0, 4).map((n) => html`<tr><td class="nowrap">${fmtDate(ts(n.createdAt))}</td><td>${(NOTE_KIND[n.kind] || NOTE_KIND.note)[0]}</td><td class="pre-wrap">${n.body}</td></tr>`)}</tbody></table>`
      : html`<p>No notes.</p>`}
    <p class="disc"><b>${DISCLAIMER}</b> Scores are computed from numbers measured on the patient's phone (no camera images leave the phone) and the patient's own ratings, using published thresholds (cited above).</p>`);
}

// ================================================================ alerts inbox
async function viewAlerts(seq) {
  showShell('alerts', [['Alerts']], 'Alerts');
  mount(main(), loadingView('Loading alerts…'));
  const list = await api(`/doctor/alerts?open=${state.alerts.open}`);
  if (!live(seq)) return;
  state.alertList = list;
  renderAlerts();
  refreshBadge(state.alerts.open ? list : undefined);
}
function renderAlerts() {
  const { open, sev } = state.alerts, list = state.alertList || [];
  const counts = Object.fromEntries(Object.keys(SEVERITY).map((k) => [k, list.filter((a) => a.severity === k).length]));
  const shown = sev ? list.filter((a) => a.severity === sev) : list;
  mount(main(), html`<div class="page-head"><div><h1>Alerts</h1><p class="sub">Raised by the screening when a report arrives. Review each and acknowledge it.</p></div></div>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Which alerts">
        <button type="button" data-action="alerts-open" data-open="true" aria-pressed="${open}">Open</button>
        <button type="button" data-action="alerts-open" data-open="false" aria-pressed="${!open}">All, including acknowledged</button></div>
      <div class="chip-row" role="group" aria-label="Filter by severity">
        <button type="button" class="chip" data-action="sev-filter" data-sev="" aria-pressed="${!sev}">All <span class="count">${list.length}</span></button>
        ${Object.keys(SEVERITY).map((k) => html`<button type="button" class="chip" data-action="sev-filter" data-sev="${k}" aria-pressed="${sev === k}"><i class="bi ${SEV_ICON[k]}" aria-hidden="true"></i>${SEVERITY[k]} <span class="count">${counts[k]}</span></button>`)}
      </div>
    </div>
    <section class="card-x flush" aria-label="Alerts">
      ${shown.length ? html`<ul class="inbox">${shown.map((a) => alertItem(a, { withPatient: true }))}</ul>`
        : html`<div class="empty"><i class="bi bi-check2-circle" aria-hidden="true"></i><h2>${open ? 'All caught up' : 'No alerts'}</h2><p>${open ? 'There are no open alerts' : 'There are no alerts'}${sev ? ` of ${SEVERITY[sev].toLowerCase()} severity` : ''}.</p></div>`}
    </section>
    <p class="small muted mt-3"><i class="bi bi-info-circle me-1" aria-hidden="true"></i>Urgent: red-flag symptoms that screen use does not explain. High: severe symptoms or a high finding. Warning: a score rose 15 points or more since the last report.</p>`);
}
async function ackAlert(id, btn) {
  btn.disabled = true;
  try {
    const out = await api(`/doctor/alerts/${id}/ack`, { method: 'POST' });
    for (const list of [state.alertList, state.detail?.alerts]) {
      const a = list?.find((x) => x.id === id);
      if (a) a.acknowledgedAt = out.acknowledgedAt;
    }
    toast('Alert acknowledged');
    if ($('#p-alerts')) renderPatientAlerts();
    else if (state.alertList) {
      if (state.alerts.open) state.alertList = state.alertList.filter((a) => a.id !== id);
      renderAlerts();
      ($('[data-action=ack]') || $('#main'))?.focus();
    }
    refreshBadge();
  } catch (e) {
    btn.disabled = false;
    if (e.status !== 401) toast(e.message, 'err');
  }
}

// ================================================================ about the screening
async function viewAbout(seq) {
  showShell('about', [['About the screening']], 'About the screening');
  mount(main(), loadingView());
  const [scr, health] = await Promise.all([screening(), api('/health').catch(() => null)]);
  if (!live(seq)) return;
  const KV_LABELS = { predicts: 'Predicts', crossValidatedAuc: 'Cross-validated AUC', auc95PercentRange: 'AUC, 95% range',
    aucOfTheRuleItReplaces: 'AUC of the rule it replaces', doi: 'DOI' };
  const kv = (o) => html`<dl class="kv">${Object.entries(o || {}).map(([k, v]) => html`<dt>${KV_LABELS[k] || words(k)}</dt><dd>${isNum(v) ? fmtN(v, Number.isInteger(v) ? 0 : 3)
    : v && typeof v === 'object' ? (Array.isArray(v) ? v.join(' to ') : Object.entries(v).map(([a, b]) => `${words(a)}: ${isNum(b) ? fmtN(b, Number.isInteger(b) ? 0 : 3) : typeof b === 'object' ? JSON.stringify(b) : b}`).join(' · ')) : String(v)}</dd>`)}</dl>`;
  const scoreTable = (a) => html`<table class="rule-table"><thead><tr><th>Part</th><th>Points</th><th>How it is worked out</th></tr></thead>
    <tbody>${Object.entries(PARTS[a]).map(([k, [label, max]]) => html`<tr><td>${label}</td><td class="pts">0-${max}</td><td>${RULES_DOC[a][k]}</td></tr>`)}</tbody></table>`;
  const FINDINGS = [
    ['Long daily screen sessions', '4 h a day or more in the watched apps', 'Warning; high from 7 h'],
    ['Blinking much less than at rest', 'Under 60% of the resting rate, or under 8 a minute', 'Warning; high under 6 a minute'],
    ['Many incomplete blinks', 'Under 60% of blinks close fully', 'Warning'],
    ['Screen held too close', 'Closer than 30 cm for over 30% of the time', 'Warning; high from 60%'],
    ['Sustained forward head bend', 'Average bend over 25° (load from Hansraj 2014)', 'Warning; high from 40°'],
    ['Screen use late at night', 'Over 20 minutes a night after 11 pm', 'Warning; high from 60 min'],
    ['Screening suggests digital eye strain', 'Eye score 60+ with eye discomfort 5/10+ or eye symptoms', 'High'],
    ['Screening suggests text-neck strain', 'Neck score 60+ with neck pain 5/10+ or neck symptoms', 'High'],
  ];
  mount(main(), html`<div class="page-head"><div><h1>About the screening</h1><p class="sub">How Cooldown turns phone measurements into the scores, findings and alerts you see.</p></div></div>
    <div class="banner banner-info" role="note"><i class="bi bi-info-circle" aria-hidden="true"></i><div>${DISCLAIMER}</div></div>
    <div class="grid grid-2 mb-3">
      <section class="card-x prose" aria-labelledby="ab-what"><header><h2 id="ab-what">What is measured, and what is shared</h2></header>
        <p>While the patient plays or scrolls, the Cooldown app reads the front camera <b>on the phone</b>: blinks and partial blinks, viewing distance, head bend, screen time and late-night use. It also asks how their eyes and neck feel.</p>
        <p><b>Only numbers are shared. No camera images leave the phone.</b> A report holds a day or a week of measurements and the patient's own ratings, nothing else.</p>
        <p class="mb-0">Patients agree before anything is shared, link a clinician with a share code, and can stop sharing or delete everything at any time. You see only patients who shared with you.</p></section>
      <section class="card-x" aria-labelledby="ab-model"><header><h2 id="ab-model">Scoring in use</h2></header>
        ${scr.model ? html`<p><b>Trained model: ${scr.model}</b>, alongside the ${scr.rules} rules. The model's probability of eye symptoms replaces the screen-time rule; every report records which scored it.</p>
          ${scr.metrics ? html`<h3 class="small-caps mb-2">Model metrics</h3>${kv(scr.metrics)}` : ''}${scr.data ? html`<h3 class="small-caps mt-3 mb-2">Training data</h3>${kv(scr.data)}` : ''}`
        : html`<p><b>${scr.rules}</b>: transparent rules whose thresholds come from published research (sources below). No trained model is installed on this server, so every part of every score is the rule shown on this page.</p>`}
        <dl class="kv mt-3"><dt>Server</dt><dd>${health?.ok ? html`<span class="lvl lvl-low">Online</span> version ${health.version}` : html`<span class="lvl lvl-high">Not reachable</span>`}</dd>
          <dt>Levels</dt><dd>Low under 35 · Moderate 35-59 · High 60 and over</dd>
          <dt>AI summary</dt><dd>${scr.aiSummary ? html`On, for demo patients only (${scr.aiSummary}). It only rewords a report: it never sets a score, finding or alert.` : 'Off'}</dd></dl>
      </section>
    </div>
    <div class="stack mb-3">${AREAS.map((a) => html`<section class="card-x" aria-labelledby="ab-${a}"><header><h2 id="ab-${a}"><i class="bi ${AREA_ICON[a]} me-1" aria-hidden="true"></i>${AREA[a]} score</h2><span class="aside">Sum of parts, up to 100</span></header>${scoreTable(a)}</section>`)}</div>
    <div class="grid grid-2 mb-3">
      <section class="card-x" aria-labelledby="ab-find"><header><h2 id="ab-find">Findings</h2><span class="aside">Each cites its source and suggests a next step</span></header>
        <table class="rule-table"><thead><tr><th>Finding</th><th>When</th><th>Severity</th></tr></thead><tbody>${FINDINGS.map(([t, w, s]) => html`<tr><td>${t}</td><td>${w}</td><td>${s}</td></tr>`)}</tbody></table></section>
      <section class="card-x" aria-labelledby="ab-alerts"><header><h2 id="ab-alerts">Alerts</h2></header>
        <ul class="list-unstyled d-grid gap-2 mb-3">
          <li>${sevBadge('urgent')} A red-flag symptom: ${['double_vision', 'vision_loss', 'eye_pain_red'].map((c) => symLabel(c).toLowerCase()).join(', ')}. Not explained by screen use: advise prompt eye care.</li>
          <li>${sevBadge('high')} Eye discomfort or neck pain of 7/10 or more, and every high-severity finding.</li>
          <li>${sevBadge('warn')} An eye, neck or sleep score rose 15 points or more since the previous report.</li></ul>
        <h3 class="small-caps mb-2">Symptoms a patient can report</h3>
        <ul class="sym-list">${Object.keys(scr.symptoms || {}).map((c) => html`<li class="sym ${RED_FLAGS.has(c) ? 'red' : ''}">${RED_FLAGS.has(c) ? 'Red flag: ' : ''}${symLabel(c)}</li>`)}</ul></section>
    </div>
    ${scr.eyeValidation ? html`<section class="card-x mb-3" aria-labelledby="ab-eyes"><header><h2 id="ab-eyes"><i class="bi bi-eye me-1" aria-hidden="true"></i>How the blink reading was checked</h2><span class="aside">ml/eyes in the repository</span></header>
      <p>The phone counts a full blink when the face model's eye-closure score reaches <b>${scr.eyeValidation.threshold}</b>. We compared that rule with ${fmtN(scr.eyeValidation.realPhotos, 0)} labelled photos of real faces, eyes open or closed.</p>
      <dl class="kv"><dt>Correct</dt><dd><b>${scr.eyeValidation.realAccuracy}%</b> (95% CI ${scr.eyeValidation.realAccuracyCI[0]}-${scr.eyeValidation.realAccuracyCI[1]}%), AUC ${scr.eyeValidation.realAUC}</dd>
        <dt>Closed eyes found</dt><dd>${scr.eyeValidation.realSensitivity}%</dd>
        <dt>Open eyes called open</dt><dd>${scr.eyeValidation.realSpecificity}%</dd>
        <dt>Unseen half</dt><dd>${scr.eyeValidation.heldOutAccuracy}% of ${fmtN(scr.eyeValidation.heldOutPhotos, 0)} photos (95% CI ${scr.eyeValidation.heldOutAccuracyCI[0]}-${scr.eyeValidation.heldOutAccuracyCI[1]}%)</dd>
        <dt>Data</dt><dd>${scr.eyeValidation.dataset}</dd>
        <dt>Limits</dt><dd>${scr.eyeValidation.limits}</dd></dl></section>` : ''}
    <section class="card-x" aria-labelledby="ab-src"><header><h2 id="ab-src">Sources</h2></header>
      <ol class="sources">${Object.values(scr.sources || {}).map((s) => html`<li>${s}</li>`)}</ol>
      <p class="small muted mt-3 mb-0">${scr.note || ''}</p></section>`);
}

// ================================================================ events: one listener per kind, routed by data-*
const ACTIONS = {
  'sign-out': signOut,
  'toggle-theme': toggleTheme,
  'toggle-rail': toggleRail,
  'open-nav': openNav,
  'close-nav': closeNav,
  'add-patient': openAddPatient,
  'dlg-close': closeDialog,
  retry: () => route(),
  print: () => window.print(),
  'ai-summary': writeSummary,
  'connect-code': getConnectCode,
  'my-disconnect': () => myChange({ title: 'Disconnect this phone?', body: 'It stops sending check-ups until you connect it again. Everything saved here stays.', ok: 'Disconnect' }, '/patients/me/phone', 'DELETE', 'Phone disconnected.'),
  'my-revoke': (el) => myChange({ title: 'Stop sharing?', body: `${el.dataset.name} will no longer see your check-ups, old or new.`, ok: 'Stop sharing', danger: true }, `/patients/me/doctors/${el.dataset.id}`, 'DELETE', 'Stopped sharing.'),
  'my-new-code': () => myChange({ title: 'Make a new share code?', body: 'Doctors who already added you keep access. The old code stops working.', ok: 'New code' }, '/patients/me/share-code', 'POST', 'Your share code is new.'),
  'my-delete': myDelete,
  unlink: unlinkPatient,
  'open-report': (el) => openReport(el.dataset.id),
  ack: (el) => ackAlert(el.dataset.id, el),
  'remove-tag': (el) => removeTag(el.dataset.tag),
  'clear-followup': () => setFollowUp(''),
  'set-view': (el) => { state.patients.view = el.dataset.view; localStorage.setItem('cd.view', el.dataset.view); renderPatients(); },
  'status-filter': (el) => { state.patients.status = el.dataset.status; renderPatientBody(); },
  sort: (el) => {
    const st = state.patients;
    st.dir = st.sort === el.dataset.sort ? -st.dir : 1;
    st.sort = el.dataset.sort;
    renderPatients();
    $(`[data-sort="${st.sort}"]`)?.focus();
  },
  'goto-sort': (el) => { Object.assign(state.patients, { sort: el.dataset.sort, dir: 1, status: '', view: 'table' }); location.hash = '#/patients'; },
  'goto-status': (el) => { Object.assign(state.patients, { status: el.dataset.status, view: 'table' }); location.hash = '#/patients'; },
  'alerts-open': (el) => { state.alerts.open = el.dataset.open === 'true'; state.alerts.sev = ''; viewAlerts(++state.seq).catch(showError); },
  'sev-filter': (el) => { state.alerts.sev = el.dataset.sev; renderAlerts(); $(`[data-action="sev-filter"][data-sev="${state.alerts.sev}"]`)?.focus(); },
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action]) {
    if (el.tagName === 'A' || el.dataset.action === 'close-nav') e.preventDefault();
    ACTIONS[el.dataset.action](el, e);
    return;
  }
  const tr = e.target.closest('tr[data-href]');
  if (tr && !e.target.closest('a, button, select, input, label')) location.hash = tr.dataset.href;
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  const k = el.dataset.change;
  if (k === 'p-sort') { Object.assign(state.patients, { sort: el.value, dir: 1 }); renderPatientBody(); }
  else if (k === 'move') movePatient(el.dataset.id, el.value);
  else if (k === 'crm-status') saveCrm({ status: el.value }, 'Status saved');
  else if (k === 'crm-priority') saveCrm({ priority: el.value }, 'Priority saved');
  else if (k === 'crm-followup') setFollowUp(el.value);
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset?.input === 'p-q') { state.patients.q = el.value; renderPatientBody(); }
  else if (el.dataset?.input === 'share-code') el.value = formatCode(el.value);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('nav-open')) { closeNav(); $('.menu-btn')?.focus(); }
  if (e.target.dataset?.key === 'tag-input' && (e.key === 'Enter' || e.key === ',')) { e.preventDefault(); addTag(e.target); }
});
// ---- pipeline drag and drop (the status menu on each card does the same for keyboard users)
document.addEventListener('dragstart', (e) => {
  const card = e.target.closest?.('.kcard');
  if (!card) return;
  e.dataTransfer.setData('text/plain', card.dataset.id);
  e.dataTransfer.effectAllowed = 'move';
  card.classList.add('dragging');
});
document.addEventListener('dragend', (e) => { e.target.closest?.('.kcard')?.classList.remove('dragging'); $$('.col.drop').forEach((c) => c.classList.remove('drop')); });
document.addEventListener('dragover', (e) => {
  const col = e.target.closest?.('[data-drop]');
  if (!col) return;
  e.preventDefault();
  $$('.col.drop').forEach((c) => c !== col && c.classList.remove('drop'));
  col.classList.add('drop');
});
document.addEventListener('drop', (e) => {
  const col = e.target.closest?.('[data-drop]');
  if (!col) return;
  e.preventDefault();
  col.classList.remove('drop');
  movePatient(e.dataTransfer.getData('text/plain'), col.dataset.drop);
});
// ---- forms
function signedIn(role, token, who) {
  localStorage.setItem('cd.role', role);
  session.set(token, { ...who, role });
  location.hash = home();
}
const FORMS = {
  async signin(form) {
    const f = new FormData(form), email = String(f.get('email') || '').trim(), password = String(f.get('password') || '');
    if (!email || !password) return 'Enter your email and password.';
    session.clear();
    const out = await api('/auth/login', { method: 'POST', body: { email, password } });
    signedIn('doctor', out.token, out.doctor);
    return '';
  },
  async 'my-signin'(form) {
    const f = new FormData(form), email = String(f.get('email') || '').trim(), password = String(f.get('password') || '');
    if (!email || !password) return 'Enter your email and password.';
    session.clear();
    const out = await api('/accounts/login', { method: 'POST', body: { email, password } });
    signedIn('patient', out.token, out.account);
    return '';
  },
  async 'my-signup'(form) {
    const f = new FormData(form), get = (k) => String(f.get(k) || '').trim(), password = String(f.get('password') || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(get('email'))) return 'Enter a valid email address.';
    if (password.length < 10) return 'Use a password of at least 10 characters.';
    if (!f.get('consent')) return 'Tick the box to agree first.';
    session.clear();
    const out = await api('/accounts', { method: 'POST', body: { email: get('email'), password, consent: true, consentVersion: CONSENT_VERSION,
      nickname: get('nickname'), ageBand: get('ageBand'), sex: get('sex') } });
    signedIn('patient', out.token, out.account);
    toast('Account created. Now connect your phone.');
    return '';
  },
  async signup(form) {
    const f = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
    if (f.name.length < 2) return 'Enter your full name.';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) return 'Enter a valid email address.';
    if ((new FormData(form).get('password') || '').length < 10) return 'Use a password of at least 10 characters.';
    if (!f.signupCode) return "Enter your clinic's sign-up code.";
    session.clear();
    const out = await api('/auth/register', { method: 'POST', body: { ...f, password: String(new FormData(form).get('password')) } });
    signedIn('doctor', out.token, out.doctor);
    toast('Account created. Welcome to Cooldown Care.');
    return '';
  },
  async 'add-patient'(form) {
    const code = String(new FormData(form).get('shareCode') || '');
    if (code.replace('-', '').length !== 8) return 'Enter the 8-character share code, like ABCD-2345.';
    const row = await api('/doctor/patients', { method: 'POST', body: { shareCode: code } });
    closeDialog();
    toast(`${row.nickname} is linked. You can now see their reports.`);
    if (location.hash === `#/patients/${row.patientId}`) route(); else location.hash = `#/patients/${row.patientId}`;
    return '';
  },
  async 'add-note'(form) {
    const f = new FormData(form), body = String(f.get('body') || '').trim();
    if (!body) return 'Write the note first.';
    const n = await api(`/doctor/patients/${state.detail.pid}/notes`, { method: 'POST', body: { body, kind: f.get('kind') } });
    state.detail.notes.unshift(n);
    renderNotes();
    renderPrint();
    toast('Note added');
    $('#n-body')?.focus();
    return '';
  },
};
document.addEventListener('submit', async (e) => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  showFormError(form, '');
  setBusy(btn, true);
  try {
    const msg = await FORMS[form.dataset.form](form);
    if (msg) showFormError(form, msg);
  } catch (err) {
    if (err.status !== 401 || !session.token) showFormError(form, err.message);
  } finally {
    setBusy(btn, false);
  }
});
// ---- chart tooltips: one floating box for every [data-tip] mark
document.addEventListener('pointermove', (e) => {
  const tip = $('#tip'), el = e.target.closest?.('[data-tip]');
  if (!el) { if (!tip.hidden) tip.hidden = true; return; }
  tip.textContent = el.dataset.tip;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
});
// ---- printing always uses the light theme
let themeBeforePrint = '';
window.addEventListener('beforeprint', () => { themeBeforePrint = document.documentElement.dataset.bsTheme; applyTheme('light'); });
window.addEventListener('afterprint', () => { if (themeBeforePrint) applyTheme(themeBeforePrint); });

// ================================================================ start
applyTheme(localStorage.getItem('cd.theme') === 'dark' ? 'dark' : 'light');
if (localStorage.getItem('cd.rail') === '1') document.body.classList.add('nav-rail');
window.addEventListener('hashchange', route);
if (session.token && session.role === 'doctor') {
  api('/auth/me').then((d) => { session.set(session.token, { ...d, role: 'doctor' }); updateWho(); refreshBadge(); }).catch(() => {});
}
route();
