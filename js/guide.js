// "How to use Cooldown": a few cards that show what each part does and where to tap. Shown the first time the app
// opens, and again from Me. And the short "Getting started" list on the Home screen.
import { IN_APP } from './config.js';
import { $, esc } from './ui.js';

const TABS = [['home', 'Home', 'bi-house'], ['play', 'Play', 'bi-controller'], ['body', 'Body', 'bi-heart-pulse'],
  ['guard', 'Guard', 'bi-shield-check'], ['reports', 'Reports', 'bi-bar-chart-line'], ['me', 'Me', 'bi-person-circle']];

const CARDS = [
  { tab: 'play', icon: 'bi-controller', title: 'Play with a coach watching',
    steps: ['Prop the phone up at eye level, at least 30 cm away.', 'Tap <b>Play</b> and start a match. The front camera counts your blinks and checks your distance and neck.', 'Between matches, do the short cooldown it offers.'] },
  ...(IN_APP ? [{ tab: 'guard', icon: 'bi-shield-check', title: 'Guard your eyes in other apps',
    steps: ['Tap <b>Guard</b> and pick the apps you use most, like Instagram, YouTube or BGMI.', 'Set a daily limit if you want one, then tap <b>Start the Guard</b>.', 'It watches only while those apps are open, and tells you when to blink, sit up or take a break.'] }] : []),
  { tab: 'body', icon: 'bi-heart-pulse', title: 'Train your eyes and neck',
    steps: ['Tap <b>Body</b> for short games you play with your fingers, eyes, neck and breath.', 'Try one a day. Blink Coach is a good first one if your eyes feel dry.'] },
  { tab: 'body', icon: 'bi-person-standing', title: 'Check your posture and get a plan',
    steps: ['Tap <b>Body</b>, then <b>Posture coach</b>. Prop up the phone, step back, and stand facing it, then sideways.', 'Answer a few questions to get a week of exercises and food ideas, from an AI if you like.', 'Start today’s session. The camera watches each move, tells you what to fix, and counts only the ones you do right.'] },
  { tab: 'body', icon: 'bi-person-arms-up', title: 'See your 3D twin and your pulse',
    steps: ['Tap <b>Body</b>, then <b>AI Lab</b>.', '<b>3D Twin:</b> prop up the phone and step back until your whole body is in view. Drag the hologram to turn it, or tap Replay in 3D.', '<b>Pulse by camera:</b> sit still in good light for 40 seconds. It is an estimate, not a medical test.'] },
  { tab: 'reports', icon: 'bi-clipboard2-pulse', title: 'Get a health check-up every week',
    steps: ['Tap <b>Reports</b>, then <b>Health check-up</b>.', 'Say how your eyes and neck feel. You get a score for your eyes, neck and sleep, with what to do next.', 'With an account, it is saved online, and a doctor you choose can see it.'] },
];

/** Draws the cards into el, one at a time. onDone runs after the last one, or on Skip. */
export function showGuide(el, { onDone, last = 'Next' }) {
  let i = 0;
  const draw = () => {
    const c = CARDS[i];
    el.innerHTML = `
      <div class="d-flex justify-content-between align-items-center"><span class="eyebrow">How to use Cooldown · ${i + 1} of ${CARDS.length}</span>
        <button type="button" class="btn btn-link btn-sm text-secondary" data-guide="skip">Skip</button></div>
      <div class="icon-badge" aria-hidden="true"><i class="bi ${c.icon}"></i></div>
      <h1 class="h2 text-center" tabindex="-1">${c.title}</h1>
      <ol class="guide-steps">${c.steps.map((s) => `<li><span>${s}</span></li>`).join('')}</ol>
      <div class="guide-tabs" role="img" aria-label="Find it under ${esc(TABS.find(([k]) => k === c.tab)[1])}, in the bar at the bottom">${TABS.map(([k, name, icon]) => `<span class="${k === c.tab ? 'on' : ''}"><i class="bi ${icon}"></i>${name}</span>`).join('')}</div>
      <p class="small text-secondary text-center mt-1 mb-3">You find it in the bar at the bottom.</p>
      <div class="d-flex gap-2">
        <button type="button" class="btn btn-outline-secondary btn-lg" data-guide="back" ${i ? '' : 'disabled'}>Back</button>
        <button type="button" class="btn btn-primary btn-lg flex-fill" data-guide="next">${i === CARDS.length - 1 ? last : 'Next'}</button>
      </div>`;
    window.scrollTo(0, 0);
    if (document.activeElement && document.activeElement !== document.body) el.querySelector('h1').focus({ preventScroll: true });
  };
  el.onclick = (e) => {
    const what = e.target.closest('[data-guide]')?.dataset.guide;
    if (what === 'skip' || (what === 'next' && i === CARDS.length - 1)) return onDone();
    if (what === 'next') i += 1;
    else if (what === 'back') i -= 1;
    else return undefined;
    return draw();
  };
  draw();
}

/** The Home list of first things to do. items: [{ done, text, sub, href }]. Gone once all are done, or when hidden. */
export function showStart(items, hidden) {
  const el = $('#homeStart');
  const left = items.filter((x) => !x.done).length;
  el.hidden = hidden || !left;
  if (el.hidden) return;
  const next = items.findIndex((x) => !x.done);
  el.innerHTML = `<div class="card-body">
    <div class="d-flex justify-content-between align-items-center"><div class="eyebrow">Getting started · ${items.length - left} of ${items.length} done</div>
      <button type="button" class="btn btn-link btn-sm text-secondary p-0" data-action="startHide">Hide</button></div>
    <div class="start-list">${items.map((x, n) => (x.done
    ? `<div class="done"><i class="bi bi-check-circle-fill" aria-hidden="true"></i><span>${x.text}<span class="visually-hidden"> (done)</span></span></div>`
    : `<a href="${x.href}" class="${n === next ? 'next' : ''}"><i class="bi bi-circle" aria-hidden="true"></i><span><b>${x.text}</b><small>${x.sub}</small></span><i class="bi bi-chevron-right" aria-hidden="true"></i></a>`)).join('')}</div></div>`;
}
