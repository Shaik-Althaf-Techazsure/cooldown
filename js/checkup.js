// The weekly health check-up: what the Guard (or the in-app games) measured over 7 days, plus a few questions,
// screened for eye strain, neck strain and late-night use. Results stay on the phone, unless the player connects
// their Cooldown Care account (js/care.js). Then each new one is saved there, where the doctors they choose can see it.
import { APP_VERSION, IN_APP } from './config.js';
import { store } from './store.js';
import { $, $$, esc, fmt, fmtDate, uid, ring, toast, confirmDialog } from './ui.js';
import { weeklySummary } from './engine.js';
import RISK_MODEL from './risk-model.js';
import { screen, guardSummary, sessionSummary, SYMPTOMS, RED_FLAGS, neckLoadKg } from './screening.js';
import { careApi, cleanServer, cleanCode, phoneName, CARE_SITE } from './care.js';

const G = () => globalThis.CooldownGuard || null;
const GROUPS = [
  ['Eyes', ['dry_eyes', 'burning', 'watering', 'blurred_vision', 'eye_fatigue', 'light_sensitivity', 'headache']],
  ['Neck and back', ['neck_stiffness', 'neck_pain', 'shoulder_pain', 'tingling']],
  ['Sleep', ['poor_sleep']],
];
const LEVEL = { low: ['Low', 'ok', '#4cd08a'], moderate: ['Moderate', 'warm', '#ffc14d'], high: ['High', 'hot', '#ff7a50'] };
const AREAS = [['eye', 'Eyes', 'bi-eye'], ['neck', 'Neck', 'bi-person-standing'], ['sleep', 'Sleep', 'bi-moon-stars']];
const dayStr = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function createCheckup({ S, ACTIONS }) {
  let checkups = null; // [{ id, at, periodStart, periodEnd, source, metrics, selfReport, result, sent }]
  let care = null; // { server, token, patientId, shareCode, email, at, auto } once an account is connected
  let careMe = null; // the server's view: linked doctors
  let draft = { eyeStrain: 0, neckPain: 0, symptoms: [], note: '' };
  let shown = null; // the check-up on screen
  let typed = ''; // the connect code so far: kept while the player looks at the website, or filled in by its link
  let site = CARE_SITE;
  let connected = null; // what to do after connecting, when the welcome guide is waiting for it

  async function load() {
    if (checkups) return;
    checkups = await store.get('checkups', []);
    care = await store.get('care', null);
  }
  const saveCheckups = () => store.set('checkups', checkups.slice(-52));
  const saveCare = () => store.set('care', care);

  /** The last 7 days' measurements: the Guard's when it has watched something, otherwise the in-app games'. */
  function measure() {
    const now = Date.now();
    const base = S.profile?.blinkBaseline || 15;
    if (G()) {
      try {
        const rep = JSON.parse(G().report(7));
        const m = guardSummary(rep, rep?.profile?.blinkBase || base);
        if ((m.summary.watchedMinPerDay || 0) > 0 || m.summary.blinkRate != null) return { ...m, source: 'guard', from: now - 6 * 864e5, to: now };
      } catch (err) {
        console.warn('Guard report', err);
      }
    }
    const wk = weeklySummary(S.sessions, S.readiness, now);
    if (wk.sessions) return { ...sessionSummary(wk, base), source: 'games', from: wk.from, to: now };
    return { summary: { blinkBase: base }, days: [], source: 'none', from: now - 6 * 864e5, to: now };
  }

  // ---------- screen ----------

  async function render() {
    await load();
    const el = $('#checkupRoot');
    const m = measure();
    if (!shown) shown = checkups[checkups.length - 1] || null;
    el.innerHTML = `
      <h1 class="h3">Health check-up</h1>
      <p class="small text-secondary">Once a week: your eyes, neck and sleep, from what Cooldown measured and a few questions.
        It is a screening to help you and your doctor, not a diagnosis.</p>
      ${measuredCard(m)}
      ${questionsCard()}
      <div id="checkupResult">${shown ? resultCard(shown) : ''}</div>
      <h2 class="section-title">My account and doctors</h2>
      <div id="careCard">${careCard()}</div>
      ${historyCard()}`;
    wireQuestions();
    if (care && !careMe) refreshCare(true);
  }

  function measuredCard(m) {
    const s = m.summary;
    const src = { guard: 'From the Guard, last 7 days', games: 'From your Cooldown matches, last 7 days', none: 'Nothing measured yet' }[m.source];
    const item = (icon, value, label) => `<div class="col-6"><div class="checkup-stat"><i class="bi ${icon} text-info" aria-hidden="true"></i><b>${value}</b><span>${label}</span></div></div>`;
    if (m.source === 'none') {
      return `<div class="card"><div class="card-body small"><div class="eyebrow">${src}</div>
        ${IN_APP ? 'Start the Guard, or play a match, and the check-up fills in by itself.' : 'Play a match, and the check-up fills in by itself.'} You can still answer the questions now.</div></div>`;
    }
    return `<div class="card"><div class="card-body"><div class="eyebrow">${esc(src)}</div>
      <div class="row g-2 mt-1">
        ${item('bi-hourglass-split', fmt((s.watchedMinPerDay || 0) / 60, 1, ' h'), 'a day on screen')}
        ${item('bi-eye', s.blinkRate != null ? fmt(s.blinkRate, 1) : '–', `blinks a minute (${fmt(s.blinkBase, 0)} at rest)`)}
        ${s.fullBlinkPct != null ? item('bi-eye-slash', `${fmt(s.fullBlinkPct)}%`, 'blinks fully closed') : ''}
        ${s.nearPct != null ? item('bi-rulers', `${fmt(s.nearPct)}%`, 'of the time too close') : s.distanceCm != null ? item('bi-rulers', fmt(s.distanceCm, 0, ' cm'), 'average distance') : ''}
        ${s.neckDeg != null ? item('bi-person-standing', `${fmt(s.neckDeg)}°`, `neck bend, about ${fmt(neckLoadKg(s.neckDeg))} kg`) : ''}
        ${s.lateNightMinPerDay != null ? item('bi-moon-stars', fmt(s.lateNightMinPerDay, 0, ' min'), 'a night after 11 pm') : ''}
      </div></div></div>`;
  }

  function questionsCard() {
    const box = (code) => `<label class="checkup-chip"><input type="checkbox" class="form-check-input" name="sym" value="${code}" ${draft.symptoms.includes(code) ? 'checked' : ''}> ${esc(SYMPTOMS[code])}</label>`;
    return `<h2 class="section-title">How have you felt this week?</h2>
      <div class="card"><div class="card-body">
        <label class="form-label small mb-0" for="cuEye">Eye discomfort: <b id="cuEyeV">${draft.eyeStrain}</b> / 10</label>
        <input type="range" class="form-range" id="cuEye" min="0" max="10" step="1" value="${draft.eyeStrain}">
        <label class="form-label small mb-0 mt-2" for="cuNeck">Neck or shoulder pain: <b id="cuNeckV">${draft.neckPain}</b> / 10</label>
        <input type="range" class="form-range" id="cuNeck" min="0" max="10" step="1" value="${draft.neckPain}">
        ${GROUPS.map(([name, codes]) => `<fieldset class="mt-2"><legend class="small text-secondary mb-1">${name}</legend><div class="checkup-chips">${codes.map(box).join('')}</div></fieldset>`).join('')}
        <fieldset class="mt-2 checkup-red"><legend class="small mb-1"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> Any of these? They are not caused by screens.</legend>
          <div class="checkup-chips">${Object.keys(RED_FLAGS).map(box).join('')}</div></fieldset>
        <label class="form-label small mt-2" for="cuNote">Anything else for your doctor (optional)</label>
        <textarea class="form-control form-control-sm" id="cuNote" rows="2" maxlength="500">${esc(draft.note)}</textarea>
        <button type="button" class="btn btn-primary w-100 mt-3" data-action="checkupRun"><i class="bi bi-clipboard2-pulse" aria-hidden="true"></i> Run my check-up</button>
      </div></div>`;
  }

  function wireQuestions() {
    for (const [id, key] of [['cuEye', 'eyeStrain'], ['cuNeck', 'neckPain']]) {
      $(`#${id}`).addEventListener('input', (e) => {
        draft[key] = Number(e.target.value);
        $(`#${id}V`).textContent = draft[key];
      });
    }
    $$('#checkupRoot input[name=sym]').forEach((b) => b.addEventListener('change', () => {
      draft.symptoms = $$('#checkupRoot input[name=sym]:checked').map((x) => x.value);
    }));
    $('#cuNote').addEventListener('input', (e) => (draft.note = e.target.value));
  }

  function resultCard(c) {
    const r = c.sent?.result || c.result;
    const urgent = r.alerts.filter((a) => a.severity === 'urgent');
    const others = r.alerts.filter((a) => a.severity !== 'urgent');
    const sentLine = c.sent
      ? `<p class="small text-success mt-2 mb-0"><i class="bi bi-cloud-check" aria-hidden="true"></i> Saved ${esc(fmtDate(c.sent.at))}${c.sent.sharedWith ? `, shared with ${c.sent.sharedWith} ${c.sent.sharedWith === 1 ? 'doctor' : 'doctors'}` : ' to your account. A doctor sees it once they add your share code'}.</p>`
      : care ? `<button type="button" class="btn btn-outline-info w-100 mt-3" data-action="checkupSend" data-id="${esc(c.id)}"><i class="bi bi-cloud-upload" aria-hidden="true"></i> Save to my account</button>`
        : '<p class="small text-secondary mt-2 mb-0">Saved on this phone only. Connect an account below to save it online and show it to your doctor.</p>';
    return `<h2 class="section-title">Your check-up, ${esc(fmtDate(c.at, { day: 'numeric', month: 'short' }))}</h2>
      ${urgent.map((a) => `<div class="alert alert-danger small"><b><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> See an eye doctor soon.</b> ${esc(a.message)}</div>`).join('')}
      <div class="card"><div class="card-body">
        <div class="row g-2 text-center">${AREAS.map(([k, name, icon]) => {
          const v = r.risk[k];
          const [word, tone, color] = LEVEL[v.level];
          return `<div class="col-4"><div class="checkup-ring">${ring(v.score, { size: 84, stroke: 8, label: `${name} score`, color })}</div>
            <div class="small fw-semibold"><i class="bi ${icon}" aria-hidden="true"></i> ${name}</div><span class="flag-pill ${tone === 'ok' ? 'ok' : tone === 'warm' ? 'warn' : 'bad'}">${word}</span></div>`;
        }).join('')}</div>
        ${others.length ? `<div class="mt-3">${others.map((a) => `<div class="small checkup-alert ${a.severity}"><i class="bi ${a.severity === 'high' ? 'bi-exclamation-triangle' : 'bi-arrow-up-right'}" aria-hidden="true"></i> ${esc(a.message)}</div>`).join('')}</div>` : ''}
        ${sentLine}
      </div></div>
      ${r.findings.length ? `<div class="list-group mt-2">${r.findings.map((f) => `<div class="list-group-item small">
          <div class="fw-semibold"><span class="sev-dot ${f.severity}" aria-hidden="true"></span>${esc(f.title)} <span class="visually-hidden">(${f.severity === 'high' ? 'high' : 'moderate'})</span></div>
          <div class="text-secondary">${esc(f.evidence)}</div>
          <div class="mt-1"><i class="bi bi-lightbulb text-info" aria-hidden="true"></i> ${esc(f.suggestion)}</div>
          <div class="tiny text-secondary mt-1"><i class="bi bi-journal-medical" aria-hidden="true"></i> ${esc(f.source)}</div></div>`).join('')}</div>`
        : r.alerts.length
          ? '<div class="card mt-2"><div class="card-body small"><i class="bi bi-info-circle text-info" aria-hidden="true"></i> No screen-use pattern stands out, but how you feel matters more. If the discomfort keeps up, see an eye doctor or physiotherapist.</div></div>'
          : '<div class="card mt-2"><div class="card-body small"><i class="bi bi-check-circle text-success" aria-hidden="true"></i> Nothing stands out this week. Keep taking breaks.</div></div>'}
      <p class="tiny text-secondary mt-2">Screening rules: ${esc(r.model)}. Cooldown is a wellness and screening aid, not a medical device; findings are not a diagnosis.</p>`;
  }

  function careCard() {
    if (!care) {
      return `<div class="card"><div class="card-body small">
        <p class="mb-2">With a free account, your check-ups are saved online. You can see them on any computer, and show them to a doctor you choose.</p>
        <a class="btn btn-outline-info" href="#/account"><i class="bi bi-person-plus" aria-hidden="true"></i> Connect an account</a></div></div>`;
    }
    const docs = careMe?.doctors || [];
    return `<div class="card"><div class="card-body">
        <div class="d-flex align-items-center gap-2 mb-2"><i class="bi bi-cloud-check text-success fs-4" aria-hidden="true"></i><div class="min-w-0"><b>Connected</b><div class="small text-secondary text-break">${esc(care.email || care.server)}</div></div></div>
        <div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="careAuto" ${care.auto ? 'checked' : ''}>
          <label class="form-check-label small" for="careAuto">Save each new check-up to my account</label></div>
        <div class="eyebrow mt-3">Share code for your doctor</div>
        <div class="share-code" aria-label="Share code ${esc(care.shareCode.split('').join(' '))}">${esc(care.shareCode)}</div>
        <p class="small text-secondary">Your doctor adds this code in their dashboard and then sees your check-ups. Only numbers and your answers are saved, never camera images.</p>
        <div class="small fw-semibold mb-1">Doctors who can see your check-ups</div>
        ${careMe == null ? '<div class="small text-secondary">Checking…</div>' : docs.length ? `<ul class="list-group list-group-flush small">${docs.map((d) => `<li class="list-group-item d-flex align-items-center gap-2 px-0">
            <i class="bi bi-person-badge text-info" aria-hidden="true"></i><span class="flex-fill">${esc(d.name)}${d.clinic ? `, ${esc(d.clinic)}` : ''}${d.specialty ? ` <span class="text-secondary">(${esc(d.specialty)})</span>` : ''}</span>
            <button type="button" class="btn btn-sm btn-outline-danger" data-action="careRevoke" data-id="${esc(d.linkId)}" data-name="${esc(d.name)}">Stop sharing</button></li>`).join('')}</ul>`
    : '<div class="small text-secondary">None yet.</div>'}
        <div class="d-flex flex-wrap gap-2 mt-3">
          <a class="btn btn-sm btn-outline-info" href="${esc(care.server)}/#/my" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right" aria-hidden="true"></i> Open the website</a>
          <button type="button" class="btn btn-sm btn-outline-info" data-action="careRefresh"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Refresh</button>
          <button type="button" class="btn btn-sm btn-outline-info" data-action="careNewCode"><i class="bi bi-key" aria-hidden="true"></i> New share code</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-action="careDisconnect">Disconnect this phone</button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-action="careDelete"><i class="bi bi-trash3" aria-hidden="true"></i> Delete my account</button>
        </div>
      </div></div>`;
  }

  /** Create the account on the website, get a code there, type it here. Used by the welcome guide and the account screen. */
  function connectForm() {
    return `<ol class="guide-steps">
        <li><span><b>Create your account on the website.</b> It is free.<br>
          <a class="btn btn-outline-info btn-sm mt-2" data-site href="${esc(site)}/#/my/signup" target="_blank" rel="noopener"><i class="bi bi-box-arrow-up-right" aria-hidden="true"></i> Open the website</a></span></li>
        <li><span>There, tap <b>Get my code</b>.</span></li>
        <li><span><b>Type the code here.</b>
          <label class="visually-hidden" for="careCode">Code from the website</label>
          <input class="form-control form-control-lg code-input mt-2" id="careCode" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="ABCD-2345" value="${esc(typed)}"></span></li>
      </ol>
      <p class="small text-secondary">After that, each new check-up is saved to your account by itself: your numbers, scores and answers, never camera images. Only use a code you made yourself.</p>
      <details class="small mb-3"><summary class="text-secondary">Website address</summary>
        <label class="visually-hidden" for="careServer">Website address</label>
        <input class="form-control form-control-sm mt-2" id="careServer" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(site)}">
        <div class="tiny text-secondary mt-1">Change this only if your clinic gave you another address.</div></details>
      <button type="button" class="btn btn-primary btn-lg w-100" data-action="careConnect"><i class="bi bi-link-45deg" aria-hidden="true"></i> Connect</button>
      <p class="small text-warning mt-2 mb-0" id="careMsg" role="status"></p>`;
  }
  function wireConnect() {
    $('#careCode').addEventListener('input', (e) => {
      const c = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      typed = e.target.value = c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
    });
    $('#careServer').addEventListener('input', (e) => {
      const s = cleanServer(e.target.value);
      if (!s) return;
      site = s;
      $('[data-site]').href = `${s}/#/my/signup`;
    });
  }
  /** Puts the connect form into the welcome guide; done runs once this phone is connected. */
  function welcomeConnect(el, done, code) {
    if (cleanCode(code)) typed = cleanCode(code);
    $('#accountRoot').innerHTML = ''; // the form's ids must be on the page once
    el.innerHTML = connectForm();
    connected = done;
    wireConnect();
  }
  /** The account screen. code: from the website's "Open Cooldown" link; the player still has to tap Connect. */
  async function renderAccount(code) {
    await load();
    if (cleanCode(code)) typed = cleanCode(code);
    connected = null;
    $('#wConnect').innerHTML = '';
    $('#accountRoot').innerHTML = care ? `<h1 class="h3">My account</h1>${code && typed ? '<p class="small text-warning">This phone is already connected. Disconnect it first to use another account.</p>' : ''}<div id="accountCard">${careCard()}</div>`
      : `<h1 class="h3">Connect your account</h1><p class="small text-secondary">Save your check-ups online and share them with your doctor.</p>${connectForm()}`;
    if (care) refreshCare(true);
    else wireConnect();
  }

  function historyCard() {
    if (checkups.length < 2) return '';
    const list = [...checkups].reverse();
    return `<h2 class="section-title">Past check-ups</h2><div class="list-group">${list.map((c) => {
      const r = c.sent?.result || c.result;
      return `<button type="button" class="list-group-item list-group-item-action d-flex align-items-center gap-2 small" data-action="checkupShow" data-id="${esc(c.id)}">
        <span class="flex-fill">${esc(fmtDate(c.at, { day: 'numeric', month: 'short', year: 'numeric' }))}</span>
        ${AREAS.map(([k, name]) => `<span class="flag-pill ${r.risk[k].level === 'low' ? 'ok' : r.risk[k].level === 'moderate' ? 'warn' : 'bad'}">${name} ${r.risk[k].score}</span>`).join('')}
        ${c.sent ? '<i class="bi bi-cloud-check text-success" aria-label="Sent"></i>' : ''}</button>`;
    }).join('')}</div>`;
  }

  function redrawCare() {
    if ($('#careCard')) $('#careCard').innerHTML = careCard();
    if (S.route === 'account') {
      if (care && $('#accountCard')) $('#accountCard').innerHTML = careCard();
      else renderAccount();
    }
  }
  function redrawResult() {
    const el = $('#checkupResult');
    if (el) el.innerHTML = shown ? resultCard(shown) : '';
  }

  async function refreshCare(quiet) {
    if (!care) return;
    try {
      careMe = await careApi.me(care);
      if (careMe.shareCode && careMe.shareCode !== care.shareCode) {
        care.shareCode = careMe.shareCode;
        await saveCare();
      }
    } catch (err) {
      if (err.status === 401) {
        // Disconnected on the website, another phone was connected, or the account was deleted.
        care = null;
        careMe = null;
        await store.set('care', null);
        for (const c of checkups) delete c.queued; // never save them to whichever account connects next
        await saveCheckups();
        redrawResult();
        toast('This phone is no longer connected to your account.', 'warn');
      } else if (!quiet) toast(err.message, 'danger');
      else careMe = careMe || { doctors: [] };
    }
    redrawCare();
  }

  // ---------- actions ----------

  ACTIONS.checkupRun = async () => {
    const m = measure();
    const selfReport = { eyeStrain: draft.eyeStrain, neckPain: draft.neckPain, symptoms: [...draft.symptoms], note: draft.note.trim().slice(0, 500) };
    const prev = checkups[checkups.length - 1];
    const result = screen(m, selfReport, prev ? (prev.sent?.result || prev.result).risk : null, RISK_MODEL);
    const c = { id: uid(), at: Date.now(), periodStart: dayStr(m.from), periodEnd: dayStr(m.to), source: m.source,
      metrics: { summary: m.summary, days: m.days, source: m.source }, selfReport, result, sent: null };
    checkups.push(c);
    await saveCheckups();
    shown = c;
    redrawResult();
    $('#checkupResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (result.alerts.some((a) => a.severity === 'urgent')) navigator.vibrate?.([200, 100, 200]);
    if (care?.auto) {
      c.queued = true; // if it cannot go now, the next start or check-up tries again
      await saveCheckups();
      await sendQueued();
    }
  };

  async function send(c) {
    const out = await careApi.upload(care, {
      periodStart: c.periodStart, periodEnd: c.periodEnd, kind: 'weekly', appVersion: APP_VERSION,
      device: IN_APP ? 'Android app' : 'Web app', metrics: c.metrics, selfReport: c.selfReport,
    });
    c.sent = { at: Date.now(), reportId: out.reportId, sharedWith: out.sharedWith,
      result: { risk: out.risk, findings: out.findings, alerts: out.alerts, model: out.model } };
    delete c.queued;
    await saveCheckups();
    redrawResult();
    return out;
  }
  let sending = false;
  /** Saves the check-ups that are waiting, oldest first. */
  async function sendQueued(quiet) {
    if (sending) return;
    sending = true;
    try {
      await load();
      for (const c of checkups.filter((x) => x.queued && !x.sent)) {
        if (!care) break;
        await send(c);
        toast('Check-up saved to your account.', 'ok');
      }
    } catch (err) {
      if (err.status === 401) await refreshCare(true);
      else if (!quiet) toast(`Not saved online yet: ${err.message} It tries again when you next open the app.`, 'warn');
    } finally {
      sending = false;
    }
  }

  ACTIONS.checkupShow = (el) => {
    shown = checkups.find((c) => c.id === el.dataset.id) || shown;
    redrawResult();
    $('#checkupResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  ACTIONS.checkupSend = async (el) => {
    const c = checkups.find((x) => x.id === el.dataset.id);
    if (!c || !care) return;
    el.disabled = true;
    try {
      const out = await send(c);
      toast(out.sharedWith ? 'Saved. Your doctor can see it.' : 'Saved to your account.', 'ok');
    } catch (err) {
      el.disabled = false;
      toast(err.message, 'danger');
    }
  };

  ACTIONS.careConnect = async (el) => {
    const msg = $('#careMsg');
    const server = cleanServer($('#careServer').value);
    const code = cleanCode($('#careCode').value);
    msg.textContent = !server ? 'The website address must start with https://.' : !code ? 'Type the 8-character code from the website, like ABCD-2345.' : '';
    if (msg.textContent) return;
    el.disabled = true;
    msg.textContent = 'Connecting… The first time can take a minute.';
    try {
      const out = await careApi.connect(server, code, phoneName());
      care = { server, token: out.token, patientId: out.patientId, shareCode: out.shareCode, email: out.email, at: Date.now(), auto: true };
      await saveCare();
      careMe = out;
      typed = '';
      toast(`Connected to ${out.email}.`, 'ok');
      if (connected) connected();
      else await renderAccount();
    } catch (err) {
      el.disabled = false;
      msg.textContent = err.message;
    }
  };

  document.addEventListener('change', async (e) => {
    if (e.target.id !== 'careAuto' || !care) return;
    care.auto = e.target.checked;
    if (!care.auto) for (const c of checkups) delete c.queued;
    await saveCheckups();
    await saveCare();
  });

  ACTIONS.careRefresh = () => refreshCare(false);

  ACTIONS.careNewCode = async () => {
    const ok = await confirmDialog({ title: 'Make a new share code?', body: 'Doctors who already added you keep access. The old code stops working, so nobody new can use it.', ok: 'New code' });
    if (!ok) return;
    try {
      care.shareCode = (await careApi.newCode(care)).shareCode;
      await saveCare();
      redrawCare();
    } catch (err) {
      toast(err.message, 'danger');
    }
  };

  ACTIONS.careRevoke = async (el) => {
    const ok = await confirmDialog({ title: 'Stop sharing?', body: `<b>${esc(el.dataset.name)}</b> will no longer see your check-ups, old or new.`, ok: 'Stop sharing', danger: true });
    if (!ok) return;
    try {
      await careApi.revoke(care, el.dataset.id);
      await refreshCare(false);
      toast('Stopped sharing.', 'ok');
    } catch (err) {
      toast(err.message, 'danger');
    }
  };

  async function forget(message) {
    care = null;
    careMe = null;
    await store.set('care', null);
    for (const c of checkups) {
      c.sent = null;
      delete c.queued;
    }
    await saveCheckups();
    redrawCare();
    redrawResult();
    toast(message, 'ok');
  }

  ACTIONS.careDisconnect = async () => {
    const ok = await confirmDialog({ title: 'Disconnect this phone?', body: 'New check-ups stay on this phone only. Everything already saved stays in your account on the website.', ok: 'Disconnect' });
    if (!ok) return;
    try {
      await careApi.disconnect(care);
    } catch (err) {
      if (err.status !== 401) return toast(err.message, 'danger');
    }
    await forget('Disconnected.');
  };

  ACTIONS.careDelete = async () => {
    const ok = await confirmDialog({ title: 'Delete your account?', body: 'This deletes your account on the website, every check-up saved there and your doctors\' notes about you. It cannot be undone. Your check-ups on this phone stay.', ok: 'Delete my account', danger: true });
    if (!ok) return;
    try {
      await careApi.deleteAccount(care);
    } catch (err) {
      if (err.status !== 401) return toast(err.message, 'danger');
    }
    await forget('Your account is deleted.');
  };

  /** A line for the Home and Reports screens: when the last check-up was. */
  async function teaser() {
    await load();
    const last = checkups[checkups.length - 1];
    if (!last) return { text: 'Weekly health check-up', sub: 'Eyes, neck and sleep in two minutes' };
    const days = Math.floor((Date.now() - last.at) / 864e5);
    const r = (last.sent?.result || last.result).risk;
    const worst = AREAS.map(([k, name]) => [name, r[k]]).sort((a, b) => b[1].score - a[1].score)[0];
    return {
      text: days >= 7 ? 'Your weekly check-up is due' : `${worst[0]}: ${LEVEL[worst[1].level][0].toLowerCase()} (${worst[1].score})`,
      sub: `Last check-up ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`}${care ? ' · saved to your account' : ''}`,
    };
  }

  /** For the Home screen's first steps, and the app's "delete everything". */
  async function status() {
    await load();
    return { connected: !!care, checkups: checkups.length };
  }
  /** Deletes the account first (true when done or nothing to do). */
  async function forgetServer() {
    await load();
    if (!care) return true;
    try {
      await careApi.deleteAccount(care);
      return true;
    } catch (err) {
      return err.status === 401; // already gone
    }
  }

  /** Forget everything on this phone (after the app's "delete everything"). */
  function reset() {
    checkups = null;
    care = null;
    careMe = null;
    shown = null;
  }

  return { render, renderAccount, welcomeConnect, sendQueued, teaser, status, forgetServer, reset };
}
