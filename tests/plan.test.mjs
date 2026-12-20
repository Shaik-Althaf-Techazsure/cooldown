import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, cleanPlan, foodFits, safeLine, allowedMoves, minutesFor, fitStreak, DEFAULT_ANSWERS, GOALS, FOODS, AVOIDS, PAINS, LEVELS, DAYS } from '../js/fit/plan.js';
import { MOVES } from '../js/fit/moves.js';
import { makeCheck } from '../js/fit/posture.js';
import { coachFacts, readJson, cleanBase, askWithKey, AiError, COACH_MODELS, DEFAULT_MODEL } from '../js/fit/ai.js';

const check = makeCheck({ id: 'c1', front: { shoulders: 6, head: 1, sway: 0 }, side: { headFwd: 24, trunk: 4, hipShift: 2 } });
const eats = (plan) => [...plan.food.meals.flatMap((m) => m.options), ...plan.food.more];

test('the built-in plan fits every mix of answers', () => {
  for (const goal of Object.keys(GOALS)) for (const food of Object.keys(FOODS)) for (const avoid of [[], ['milk'], ['gluten', 'nuts'], Object.keys(AVOIDS)]) {
    for (const [days, minutes, level, pain, careful] of [[2, 5, 'new', [], []], [4, 15, 'some', ['knee'], []], [6, 30, 'regular', Object.keys(PAINS), []], [5, 20, 'new', ['back'], ['pregnant']]]) {
      const a = { ...DEFAULT_ANSWERS, goal, food, avoid, days, minutes, level, pain, careful };
      const p = buildPlan(a, check);
      const ids = new Set(allowedMoves(a));
      assert.equal(p.week.length, 7);
      assert.equal(p.week.filter((d) => d.title !== 'Easy day').length, days);
      for (const d of p.week) {
        assert.ok(d.items.length >= 1, JSON.stringify(a));
        for (const x of d.items) assert.ok(ids.has(x.id), `${x.id} is not allowed`);
        assert.ok(minutesFor(d.items) <= Math.max(minutes, 5) + 1, `${minutesFor(d.items)} min for ${minutes}`);
      }
      assert.equal(p.food.meals.length, 4, `${food} without ${avoid}`);
      for (const x of eats(p)) assert.ok(foodFits(x, a), `${x} for ${food} without ${avoid}`);
    }
  }
});

test('a posture finding leads the week, and sore or at-risk people get only what suits them', () => {
  const p = buildPlan({ ...DEFAULT_ANSWERS, days: 3 }, check);
  for (const i of [0, 2, 4]) assert.ok(p.week[i].items.some((x) => x.id === 'chin_tuck'), DAYS[i]);
  assert.match(p.summary, /what your posture check showed/);
  assert.ok(!allowedMoves({ pain: ['knee'], careful: [] }).some((id) => MOVES[id].avoid?.includes('knee')));
  assert.ok(allowedMoves({ pain: [], careful: ['heart'] }).every((id) => MOVES[id].gentle));
  assert.ok(allowedMoves({ pain: Object.keys(PAINS), careful: ['heart'] }).length >= 5);
  const egg = buildPlan({ ...DEFAULT_ANSWERS, food: 'nonveg' });
  assert.ok(egg.food.meals.every((m) => m.meal === 'Snack' || /egg|chicken|fish/i.test(m.options[0])), JSON.stringify(egg.food.meals));
});

test('food words: what each diet leaves out, and what only sounds like it', () => {
  const a = (food, avoid = []) => ({ food, avoid });
  for (const [text, who, fits] of [
    ['Chicken curry and rice', a('veg'), false], ['Chicken curry and rice', a('nonveg'), true], ['Two boiled eggs', a('veg'), false], ['Two boiled eggs', a('egg'), true],
    ['Eggplant (baingan) bharta', a('veg'), true], ['Paneer bhurji', a('vegan'), false], ['Oats with almond milk', a('vegan'), true], ['Oats with almond milk', a('veg', ['nuts']), false],
    ['Coconut chutney', a('veg', ['nuts']), true], ['Peanut butter on apple', a('vegan'), true], ['Peanut butter on apple', a('veg', ['nuts']), false], ['Bajra roti and dal', a('veg', ['gluten']), true],
    ['Two rotis and dal', a('veg', ['gluten']), false], ['Aloo sabzi', a('jain'), false], ['Moong dal and rice', a('jain'), true], ['Soya keema', a('veg'), true], ['Soya keema', a('veg', ['soy']), false],
    ['Tofu stir-fry', a('veg', ['soy']), false], ['Yogurt with honey', a('vegan'), false], ['Coconut yogurt', a('vegan'), true], ['Fish curry', a('nonveg', ['fish']), false], ['Buttermilk', a('veg', ['milk']), false],
    ['Vegetable kebabs', a('veg'), true], ['Seekh kebab', a('veg'), false], ['Rice noodles with vegetables', a('veg', ['gluten']), true],
  ]) assert.equal(foodFits(text, who), fits, `${text} for ${JSON.stringify(who)}`);
  assert.ok(!safeLine('Keep to 1500 kcal a day') && !safeLine('Try intermittent fasting') && !safeLine('Take a vitamin D supplement') && !safeLine('This cures back pain') && !safeLine('Lose 5 kg this month'));
  assert.ok(safeLine('Have breakfast within an hour of waking') && safeLine('Stand up every 30 minutes'));
});

const answer = () => ({
  summary: 'Your head sits 24 degrees forward, so this week trains your neck and upper back.',
  week: DAYS.map((day, i) => ({ day, title: i % 2 ? 'Easy day' : 'Neck and <b>back</b>', exercises: i % 2 ? [{ id: 'chin_tuck', sets: 1, reps: 8 }] : [{ id: 'neck_stretch', sets: 1, reps: 2 }, { id: 'chin_tuck', sets: 2, reps: 10 }, { id: 'march', sets: 1, reps: 20 }] })),
  food: { idea: 'Half your plate vegetables.', meals: [{ meal: 'Breakfast', options: ['Idli with sambar', 'Egg omelette with toast'] }, { meal: 'Lunch', options: ['Chicken curry'] }, { meal: 'Snacks', options: ['A fruit'] }], more: ['Dal and chana', 'Fish twice a week'], less: ['Cola', 'Eat under 1200 calories'] },
  habits: ['Stand up every 30 minutes', 'Take 500 mg magnesium'],
});

test('an AI plan is kept when it is good, and cleaned line by line', () => {
  const p = cleanPlan(answer(), DEFAULT_ANSWERS, check);
  assert.equal(p.by, 'ai');
  assert.match(p.summary, /24 degrees/);
  assert.equal(p.week[0].title, 'Neck and bback/b'); // no markup survives
  assert.deepEqual(p.week[0].items.map((x) => x.id), ['march', 'chin_tuck', 'neck_stretch']); // warm up first, stretch last
  const meal = Object.fromEntries(p.food.meals.map((m) => [m.meal, m.options]));
  assert.deepEqual(meal.Breakfast, ['Idli with sambar']);
  assert.ok(meal.Lunch.length && !meal.Lunch.some((x) => /chicken/i.test(x))); // nothing left, so the built-in ideas
  assert.deepEqual(meal.Snack, ['A fruit']);
  assert.ok(meal.Dinner.length);
  assert.deepEqual(p.food.more, ['Dal and chana']);
  assert.deepEqual(p.food.less, ['Cola']);
  assert.deepEqual(p.habits, ['Stand up every 30 minutes']);
});

test('an AI cannot add exercises the person should not do, or silly amounts', () => {
  const raw = answer();
  raw.week[0].exercises = [{ id: 'squat', sets: 3, reps: 10 }, { id: 'backflip', sets: 1, reps: 5 }, { id: 'march', sets: 90, reps: 5000 }, { id: 'chin_tuck', sets: -2, reps: 'lots' }, { id: 'chin_tuck', sets: 1, reps: 5 }];
  const p = cleanPlan(raw, { ...DEFAULT_ANSWERS, minutes: 60, pain: ['knee'] }, check);
  assert.deepEqual(p.week[0].items, [{ id: 'march', sets: 4, reps: 30 }, { id: 'chin_tuck', sets: 2, reps: 8 }]);
  assert.ok(p.dropped >= 3);
  const tight = cleanPlan({ ...raw, week: raw.week.map((d) => ({ ...d, exercises: ['chin_tuck', 'squat', 'plank', 'march', 'wall_angel', 'side_bend'].map((id) => ({ id, sets: 4, reps: 20, seconds: 60 })) })) }, { ...DEFAULT_ANSWERS, minutes: 10 }, check);
  for (const d of tight.week) assert.ok(d.items.length === 1 || minutesFor(d.items) <= 14, `${minutesFor(d.items)} minutes`);
  const gentle = cleanPlan(raw, { ...DEFAULT_ANSWERS, minutes: 60, careful: ['heart'] }, check);
  assert.ok(gentle.week.every((d) => d.items.every((x) => MOVES[x.id].gentle && x.sets <= 2)));
});

test('a useless answer gives no plan', () => {
  for (const x of [null, 'hello', [], {}, { week: 'soon' }, { week: [{ day: 'Monday', exercises: [{ id: 'chin_tuck' }] }] }, { week: DAYS.map((day) => ({ day, exercises: [{ id: 'nope' }] })) }]) assert.equal(cleanPlan(x, DEFAULT_ANSWERS, check), null);
});

test('only numbers and listed choices are sent', () => {
  const old = makeCheck({ id: 'c0', at: Date.now() - 5 * 864e5, front: null, side: { headFwd: 29, trunk: 4, hipShift: 2 } });
  const f = coachFacts({ ...DEFAULT_ANSWERS, avoid: ['nuts'], careful: ['pregnant'], name: 'Althaf', note: 'call me' }, [old, check], [{ at: Date.now() - 864e5, id: 'squat' }]);
  assert.equal(f.posture_score, check.score);
  assert.equal(f.days_between_checks, 5);
  assert.equal(f.workouts_last_7_days, 1);
  const head = f.posture.find((x) => x.measure === 'headFwd');
  assert.deepEqual([head.degrees, head.degrees_at_first_check, head.level], [24, 29, 'clear']);
  assert.equal(head.what, 'The head sits in front of your shoulders');
  const s = JSON.stringify(f);
  assert.ok(!/Althaf|call me|pregnant|c0|c1/.test(s)); // which care box was ticked stays on the phone
  assert.ok(f.take_extra_care);
  assert.deepEqual(coachFacts(DEFAULT_ANSWERS).posture, []);
});

test('reading the answer, and which addresses a key may go to', () => {
  assert.deepEqual(readJson('Here you go:\n```json\n{"a":{"b":1}}\n```'), { a: { b: 1 } });
  for (const x of ['', 'no', '{oops}', '[1]', null]) assert.equal(readJson(x), null);
  assert.equal(cleanBase(' https://creditclaim.reskilll.com/llm/ '), 'https://creditclaim.reskilll.com/llm');
  assert.equal(cleanBase('https://api.example.com/v1/messages'), 'https://api.example.com');
  for (const x of ['http://creditclaim.reskilll.com/llm', 'https://user:pw@evil.com', 'ftp://x.com', 'evil.com', '', 'https://x.com/../y', 'https://x.com?a=1']) assert.equal(cleanBase(x), null, x);
  assert.ok(COACH_MODELS.some((m) => m.id === DEFAULT_MODEL) && new Set(COACH_MODELS.map((m) => m.id)).size === 15);
});

test('asking with a key: what goes out, and what each failure says', async () => {
  const real = globalThis.fetch;
  let sent;
  const reply = (status, body) => (globalThis.fetch = async (url, o) => {
    sent = { url, ...o };
    return { status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  });
  const me = { base: 'https://ai.example/llm/', key: 'k-test', model: DEFAULT_MODEL };
  try {
    reply(200, { content: [{ type: 'thinking', thinking: 'hm {' }, { type: 'text', text: `\`\`\`json\n${JSON.stringify(answer())}\n\`\`\`` }], stop_reason: 'end_turn' });
    const raw = await askWithKey(me, coachFacts(DEFAULT_ANSWERS, [check]));
    assert.ok(cleanPlan(raw, DEFAULT_ANSWERS, check));
    assert.equal(sent.url, 'https://ai.example/llm/v1/messages');
    assert.equal(sent.headers.Authorization, 'Bearer k-test');
    assert.equal(sent.redirect, 'error');
    assert.equal(JSON.parse(sent.body).model, DEFAULT_MODEL);
    for (const [status, body, says] of [[401, '', /did not accept this key/], [402, '', /used up/], [404, '', /does not have that model/], [500, '', /500/], [200, 'oops', /not a plan/], [200, { content: [{ type: 'text', text: '{"week":[' }], stop_reason: 'max_tokens' }, /cut off/]]) {
      reply(status, body);
      await assert.rejects(askWithKey(me, {}), (e) => e instanceof AiError && says.test(e.message), `${status}`);
    }
    sent = null;
    await assert.rejects(askWithKey({ ...me, base: 'http://ai.example' }, {}), /https/);
    assert.equal(sent, null);
  } finally {
    globalThis.fetch = real;
  }
});

test('the streak counts days in a row with a check or a workout', () => {
  const now = new Date(2026, 11, 20, 9).getTime();
  const d = (n) => ({ at: now - n * 864e5 });
  assert.equal(fitStreak([d(1)], [d(2), d(3), d(5)], now), 3); // today is still open
  assert.equal(fitStreak([d(0)], [d(1)], now), 2);
  assert.equal(fitStreak([], [d(2)], now), 0);
  assert.ok(Object.keys(LEVELS).length === 3);
});
