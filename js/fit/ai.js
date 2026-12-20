// Asks an AI model to write the week's plan. Two ways to reach one:
//   care: the Cooldown Care server the phone is connected to, which holds the key (server/app/coach.py).
//   key:  the player's own key for a service that speaks the Anthropic Messages format, kept encrypted on this phone.
// Only numbers and choices from lists are sent: never a photo, a name, an email or anything typed.
import { IN_APP } from '../config.js';
import { careApi, CareError } from '../care.js';
import { allowedMoves, DEFAULT_ANSWERS } from './plan.js';
import { MOVES } from './moves.js';
import { MEASURES, daily } from './posture.js';

export const AI_HOME = 'https://creditclaim.reskilll.com/llm'; // the contest's gateway; any other with the same format works
export const DEFAULT_MODEL = 'deepseek/deepseek-v4-pro';
// The contest's list of 1 October 2026. cost: what one plan costs, roughly, next to the others.
export const COACH_MODELS = [
  { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro', note: 'The usual choice', cost: 'low' },
  { id: 'xiaomi/mimo-v2.6-pro', name: 'MiMo V2.6 Pro', note: 'Smartest of the low-cost ones', cost: 'low' },
  { id: 'z-ai/glm-5.3-flash', name: 'GLM-5.3 Flash', note: 'Good all-rounder', cost: 'low' },
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', note: 'Fastest', cost: 'low' },
  { id: 'openai/gpt-6-luna', name: 'GPT-6 Luna', note: '', cost: 'low' },
  { id: 'xiaomi/mimo-v2.6-flash', name: 'MiMo V2.6 Flash', note: '', cost: 'low' },
  { id: 'deepseek/deepseek-v4-flash', name: 'DeepSeek V4 Flash', note: 'Cheapest', cost: 'low' },
  { id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash', note: '', cost: 'medium' },
  { id: 'meta/muse-spark-1.3', name: 'Muse Spark 1.3', note: '', cost: 'medium' },
  { id: 'z-ai/glm-5.3', name: 'GLM-5.3', note: '', cost: 'medium' },
  { id: 'moonshotai/kimi-k3', name: 'Kimi K3', note: '', cost: 'high' },
  { id: 'x-ai/grok-4.7', name: 'Grok 4.7', note: '', cost: 'high' },
  { id: 'openai/gpt-6.1-sol', name: 'GPT-6.1 Sol', note: '', cost: 'high' },
  { id: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5', note: '', cost: 'high' },
  { id: 'anthropic/claude-opus-5.5', name: 'Claude Opus 5.5', note: '', cost: 'high' },
];

// The same text as PROMPT in server/app/coach.py; a test keeps them equal.
export const COACH_PROMPT = `You are a careful fitness and posture coach. You write one week of home exercise and food ideas for one person, from the data in the message. A phone measured their posture; the exercises are ones their phone can show and count.

Answer with one JSON object and nothing else, in exactly this shape:
{"summary":"","week":[{"day":"Monday","title":"","exercises":[{"id":"chin_tuck","sets":2,"reps":8}]}],"food":{"idea":"","meals":[{"meal":"Breakfast","options":["",""]},{"meal":"Lunch","options":["",""]},{"meal":"Snack","options":["",""]},{"meal":"Dinner","options":["",""]}],"more":[""],"less":[""]},"habits":[""]}

Rules:
- summary: two or three short sentences to the person. Say what their posture numbers show and what this week works on. If there is an earlier check, say what changed. Changes under 3 degrees are not real changes.
- week: all seven days, Monday to Sunday. Give a full session on "training_days" of them, within "minutes_a_day" including rests, and one or two easy exercises on the others.
- Use only ids from "allowed_exercises". Use "seconds" instead of "reps" for plank. Start low for someone who is just starting.
- Put exercises for the measures marked mild or clear into most days.
- food: everyday Indian home meals that fit "eats" and leave out everything in "avoids". Two or three options a meal, each under 15 words.
- habits: three to five short things to do at a desk or while gaming.
- Plain English, short sentences, no markdown. Be encouraging and factual. Never comment on looks or body size.
- Never mention calories, weights to reach, fasting, supplements, medicine or a diagnosis. This is general wellbeing advice.`;

const EATS = { veg: 'vegetarian, no eggs', egg: 'vegetarian, and eggs', nonveg: 'meat, fish and eggs too', vegan: 'vegan', jain: 'Jain: vegetarian, no eggs, no root vegetables' };

/** Exactly what is sent. The consent screen shows this same object. */
export function coachFacts(answers, checks = [], log = [], now = Date.now()) {
  const a = { ...DEFAULT_ANSWERS, ...answers };
  const days = daily(checks);
  const last = days[days.length - 1];
  const first = days.length > 1 ? days[0] : null;
  const posture = last ? Object.entries(last.values).map(([k, v]) => ({
    measure: k, what: last.levels[k] === 'ok' ? MEASURES[k].straight.replace('Your', 'The').replace(/^You /, 'They ') : MEASURES[k].off(v).replace('Your', 'The').replace(/^You /, 'They '),
    degrees: Math.round(Math.abs(v)), level: last.levels[k], ...(first?.values[k] != null ? { degrees_at_first_check: Math.round(Math.abs(first.values[k])) } : {}),
  })) : [];
  return {
    goal: a.goal, age: a.age, experience: a.level, training_days: a.days, minutes_a_day: a.minutes,
    eats: EATS[a.food], avoids: a.avoid, pain: a.pain, take_extra_care: a.careful.length > 0,
    posture_score: last?.score ?? null, first_posture_score: first?.score ?? null, posture,
    days_between_checks: first ? Math.round((last.at - first.at) / 864e5) : 0,
    workouts_last_7_days: new Set(log.filter((x) => now - x.at < 7 * 864e5).map((x) => new Date(x.at).toDateString())).size,
    allowed_exercises: allowedMoves(a),
  };
}

/** The JSON object inside an answer, even with a code fence or a sentence around it. */
export function readJson(text) {
  const s = String(text || '');
  const from = s.indexOf('{');
  const to = s.lastIndexOf('}');
  if (from < 0 || to <= from) return null;
  try {
    const x = JSON.parse(s.slice(from, to + 1));
    return x && typeof x === 'object' && !Array.isArray(x) ? x : null;
  } catch {
    return null;
  }
}

export class AiError extends Error {}
const SAYS = {
  0: 'Could not reach the AI service. Check the address and your connection.',
  400: 'The AI service did not accept the request. Try another model.',
  401: 'The AI service did not accept this key.',
  402: 'The AI credits are used up.',
  403: 'This key is not allowed to use that model.',
  404: 'The AI service does not have that model, or the address is wrong.',
  429: 'The AI service is busy or your limit is reached. Try again in a minute.',
};

/** A service address this app will send a key to: HTTPS only, without the /v1/messages part. */
export function cleanBase(url) {
  const u = String(url || '').trim().replace(/\/+$/, '').replace(/\/v1(\/messages)?$/, '');
  return /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(u) && !u.includes('..') ? u : null;
}

let seq = 0;
const waiting = new Map();
if (typeof window !== 'undefined') {
  window.__cooldownAiDone = (id, status, text) => {
    waiting.get(id)?.({ status, text });
    waiting.delete(id);
  };
}
async function post(url, key, body) {
  const n = globalThis.CooldownNative;
  if (n?.aiRequest) {
    const id = `ai${++seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => window.__cooldownAiDone(id, 0, ''), 135_000);
      waiting.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      n.aiRequest(id, url, key, body);
    });
  }
  try {
    const r = await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(130_000), redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'anthropic-version': '2023-06-01' } });
    return { status: r.status, text: await r.text() };
  } catch {
    return { status: 0, text: '' };
  }
}

/** Asks with the player's own key. Returns the parsed object; throws AiError with words for the screen. */
export async function askWithKey({ base, key, model }, facts) {
  const home = cleanBase(base);
  if (!home) throw new AiError('The address must start with https://.');
  const { status, text } = await post(`${home}/v1/messages`, key, JSON.stringify({
    model, max_tokens: 8000, system: COACH_PROMPT, messages: [{ role: 'user', content: JSON.stringify(facts) }],
  }));
  if (status !== 200) throw new AiError(SAYS[status] || (status === 0 && !IN_APP ? 'This browser could not reach the AI service. Use the Android app, or a Cooldown Care server.' : `The AI service could not answer (${status}). Try again later.`));
  const out = readJson(text);
  const said = (Array.isArray(out?.content) ? out.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
  const plan = readJson(said);
  if (!plan) throw new AiError(out?.stop_reason === 'max_tokens' ? 'The answer was cut off. Try again, or pick another model.' : 'The AI’s answer was not a plan. Try again, or pick another model.');
  return plan;
}

/** Asks through the Cooldown Care server, which holds the key. */
export async function askCare(care, facts, model) {
  try {
    return await careApi.coachPlan(care, { facts, model, consent: true });
  } catch (err) {
    if (err instanceof CareError) throw new AiError(err.message);
    throw err;
  }
}

export const moveName = (id) => MOVES[id]?.name || id;
