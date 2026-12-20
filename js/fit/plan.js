// The week's plan. buildPlan makes one on the phone from fixed rules, so it always works. cleanPlan checks one written
// by an AI model: only exercises this app can show, sane amounts, and food that fits what the player eats.
// It is general wellbeing advice, not treatment, and it never counts calories or sets a weight target.
import { MOVES, MOVE_IDS } from './moves.js';

export const GOALS = { posture: 'Better posture', strong: 'Get stronger', stamina: 'More stamina', energy: 'More energy in the day', weight: 'A healthy weight' };
export const AGES = { teen: '13 to 17', adult: '18 to 39', mid: '40 to 59', senior: '60 or over' };
export const LEVELS = { new: 'Just starting', some: 'Now and then', regular: 'Most weeks' };
export const FOODS = { veg: 'Vegetarian', egg: 'Vegetarian with eggs', nonveg: 'Eats meat and fish', vegan: 'Vegan', jain: 'Jain' };
export const AVOIDS = { milk: 'Milk', gluten: 'Wheat and gluten', nuts: 'Nuts', soy: 'Soya', egg: 'Egg', fish: 'Fish and shellfish' };
export const PAINS = { neck: 'Neck', shoulder: 'Shoulder', back: 'Back', knee: 'Knee', wrist: 'Wrist' };
export const CAREFUL = { heart: 'A heart condition or high blood pressure', pregnant: 'Pregnant, or gave birth in the last 3 months', injury: 'An injury or operation in the last 3 months', dizzy: 'Dizziness, fainting or chest pain when active', condition: 'Diabetes, kidney disease or another condition that affects food or exercise' };
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const DEFAULT_ANSWERS = { goal: 'posture', age: 'adult', level: 'new', days: 4, minutes: 15, food: 'veg', avoid: [], pain: [], careful: [] };
export const dayIndex = (t = Date.now()) => (new Date(t).getDay() + 6) % 7; // Monday is 0

/** The exercises that suit these answers. Anyone who ticked a "careful" box gets only the gentle ones. */
export function allowedMoves(a) {
  return MOVE_IDS.filter((id) => {
    const m = MOVES[id];
    if ((a.careful || []).length && !m.gentle) return false;
    return !(m.avoid || []).some((x) => (a.pain || []).includes(x));
  });
}

// ---------- food ----------
// Words for what a food contains. The phrases taken out first are the ones that only sound like it ("almond milk").
const CONTAINS = {
  meat: [/\b(chicken|mutton|lamb|beef|pork|bacon|ham|sausages?|salami|turkey|duck|keema|meats?|meatballs?|kebabs?|gelatine?|bone broth)\b/i, /\bmeat[- ]free\b|\b(paneer|soya?|veg(etable|etarian|gie)?|tofu|mushroom|hara bhara) (keema|kebabs?|sausages?|meatballs?)\b|\bjackfruit meat\b/gi],
  fish: [/\b(fish|salmon|tuna|prawns?|shrimps?|crabs?|sardines?|mackerel|rohu|hilsa|pomfret|anchov(y|ies)|seafood|shellfish|squid|lobster)\b/i, null],
  egg: [/\b(eggs?|omelettes?|omelets?|anda|mayonnaise|mayo)\b/i, /\begg[- ]?(free|less)\b/gi],
  milk: [/\b(milk|milkshakes?|curds?|dahi|yogh?urts?|paneer|cheese|butter|ghee|buttermilk|chaas|lassi|raita|whey|cream|kheer|khoya|kadhi|custard|labneh)\b/i, /\b(coconut|almond|soya?|oat|rice|cashew|peanut|nut)[- ](milk|butter|curd|yogh?urt|cream)\b|\b(dairy|milk)[- ]free\b|\bvegan (curd|yogh?urt|cheese|butter)\b|\bbutter beans?\b/gi],
  nuts: [/\b(nuts?|peanuts?|groundnuts?|almonds?|cashews?|walnuts?|pistachios?|hazelnuts?|pecans?|badam|kaju|chikki|trail mix|marzipan)\b/i, /\bnut[- ]free\b/gi],
  gluten: [/\b(wheat|rotis?|chapat(i|is)|phulkas?|parathas?|bread|toast|pasta|noodles|semolina|suji|sooji|rava|upma|dal[iy]a|barley|oats?|oatmeal|porridge|naan|kulcha|poori|puri|sandwich(es)?|wraps?|biscuits?|crackers?|atta|maida|seviyan|vermicelli|couscous|bulgur|seitan|muesli|granola|cereal|soy sauce)\b/i, /\b(bajra|jowar|ragi|millet|rice|makki|corn|buckwheat|kuttu|besan|gluten[- ]free) (rotis?|chapat(i|is)|bread|toast|parathas?|wraps?|noodles|pasta|porridge|upma|oats|vermicelli|crackers?)\b|\bgluten[- ]free\b/gi],
  soy: [/\b(soya?|soybeans?|tofu|tempeh|edamame|miso)\b/i, /\bsoya?[- ]free\b/gi],
  root: [/\b(onions?|garlic|potato(es)?|aloo|carrots?|beetroots?|radish(es)?|mooli|turnips?|ginger|yams?|sweet potato(es)?|arbi|mushrooms?|honey)\b/i, null],
  honey: [/\bhoney\b/i, null],
};
const has = (text, what) => {
  const [word, notReally] = CONTAINS[what];
  return word.test(notReally ? text.replace(notReally, ' ') : text);
};
const NEVER = { veg: ['meat', 'fish', 'egg'], egg: ['meat', 'fish'], nonveg: [], vegan: ['meat', 'fish', 'egg', 'milk', 'honey'], jain: ['meat', 'fish', 'egg', 'root'] };

/** Whether a food idea fits what this person eats and avoids, judged by its words. */
export const foodFits = (text, a) => [...(NEVER[a.food] || []), ...(a.avoid || [])].every((k) => !has(text, k));

const MEALS = {
  Breakfast: ['Vegetable poha with peanuts and a fruit', 'Poha with peas and lemon, and a fruit', 'Moong dal chilla with mint chutney', 'Idli with sambar', 'Ragi dosa with sambar', 'Oats cooked in milk with a banana', 'Curd with fruit and seeds', 'Besan chilla with tomatoes and spinach', 'Two boiled eggs with whole wheat toast and a fruit', 'Sprouted moong salad with lemon and a fruit', 'Vegetable upma with a fruit'],
  Lunch: ['Two rotis, dal, a green vegetable and salad', 'Brown rice, rajma and cucumber salad', 'Bajra roti, chana and a green vegetable', 'Rice, sambar, beans and salad', 'Curd rice with cucumber and pomegranate', 'Grilled chicken, rice and a big salad', 'Fish curry, rice and a green vegetable', 'Egg curry, two rotis and salad', 'Jowar roti, moong dal and lauki'],
  Snack: ['A fruit and a handful of roasted chana', 'Roasted makhana', 'A handful of almonds and walnuts', 'A glass of buttermilk', 'Boiled chana with tomato, cucumber and lemon', 'A boiled egg and a fruit', 'A banana and pumpkin seeds'],
  Dinner: ['Moong dal khichdi with vegetables', 'Two rotis, paneer bhurji and salad', 'Vegetable soup and a besan chilla', 'Tofu and vegetable stir-fry with rice', 'Grilled fish with vegetables', 'Chicken soup with vegetables and a roti', 'Egg bhurji with two rotis and salad', 'Jowar roti with dal and palak', 'Rice with toor dal, beans and salad'],
};
const MORE = ['Vegetables and fruit: fill half your plate', 'Protein in every meal, such as dal, chana or rajma', 'Curd or buttermilk once a day', 'Eggs, fish or chicken a few times a week', 'Whole grains, such as brown rice, bajra or jowar', 'Water through the day, and a glass before each match'];
const LESS = ['Sugary drinks and energy drinks', 'Fried and packet snacks while you play', 'Salt: taste before you add it', 'Tea or coffee after 4 pm, because it keeps you awake'];
const turn = (list, n) => list.map((_, i) => list[(i + n) % list.length]);

function foodFor(a, seed = 0) {
  const fits = (x) => foodFits(x, a);
  const meals = Object.entries(MEALS).map(([meal, list]) => {
    let ok = list.filter(fits);
    // People who eat eggs, meat or fish should see some of it, not only what everyone can eat.
    if (['egg', 'nonveg'].includes(a.food)) ok = [...ok.filter((x) => ['meat', 'fish', 'egg'].some((k) => has(x, k))), ...ok.filter((x) => !['meat', 'fish', 'egg'].some((k) => has(x, k)))];
    const own = a.food === 'nonveg' || a.food === 'egg' ? [ok[0], ...turn(ok.slice(1), seed)] : turn(ok, seed);
    return { meal, options: own.filter(Boolean).slice(0, 3) };
  }).filter((m) => m.options.length);
  return { idea: a.goal === 'weight' ? 'Eat regular meals, half of each plate vegetables, and stop when you are comfortably full. Small steady habits work better than any strict diet.'
    : a.goal === 'strong' ? 'Have some protein in every meal. Your muscles rebuild after exercise, and they need it through the day.'
      : 'Eat regular meals with half your plate vegetables or fruit, and some protein each time.', meals, more: MORE.filter(fits), less: LESS };
}

// ---------- exercise ----------
const FOR = {
  headFwd: ['chin_tuck', 'shoulder_squeeze', 'wall_angel', 'chest_stretch'],
  trunk: ['hip_hinge', 'wall_angel', 'shoulder_squeeze', 'cat_cow'],
  hipShift: ['glute_bridge', 'hip_flexor', 'plank', 'calf_raise'],
  shoulders: ['shoulder_squeeze', 'side_bend', 'neck_stretch'],
  head: ['neck_stretch', 'chin_tuck'],
  sway: ['side_bend', 'march', 'calf_raise'],
  posture: ['chin_tuck', 'wall_angel', 'shoulder_squeeze', 'plank', 'hip_hinge', 'chest_stretch', 'cat_cow'],
  strong: ['squat', 'wall_push_up', 'glute_bridge', 'plank', 'hip_hinge', 'calf_raise'],
  stamina: ['march', 'step_jack', 'squat', 'calf_raise', 'wall_push_up'],
  energy: ['march', 'side_bend', 'calf_raise', 'squat', 'shoulder_squeeze'],
  weight: ['march', 'step_jack', 'squat', 'wall_push_up', 'glute_bridge', 'calf_raise'],
};
const SPREAD = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };
const LIMIT = { sets: [1, 4], reps: [4, 30], hold: [10, 60] };
const fit = (x, [lo, hi]) => Math.max(lo, Math.min(hi, Math.round(x)));
/** Stretches held on two sides, and other paced moves, count in reps too; a camera hold counts in seconds. */
export const unitOf = (id) => (MOVES[id].count === 'hold' ? 'hold' : 'reps');
export const REST_S = 20;

/** Roughly how long one exercise takes, in seconds, with its rests. */
export function secondsFor({ id, sets, reps, hold }) {
  const m = MOVES[id];
  const work = m.count === 'hold' ? hold : reps * m.secs;
  return Math.round(sets * work + sets * REST_S);
}
export const minutesFor = (items) => Math.max(1, Math.round(items.reduce((s, x) => s + secondsFor(x), 0) / 60));

function amount(id, level) {
  const m = MOVES[id];
  const step = { new: 0, some: 1, regular: 2 }[level] ?? 0;
  if (m.count === 'hold') return { id, sets: 2, hold: [15, 25, 40][step] };
  if (m.secs >= 20) return { id, sets: 1, reps: 2 }; // long stretches: once each side
  if (m.quick) return { id, sets: [1, 2, 2][step], reps: [20, 24, 30][step] };
  return { id, sets: [2, 2, 3][step], reps: [8, 10, 12][step] };
}

/** A week from the answers and the latest posture check, made on the phone with fixed rules. */
export function buildPlan(answers, check = null, at = Date.now()) {
  const a = { ...DEFAULT_ANSWERS, ...answers };
  const can = allowedMoves(a);
  const off = check ? Object.entries(check.levels).filter(([, l]) => l !== 'ok').sort((x, y) => (y[1] === 'clear') - (x[1] === 'clear')).map(([k]) => k) : [];
  const uniq = (xs) => [...new Set(xs)].filter((x) => can.includes(x));
  const forPosture = uniq([...off.flatMap((k) => FOR[k].slice(0, 2)), ...off.flatMap((k) => FOR[k]), ...FOR.posture]);
  const forGoal = uniq([...FOR[a.goal], ...FOR.posture, ...can]);
  const train = new Set(SPREAD[a.days] || SPREAD[4]);
  const budget = a.minutes * 60;
  let n = 0;
  const week = DAYS.map((_, day) => {
    const items = [];
    let used = 0;
    const add = (id, cap) => {
      if (!id || items.some((x) => x.id === id)) return;
      const x = amount(id, a.level);
      if (items.length && used + secondsFor(x) > cap) return;
      items.push(x);
      used += secondsFor(x);
    };
    if (!train.has(day)) {
      turn(forPosture, day).slice(0, 2).forEach((id) => add(id, 300));
      return { title: 'Easy day', items };
    }
    const k = n++;
    const p = turn(forPosture, k * 2);
    const g = turn(forGoal, k * 2);
    add(forPosture[0], budget); // the biggest posture point, every training day
    for (let i = 0; i < 6; i++) {
      add(g[i], budget);
      add(p[i], budget);
    }
    return { title: ['Posture and strength', 'Move and breathe', 'Back and hips', 'Whole body', 'Posture and strength', 'Whole body'][k % 6], items: order(items) };
  });
  return {
    by: 'app', at, checkId: check?.id ?? null,
    summary: `${off.length ? 'This week starts with what your posture check showed.' : check ? 'Your posture check looked good, so this week keeps it that way.' : 'A posture check will make this week fit you better.'} It also works on your goal: ${GOALS[a.goal].toLowerCase()}.`,
    week, food: foodFor(a, dayIndex(at)),
    habits: ['Stand up and walk for two minutes every half hour.', 'Hold your phone at eye level, or prop it up.', 'Put both feet on the floor and sit back in your chair when you play.', ...(a.age === 'teen' ? ['Aim for an hour of moving every day: cycling, sport and dancing all count.'] : ['Aim for at least 150 minutes of brisk walking or similar each week.'])],
  };
}

// Warm up with quick moves and finish with stretches, whatever order they were picked in.
function order(items) {
  const rank = (id) => (MOVES[id].quick ? 0 : MOVES[id].secs >= 20 ? 2 : 1);
  return items.map((x, i) => [x, i]).sort((p, q) => rank(p[0].id) - rank(q[0].id) || p[1] - q[1]).map(([x]) => x);
}

// ---------- checking an AI's plan ----------
// Lines the app never shows, whoever wrote them: calorie counting, fasting, pills, and claims to treat something.
const UNSAFE = /\b(k?cal(orie)?s?|kcal|fasting|fast for|skip (breakfast|lunch|dinner|meals?)|detox|cleanse|laxatives?|diuretics?|steroids?|fat[- ]?burners?|supplements?|tablets?|capsules?|pills?|medicines?|medications?|dos(e|age)|\d+ ?mg|keto|cures?|diagnos\w+|lose \d+|\d+ ?(kg|kilos?|pounds?|lbs?))\b/i;
export const safeLine = (text) => !UNSAFE.test(text);
const line = (x, max) => (typeof x === 'string' ? x.replace(/[<>*_`#|]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const lines = (xs, max, n, test = () => true) => (Array.isArray(xs) ? xs : []).map((x) => line(x, max)).filter((x) => x.length > 2 && safeLine(x) && test(x)).slice(0, n);

/**
 * Turns what an AI answered into a plan this app can run, or null if there is too little left. Reports what it dropped.
 * Anything missing (a day, the food ideas) is filled in from the built-in plan.
 */
export function cleanPlan(raw, answers, check = null, at = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const a = { ...DEFAULT_ANSWERS, ...answers };
  const own = buildPlan(a, check, at);
  const can = new Set(allowedMoves(a));
  let dropped = 0;
  const days = Array.isArray(raw.week) ? raw.week : [];
  const limit = { ...LIMIT, sets: a.careful.length ? [1, 2] : LIMIT.sets };
  let filled = 0;
  const week = DAYS.map((name, i) => {
    const d = days.find((x) => typeof x?.day === 'string' && x.day.trim().toLowerCase().startsWith(name.slice(0, 3).toLowerCase())) || days.find((x) => x?.day === i + 1) || (days[i]?.day == null ? days[i] : null);
    const items = [];
    for (const x of (Array.isArray(d?.exercises) ? d.exercises : []).slice(0, 8)) {
      const id = typeof x?.id === 'string' ? x.id.trim() : '';
      if (!can.has(id) || items.some((y) => y.id === id)) {
        dropped++;
        continue;
      }
      const usual = amount(id, a.level);
      const num = (v, d0) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d0);
      const long = MOVES[id].secs >= 20;
      items.push({ id, sets: fit(num(x.sets, usual.sets), limit.sets), ...(unitOf(id) === 'hold' ? { hold: fit(num(x.seconds, usual.hold), limit.hold) } : { reps: long ? fit(num(x.reps, 2), [1, 4]) : fit(num(x.reps, usual.reps), limit.reps) }) });
      // Keep to the time asked for, with a little room.
      if (items.length > 1 && items.reduce((s, y) => s + secondsFor(y), 0) > a.minutes * 60 * 1.4) {
        items.pop();
        dropped++;
      }
    }
    if (!items.length) {
      filled++;
      return own.week[i];
    }
    const title = line(d.title, 40);
    return { title: title && safeLine(title) ? title : own.week[i].title, items: order(items) };
  });
  if (filled > 4) return null; // the AI gave fewer than three usable days
  const fits = (x) => foodFits(x, a);
  const rm = Array.isArray(raw.food?.meals) ? raw.food.meals : [];
  const meals = own.food.meals.map((m) => {
    const theirs = rm.find((x) => typeof x?.meal === 'string' && x.meal.toLowerCase().startsWith(m.meal.slice(0, 5).toLowerCase()));
    const all = lines(theirs?.options, 110, 4);
    const options = all.filter(fits);
    dropped += all.length - options.length;
    return { meal: m.meal, options: options.length ? options : m.options };
  });
  const more = lines(raw.food?.more, 110, 5, fits);
  const less = lines(raw.food?.less, 110, 5);
  const idea = line(raw.food?.idea, 260);
  const habits = lines(raw.habits, 140, 5);
  const summary = line(raw.summary, 420);
  return {
    by: 'ai', at, checkId: check?.id ?? null, dropped,
    summary: summary && safeLine(summary) ? summary : own.summary,
    week,
    food: { idea: idea && safeLine(idea) && fits(idea) ? idea : own.food.idea, meals, more: more.length ? more : own.food.more, less: less.length ? less : own.food.less },
    habits: habits.length ? habits : own.habits,
  };
}

/** How many sets of the plan were done on a day, from the workout log. */
export function doneOn(log, t = Date.now()) {
  const day = new Date(t).toDateString();
  return log.filter((x) => new Date(x.at).toDateString() === day);
}
/** Days in a row, up to today (or yesterday, if today is still open), with a posture check or a workout. */
export function fitStreak(checks, log, now = Date.now()) {
  const days = new Set([...checks, ...log].map((x) => new Date(x.at).toDateString()));
  const d = new Date(now);
  if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(d.toDateString())) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}
