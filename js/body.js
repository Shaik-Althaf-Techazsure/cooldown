// The Body games, each working one part of the body. Eight of them make up the Body Check and its report; the three
// hands-free ones (extra: true) are played with fingers in the air, the eyes or the breath, on their own.
// Scores run from 0 to 100. They are fitness check-ins for habits and fun, not medical tests:
// phone speakers, microphones, cameras and sensors all vary.
import { dayKey } from './energy.js';

export const ORGANS = [
  { id: 'eyes', name: 'Eyes', icon: 'bi-eye-fill', color: '#3ccfe0' },
  { id: 'ears', name: 'Ears', icon: 'bi-ear-fill', color: '#a58bff' },
  { id: 'hands', name: 'Hands', icon: 'bi-hand-index-thumb-fill', color: '#ffc35a' },
  { id: 'brain', name: 'Brain', icon: 'bi-lightbulb-fill', color: '#ff6fae' },
  { id: 'neck', name: 'Neck', icon: 'bi-person-arms-up', color: '#4fe3a1' },
  { id: 'lungs', name: 'Lungs', icon: 'bi-lungs', color: '#6fb8ff' },
];
export const organ = (id) => ORGANS.find((o) => o.id === id);

export const NEEDS = {
  earphones: ['bi-headphones', 'Earphones help'],
  motion: ['bi-phone', 'Motion sensor'],
  camera: ['bi-camera-video', 'Front camera'],
  mic: ['bi-mic-fill', 'Microphone'],
  micHelps: ['bi-mic', 'Microphone helps'],
};

export const GAMES = [
  {
    id: 'edge', organ: 'eyes', name: 'Edge Sight', icon: 'bi-eye-fill', tests: 'Side vision and contrast', needs: [], seconds: 30,
    how: ['Keep your eyes on the dot in the middle.', 'A faint flash appears near an edge for a split second.', 'Tap the ring where it flashed. Every hit makes the next flash fainter.'],
  },
  {
    id: 'blink', organ: 'eyes', name: 'Blink Coach', icon: 'bi-droplet-half', tests: 'Complete blinks', needs: ['camera'], seconds: 60,
    how: ['First, look at the screen as you normally would for 20 seconds. The camera checks whether your blinks close all the way.', 'Then 10 guided blinks: at the low note, close your eyes fully and squeeze gently.', 'Open them at the chime. Keep the sound on; the phone buzzes too.'],
  },
  {
    id: 'sweep', organ: 'ears', name: 'Sound Sweep', icon: 'bi-soundwave', tests: 'Hearing range and left–right balance', needs: ['earphones'], seconds: 45,
    how: ['Set the volume to about half.', 'A tone climbs higher and higher. Tap the moment you can’t hear it.', 'Then quiet beeps play in one ear. Tap Left or Right.'],
  },
  {
    id: 'storm', organ: 'hands', name: 'Tap Storm', icon: 'bi-hand-index-thumb-fill', tests: 'Finger speed, rhythm and a steady hold', needs: ['motion'], seconds: 25,
    how: ['Tap the glowing pad, left then right, as fast as you can for 10 seconds.', 'Then hold the phone still and keep the bubble in the circle for 8 seconds.'],
  },
  {
    id: 'memory', organ: 'brain', name: 'Memory Grid', icon: 'bi-grid-3x3-gap-fill', tests: 'Working memory', needs: [], seconds: 60,
    how: ['Tiles light up one after another.', 'Tap them back in the same order.', 'Each round adds a tile. Two misses end the game.'],
  },
  {
    id: 'clash', organ: 'brain', name: 'Color Clash', icon: 'bi-palette-fill', tests: 'Focus and self-control', needs: [], seconds: 30,
    how: ['A colour name appears, printed in a different colour.', 'Tap the colour of the ink, not the word.', 'You have 30 seconds. If you’re colour-blind, skip this one.'],
  },
  {
    id: 'pilot', organ: 'neck', name: 'Head Pilot', icon: 'bi-person-arms-up', tests: 'Neck range and control', needs: ['camera'], seconds: 45,
    how: ['Turn your head left, right, up and down, as far as is comfortable.', 'Then steer the comet with your head and catch the orbs.', 'Move slowly. Stop if anything hurts.'],
  },
  {
    id: 'balloon', organ: 'lungs', name: 'Breath Balloon', icon: 'bi-balloon-fill', tests: 'Breath control', needs: ['mic'], seconds: 35,
    how: ['Stay quiet for a moment while it listens to the room.', 'Take a deep breath, then say a steady “aaah” for as long as you can.', 'The balloon grows while your voice holds.'],
  },
  {
    id: 'shoot', organ: 'hands', name: 'Finger Shooter', icon: 'bi-bullseye', tests: 'Finger aim and speed', needs: ['camera'], seconds: 60, extra: true,
    how: ['Prop the phone up, or hold it in one hand. Hold two fingers of the other hand up to the front camera, like a V.', 'Move them to aim.', 'Snap the two fingers shut to shoot. Don’t touch the screen.'],
  },
  {
    id: 'snake', organ: 'eyes', name: 'Eye Snake', icon: 'bi-arrows-move', tests: 'Eye movement in four directions', needs: ['camera'], seconds: 80, extra: true,
    how: ['Hold the phone at eye level and keep your head still.', 'First, look left, right, up and down when asked, well past the edge of the phone.', 'Then glance past an edge to turn the snake, and look back. Eat the apples.'],
  },
  {
    id: 'blow', organ: 'lungs', name: 'Blow Up', icon: 'bi-wind', tests: 'Breathing in and blowing out', needs: ['camera', 'micHelps'], seconds: 60, extra: true,
    how: ['Keep your whole face in the camera picture.', 'Breathe in with your mouth open.', 'Then round your lips and blow, long and steady. The balloon fills while you blow. Three breaths.', 'Stop if you feel dizzy.'],
  },
];
// The games that make up a Body Check.
export const CHECK_GAMES = GAMES.filter((g) => !g.extra);
export const game = (id) => GAMES.find((g) => g.id === id);

// Piecewise-linear scoring curve. Points are [x, score] with x ascending.
export function curve(x, pts) {
  if (x == null || !Number.isFinite(x)) return null;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    if (x <= x1) {
      const [x0, y0] = pts[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}
const clamp100 = (x) => Math.round(Math.max(0, Math.min(100, x)));
// Weighted mean of the parts that were measured.
function mix(parts) {
  let s = 0;
  let w = 0;
  for (const [v, k] of parts) {
    if (v == null || !Number.isFinite(v)) continue;
    s += v * k;
    w += k;
  }
  return w ? clamp100(s / w) : null;
}

const yawCurve = [[0, 0], [10, 15], [20, 45], [30, 78], [38, 100]]; // the camera follows a head turn to about 40°
export const SCORE = {
  // threshold: faintest flash seen, as a share of full brightness
  edge: (m) => mix([
    [curve(m.threshold, [[0.02, 100], [0.05, 88], [0.1, 70], [0.2, 45], [0.4, 20], [0.8, 5]]), 0.6],
    [m.accuracy != null ? 100 * m.accuracy : null, 0.25],
    [m.zones != null ? (100 * m.zones) / 8 : null, 0.15],
  ]),
  sweep: (m) => mix([
    [curve(m.maxHz, [[6000, 10], [8000, 25], [10000, 40], [12000, 55], [14000, 72], [15000, 80], [16000, 88], [17000, 95], [18000, 100]]), 0.65],
    [m.lrTotal ? (100 * m.lrCorrect) / m.lrTotal : null, 0.35],
  ]),
  storm: (m) => {
    const steady = mix([
      [curve(m.wobble, [[0.02, 100], [0.05, 85], [0.1, 62], [0.2, 35], [0.4, 10]]), 0.6],
      [m.inside != null ? 100 * m.inside : null, 0.4],
    ]);
    return mix([
      [curve(m.rate, [[3, 10], [5, 35], [7, 60], [9, 80], [11, 95], [12, 100]]), 0.55],
      [curve(m.rhythmCv, [[0.06, 100], [0.12, 85], [0.2, 62], [0.3, 40], [0.45, 15]]), 0.15],
      [steady, 0.3],
    ]);
  },
  memory: (m) => clamp100(curve(m.span, [[0, 0], [2, 15], [3, 30], [4, 48], [5, 65], [6, 80], [7, 92], [8, 100]])),
  clash: (m) => mix([
    [m.correct ? curve(m.avgMs, [[600, 100], [800, 88], [1000, 72], [1300, 50], [1800, 25], [2500, 10]]) : 0, 0.6],
    [m.accuracy != null ? 100 * m.accuracy : null, 0.4],
  ]),
  pilot: (m) => {
    const lim = (d) => (d == null ? null : Math.min(38, d));
    const parts = [curve(m.left, yawCurve), curve(m.right, yawCurve), curve(m.up, [[0, 0], [5, 15], [12, 55], [20, 100]]), curve(m.down, [[0, 0], [5, 15], [15, 55], [25, 100]])].filter((x) => x != null);
    const range = parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : null;
    const balance = m.left != null && m.right != null ? 100 - Math.min(100, 4 * Math.abs(lim(m.left) - lim(m.right))) : null;
    return mix([[range, 0.5], [balance, 0.15], [m.orbsTotal ? (100 * m.orbs) / m.orbsTotal : null, 0.35]]);
  },
  balloon: (m) => mix([
    [curve(m.seconds, [[0, 0], [3, 10], [6, 30], [10, 55], [15, 78], [20, 92], [25, 100]]), 0.8],
    [m.seconds >= 2 ? curve(m.steadyCv, [[0.08, 100], [0.15, 85], [0.25, 62], [0.4, 35], [0.7, 10]]) : null, 0.2],
  ]),
  // Mostly the guided blinks (a part-way one earns a little); the share of normal blinks that closed fully
  // counts for a fifth, when at least 3 were seen.
  blink: (m) => mix([
    [m.reps ? (100 * (m.complete + 0.4 * m.partial)) / m.reps : null, 0.8],
    [m.baseBlinks >= 3 ? curve(m.baseComplete, [[0, 10], [0.25, 45], [0.5, 75], [0.75, 92], [0.9, 100]]) : null, 0.2],
  ]),
  shoot: (m) => mix([
    [m.targets ? curve(m.hits / m.targets, [[0, 0], [0.3, 25], [0.6, 55], [0.85, 85], [1, 100]]) : 0, 0.5],
    [m.shots ? curve(m.accuracy, [[0, 0], [0.3, 30], [0.6, 65], [0.85, 90], [1, 100]]) : 0, 0.25],
    [m.hits ? curve(m.avgMs, [[1100, 100], [1600, 85], [2200, 60], [3000, 35], [4200, 10]]) : 0, 0.25],
  ]),
  // Directions that could not be told from looking straight ahead may be the camera's fault, so they count for little.
  snake: (m) => mix([
    [curve(m.apples, [[0, 0], [3, 25], [8, 55], [14, 80], [20, 100]]), 0.8],
    [(100 * m.ways) / 4, 0.1],
    [curve(m.bites, [[0, 100], [3, 50], [6, 0]]), 0.1],
  ]),
  blow: (m) => mix([
    [curve(m.best, [[0, 0], [2, 20], [4, 45], [7, 72], [9, 85], [12, 100]]), 0.6],
    [(100 * m.blows) / m.breaths, 0.2],
    [(100 * m.breathsIn) / m.breaths, 0.2],
  ]),
};
export const scoreGame = (id, m) => (m ? SCORE[id]?.(m) ?? null : null);

export const stars = (score) => (score == null ? 0 : score >= 85 ? 3 : score >= 65 ? 2 : score >= 40 ? 1 : 0);
export function scoreLabel(score) {
  if (score == null) return 'Not checked';
  if (score >= 85) return 'Excellent';
  if (score >= 70) return 'Strong';
  if (score >= 55) return 'Good';
  if (score >= 40) return 'Fair';
  return 'Needs care';
}

// Organ scores from one check's game results ({ edge: { score, m }, … }). Brain averages its two games.
export function organScores(results) {
  const out = {};
  for (const o of ORGANS) {
    const vals = GAMES.filter((g) => g.organ === o.id).map((g) => results[g.id]?.score).filter((v) => v != null);
    out[o.id] = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  }
  return out;
}
export function overallScore(organs) {
  const vals = Object.values(organs).filter((v) => v != null);
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
}

// One game a day earns double XP. The same game for everyone on the same day.
// Blink Coach joined the rotation on ROTATION_8_FROM. Earlier days keep the seven-game rotation, so XP
// already earned on a past day's challenge never changes.
const ROTATION_7 = ['edge', 'sweep', 'storm', 'memory', 'clash', 'pilot', 'balloon'];
const ROTATION_8_FROM = '2026-12-18';
const ROTATION_11_FROM = '2026-12-21'; // the three hands-free games join
export function dailyGame(now = Date.now()) {
  const key = dayKey(now);
  let h = 7;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const ids = key < ROTATION_8_FROM ? ROTATION_7 : (key < ROTATION_11_FROM ? CHECK_GAMES : GAMES).map((g) => g.id);
  return ids[h % ids.length];
}

// ---------- words for the result screens and the report ----------
const kHz = (hz) => `${(hz / 1000).toFixed(1)} kHz`;
const pct = (x) => `${Math.max(1, Math.round(100 * x))}%`;
const sec = (s) => `${s.toFixed(1)} s`;
const rhythmWord = (cv) => (cv == null ? '–' : cv <= 0.12 ? 'very even' : cv <= 0.2 ? 'even' : cv <= 0.3 ? 'a little uneven' : 'uneven');

// Rows of [label, value] for a game's result panel.
export function metricRows(id, m) {
  if (!m) return [];
  switch (id) {
    case 'edge':
      return [['Faintest flash you caught', pct(m.threshold)], ['Directions seen', `${m.zones} of 8`], ['Hits', `${m.hits} of ${m.trials}`], ['Reaction', m.rtMs ? `${Math.round(m.rtMs)} ms` : '–']];
    case 'sweep':
      return [['Highest tone you heard', m.maxHz ? kHz(m.maxHz) : '–'], ['Left–right beeps', `${m.lrCorrect} of ${m.lrTotal}`], ['Missed on the left', String(m.missL ?? 0)], ['Missed on the right', String(m.missR ?? 0)]];
    case 'storm':
      return [['Taps in 10 seconds', String(m.taps)], ['Taps a second', m.rate.toFixed(1)], ['Rhythm', rhythmWord(m.rhythmCv)], ['Steady hold', m.inside != null ? `${pct(m.inside)} in the circle` : 'skipped (no motion sensor)']];
    case 'memory':
      return [['Longest sequence', `${m.span} tiles`], ['Rounds cleared', String(m.rounds)], ['Misses', String(m.misses)]];
    case 'clash':
      return [['Right answers', String(m.correct)], ['Accuracy', pct(m.accuracy)], ['Time per answer', m.avgMs ? `${Math.round(m.avgMs)} ms` : '–'], ['Slow-down on clashing words', m.clashMs == null ? '–' : m.clashMs >= 15 ? `+${Math.round(m.clashMs)} ms` : 'Hardly any']];
    case 'pilot':
      return [['Turn left / right', `${fmtDeg(m.left)} / ${fmtDeg(m.right)}`], ['Look up / down', `${fmtDeg(m.up)} / ${fmtDeg(m.down)}`], ['Orbs caught', `${m.orbs} of ${m.orbsTotal}`]];
    case 'balloon':
      return [['Longest steady “aaah”', sec(m.seconds)], ['Steadiness', m.steadyCv == null ? '–' : m.steadyCv <= 0.15 ? 'very steady' : m.steadyCv <= 0.3 ? 'steady' : 'wobbly']];
    case 'blink':
      return [
        ['Guided blinks complete', `${m.complete} of ${m.reps}`],
        ['Part-way or too quick', String(m.partial)],
        ['Missed', String(m.missed)],
        ['Normal blinks that closed fully', m.baseBlinks ? `${m.baseFull} of ${m.baseBlinks}` : 'none seen'],
        ['Normal blinks a minute', m.ratePerMin != null ? String(Math.round(m.ratePerMin)) : '–'],
      ];
    case 'shoot':
      return [['Targets hit', `${m.hits} of ${m.targets}`], ['Shots on target', m.shots ? `${Math.round(100 * m.accuracy)}%` : '–'], ['Time to hit', m.avgMs ? sec(m.avgMs / 1000) : '–']];
    case 'snake':
      return [['Apples eaten', String(m.apples)], ['Turns made with your eyes', String(m.turns)], ['Directions read clearly', `${m.ways} of 4`], ['Tail bites', String(m.bites)]];
    case 'blow':
      return [
        ['Longest blow', sec(m.best)], ['Blows seen', `${m.blows} of ${m.breaths}`], ['Breaths in seen', `${m.breathsIn} of ${m.breaths}`],
        ['Air heard while blowing', m.heard == null ? 'microphone off' : m.heard >= 0.6 ? 'yes' : m.heard >= 0.25 ? 'some of the time' : 'hardly any'],
      ];
    default:
      return [];
  }
}

// A few words under a game's result, for numbers that need context. Null for games that need none.
export function gameNote(id, m) {
  if (id === 'blow' && m) return 'The camera sees your lips, not the air, so this times how long you kept blowing. It is a breathing exercise, not a lung test.';
  if (id === 'snake' && m) return 'Phone cameras read left and right better than up and down. Good light and a steady head help. This is eye-movement practice, not an eye test.';
  if (id !== 'blink' || !m) return null;
  const lead = m.baseBlinks >= 3 && m.baseComplete < 0.5 ? `${m.basePartial} of your ${m.baseBlinks} normal blinks closed only part-way. ` : '';
  return `${lead}A complete blink spreads a fresh, even layer of tears over the eye; a part-way blink leaves the lower part uncovered, so it dries out sooner. Most people blink less often and less fully while looking at a screen. A habit check, not a diagnosis. Sources: Portello et al., Optometry and Vision Science, 2013; blink exercises, Kim et al., Contact Lens & Anterior Eye, 2021.`;
}

function blinkMeaning(m) {
  if (m.baseBlinks >= 3 && m.baseComplete < 0.5) return 'Most of your normal blinks closed only part-way. That is common while looking at a screen, and it lets the tear film dry out between blinks.';
  if (m.baseBlinks >= 3) return 'Most of your normal blinks closed all the way, which keeps a fresh layer of tears over the eye.';
  return 'A complete blink spreads a fresh layer of tears over the eye.';
}
const fmtDeg = (d) => (d == null ? '–' : `${Math.round(d)}°`);

// What each organ's numbers mean, in plain words, with one tip.
export function organNote(id, results) {
  const r = (g) => results[g]?.m;
  switch (id) {
    case 'eyes': {
      const m = r('edge');
      const b = r('blink');
      if (!m && !b) return null;
      const s = results.edge?.score;
      const headline = [];
      const meaning = [];
      if (m) {
        headline.push(`Caught flashes in ${m.zones} of 8 directions, down to ${pct(m.threshold)} brightness.`);
        meaning.push(s >= 70 ? 'Sharp side vision and contrast on a phone screen.'
          : s >= 45 ? 'Fair. Tired eyes, glare and smudged glasses all lower this.'
            : 'Low today. Try again in good light. If your side vision often seems patchy, see an eye doctor.');
      }
      if (b) {
        headline.push(`Closed fully on ${b.complete} of ${b.reps} guided blinks${b.baseBlinks ? `, and on ${b.baseFull} of ${b.baseBlinks} normal ones` : ''}.`);
        meaning.push(blinkMeaning(b));
      }
      return {
        headline: headline.join(' '),
        meaning: meaning.join(' '),
        tip: b ? 'Every 20 minutes, look about 6 metres away for 20 seconds, then do three slow, full blinks: close, squeeze gently, open.'
          : 'Every 20 minutes, look about 6 metres away for 20 seconds.',
      };
    }
    case 'ears': {
      const m = r('sweep');
      if (!m) return null;
      const side = (m.missL || 0) > (m.missR || 0) + 1 ? 'left' : (m.missR || 0) > (m.missL || 0) + 1 ? 'right' : null;
      return {
        headline: `Heard tones up to ${m.maxHz ? kHz(m.maxHz) : '–'}, and got ${m.lrCorrect} of ${m.lrTotal} left–right beeps.`,
        meaning: (m.maxHz >= 16000 ? 'A wide hearing range.'
          : m.maxHz >= 13000 ? 'Typical for adults. The top end drops slowly with age and with loud sound.'
            : 'Lower than typical, or your speaker cuts off high tones. Try again with earphones. If you often struggle to follow speech, get a hearing check.')
          + (side ? ` You missed more quiet beeps on the ${side}.` : ''),
        tip: 'Keep earphone volume under 60%, for no more than 60 minutes at a time.',
      };
    }
    case 'hands': {
      const m = r('storm');
      if (!m) return null;
      return {
        headline: `${m.rate.toFixed(1)} taps a second with a ${rhythmWord(m.rhythmCv)} rhythm${m.inside != null ? `, and the bubble stayed in the circle ${pct(m.inside)} of the time` : ''}.`,
        meaning: results.storm.score >= 70 ? 'Quick, even fingers and a steady grip.' : 'Cold, tired or tense hands are slower. Warm up and try again.',
        tip: 'Grip the phone loosely, and stretch your fingers and wrists between matches.',
      };
    }
    case 'brain': {
      const a = r('memory');
      const b = r('clash');
      if (!a && !b) return null;
      const parts = [];
      if (a) parts.push(`remembered ${a.span} tiles in a row`);
      if (b) parts.push(`got ${b.correct} colours right at ${Math.round(b.avgMs || 0)} ms each`);
      const text = parts.join(', and ');
      return {
        headline: `${text[0].toUpperCase()}${text.slice(1)}.`,
        meaning: `${a ? 'Most adults remember about 5 or 6 tiles. ' : ''}${b ? 'Color Clash measures how well you ignore a distraction.' : ''}`.trim(),
        tip: 'Sleep is the biggest booster for memory and focus. The readiness test shows how rested you are.',
      };
    }
    case 'neck': {
      const m = r('pilot');
      if (!m) return null;
      const asym = m.left != null && m.right != null && Math.abs(Math.min(38, m.left) - Math.min(38, m.right)) > 10;
      return {
        headline: `Turned ${fmtDeg(m.left)} left and ${fmtDeg(m.right)} right, looked ${fmtDeg(m.up)} up and ${fmtDeg(m.down)} down, and caught ${m.orbs} of ${m.orbsTotal} orbs.`,
        meaning: `The camera can follow your head to about 40°, so full marks start there.${asym ? ' You turned less to one side; a stiff side is common after long sessions.' : ''}`,
        tip: 'Hold the phone near eye level and roll your shoulders between matches. Stop if moving hurts, and see a doctor if pain lasts.',
      };
    }
    case 'lungs': {
      const m = r('balloon');
      if (!m) return null;
      return {
        headline: `Held a steady “aaah” for ${sec(m.seconds)}.`,
        meaning: 'Many adults can hold one for 15 seconds or more; under 10 seconds is short. A cold, a dry throat or a noisy room lowers it.',
        tip: 'Between matches, breathe slowly: in for 4 seconds, out for 6.',
      };
    }
    default:
      return null;
  }
}

// ---------- XP and badges from the Body Check ----------
export const BODY_XP = { play: 15, check: 60, best: 10 };

// XP for every game played (more for higher scores, double on the daily game, a bonus for a new best)
// and for every finished Body Check.
export function xpForBody(body) {
  const plays = [...(body?.plays || [])].sort((a, b) => a.at - b.at);
  const best = {};
  let xp = 0;
  for (const p of plays) {
    let x = BODY_XP.play + Math.floor((p.score || 0) / 10);
    if (p.game === dailyGame(p.at)) x *= 2;
    if (best[p.game] != null && p.score > best[p.game]) x += BODY_XP.best;
    best[p.game] = Math.max(best[p.game] ?? -1, p.score ?? 0);
    xp += x;
  }
  return xp + (body?.checks || []).length * BODY_XP.check;
}

export function bestScores(body) {
  const best = {};
  for (const p of body?.plays || []) if (p.score != null && (best[p.game] == null || p.score > best[p.game])) best[p.game] = p.score;
  return best;
}

const firstPlay = (body, ok) => [...(body?.plays || [])].sort((a, b) => a.at - b.at).find(ok)?.at ?? null;
export const BODY_BADGES = [
  { id: 'full_body', icon: 'bi-heart-pulse-fill', name: 'Full Body Check', desc: 'Finish a Body Check.',
    test: ({ body }) => [...(body?.checks || [])].sort((a, b) => a.at - b.at)[0]?.at ?? null },
  { id: 'hawk_eye', icon: 'bi-binoculars-fill', name: 'Hawk Eye', desc: 'Score 85 or more in Edge Sight.',
    test: ({ body }) => firstPlay(body, (p) => p.game === 'edge' && p.score >= 85) },
  { id: 'golden_ears', icon: 'bi-ear-fill', name: 'Golden Ears', desc: 'Hear a 16 kHz tone in Sound Sweep.',
    test: ({ body }) => firstPlay(body, (p) => p.game === 'sweep' && p.m?.maxHz >= 16000) },
  { id: 'lightning_hands', icon: 'bi-hand-index-thumb-fill', name: 'Lightning Hands', desc: 'Tap 10 times a second in Tap Storm.',
    test: ({ body }) => firstPlay(body, (p) => p.game === 'storm' && p.m?.rate >= 10) },
  { id: 'memory_master', icon: 'bi-grid-3x3-gap-fill', name: 'Memory Master', desc: 'Remember 7 tiles in a row.',
    test: ({ body }) => firstPlay(body, (p) => p.game === 'memory' && p.m?.span >= 7) },
  { id: 'iron_lungs', icon: 'bi-balloon-fill', name: 'Big Breath', desc: 'Hold a steady “aaah” for 20 seconds.',
    test: ({ body }) => firstPlay(body, (p) => p.game === 'balloon' && p.m?.seconds >= 20) },
  { id: 'all_rounder', icon: 'bi-gem', name: 'All-Rounder', desc: 'Score 70 or more in every part of one Body Check.',
    test: ({ body }) => [...(body?.checks || [])].sort((a, b) => a.at - b.at).find((c) => ORGANS.every((o) => (c.organs?.[o.id] ?? 0) >= 70))?.at ?? null },
];

// A finished Body Check, ready to save.
export function buildCheck(results, { at = Date.now(), id, sim = false } = {}) {
  const organs = organScores(results);
  return {
    id, at, sim, organs, overall: overallScore(organs),
    games: Object.fromEntries(Object.entries(results).map(([g, r]) => [g, { score: r.score, m: r.m, playId: r.playId }])),
  };
}
