// The session coach. The default writer is built in: it turns the session's numbers into short sentences
// in English, Hindi or Hinglish, offline and instantly. An optional on-device language model (WebLLM)
// can rewrite the same numbers more naturally on phones with WebGPU. Neither gives medical advice.
import { CDN } from './config.js';
import { round } from './engine.js';

export const LANGS = { en: 'English', hi: 'हिन्दी', hinglish: 'Hinglish' };
const VOICE = { en: 'en-IN', hi: 'hi-IN', hinglish: 'en-IN' };

const P = {
  en: {
    title: 'Your session',
    played: (n, min) => `You played ${n} ${n === 1 ? 'match' : 'matches'} in ${min} ${min === 1 ? 'minute' : 'minutes'}.`,
    blinkLow: (b, base) => `Your blink rate dropped to ${b} a minute; relaxed, you blink about ${base} times. Blinking less dries the eyes.`,
    blinkOk: (b) => `Your blink rate held at ${b} a minute.`,
    near: (d, lim, p) => `You held the phone about ${d} cm away, closer than ${lim} cm for ${p}% of the time.`,
    distOk: (d) => `You kept a good distance from the screen, about ${d} cm.`,
    neckHigh: (a) => `Your neck was bent about ${a}° on average. Hold the phone a little higher next time.`,
    neckOk: (a) => `Your neck stayed fairly upright, about ${a}°.`,
    rtUp: (a, b, p) => `Your reaction time slowed from ${a} ms to ${b} ms (+${p}%).`,
    rtFlat: (a, b) => `Your reaction time held steady, ${a} ms to ${b} ms.`,
    breaks: (n, v, t) => `You took ${n} ${n === 1 ? 'cooldown' : 'cooldowns'}; the camera confirmed ${v} of ${t} steps.`,
    noBreaks: 'You took no cooldowns this session.',
    dark: 'You played in a dark room. Try a room light next time.',
    next: (m, min) => `Next cooldown: after ${m} ${m === 1 ? 'match' : 'matches'} or ${min} minutes, whichever comes first.`,
    good: 'Good session. Same again tomorrow.',
    push: 'Take the break, then go again.',
    steps: {
      far: (n) => ['Look far away', `Look at something about 6 metres away for ${n} seconds.`],
      neck: (n) => ['Neck reset', `Slowly look up at the ceiling, then back at the screen. ${n} times.`],
      blink: (n) => ['Slow blinks', `Blink slowly ${n} times. Close your eyes fully each time.`],
    },
    start: 'Match over. Time for a cooldown.',
    done: 'Cooldown done. Ready when you are.',
  },
  hinglish: {
    title: 'Aapka session',
    played: (n, min) => `Aapne ${min} minute mein ${n} match khele.`,
    blinkLow: (b, base) => `Aapka blink rate ${b} per minute tak gir gaya; relaxed hote hue aap lagbhag ${base} baar blink karte ho. Kam blink karne se aankhen sookhti hain.`,
    blinkOk: (b) => `Aapka blink rate ${b} per minute par theek raha.`,
    near: (d, lim, p) => `Aapne phone lagbhag ${d} cm door rakha, aur ${p}% time ${lim} cm se paas.`,
    distOk: (d) => `Screen se doori sahi rahi, lagbhag ${d} cm.`,
    neckHigh: (a) => `Aapki gardan average ${a}° jhuki rahi. Agli baar phone thoda upar rakho.`,
    neckOk: (a) => `Gardan kaafi seedhi rahi, lagbhag ${a}°.`,
    rtUp: (a, b, p) => `Aapka reaction time ${a} ms se slow hokar ${b} ms ho gaya (+${p}%).`,
    rtFlat: (a, b) => `Reaction time steady raha, ${a} ms se ${b} ms.`,
    breaks: (n, v, t) => `Aapne ${n} cooldown ${n === 1 ? 'liya' : 'liye'}; camera ne ${t} mein se ${v} steps confirm kiye.`,
    noBreaks: 'Is session mein aapne koi cooldown nahi liya.',
    dark: 'Aap andhere kamre mein khele. Agli baar room ki light on rakho.',
    next: (m, min) => `Agla cooldown: ${m} match ya ${min} minute ke baad, jo pehle ho.`,
    good: 'Badhiya session. Kal bhi aise hi.',
    push: 'Break lo, phir wapas khelo.',
    steps: {
      far: (n) => ['Door dekho', `Kisi door ki cheez ko dekho, lagbhag 6 meter door, ${n} second tak.`],
      neck: (n) => ['Neck reset', `Dheere se upar chhat ki taraf dekho, phir wapas screen par. ${n} baar.`],
      blink: (n) => ['Slow blinks', `${n} baar dheere se blink karo. Har baar aankhen poori band karo.`],
    },
    start: 'Match khatam. Ab cooldown ka time.',
    done: 'Cooldown ho gaya. Jab ready ho, khelo.',
  },
  hi: {
    title: 'आपका सेशन',
    played: (n, min) => `आपने ${min} मिनट में ${n} मैच खेले।`,
    blinkLow: (b, base) => `आपकी पलक झपकने की दर घटकर ${b} प्रति मिनट रह गई; आराम में आप लगभग ${base} बार पलक झपकाते हैं। कम पलक झपकाने से आँखें सूखती हैं।`,
    blinkOk: (b) => `आपकी पलक झपकने की दर ${b} प्रति मिनट पर ठीक रही।`,
    near: (d, lim, p) => `आपने फ़ोन लगभग ${d} सेमी दूर रखा, और ${p}% समय ${lim} सेमी से पास।`,
    distOk: (d) => `स्क्रीन से दूरी ठीक रही, लगभग ${d} सेमी।`,
    neckHigh: (a) => `आपकी गर्दन औसतन लगभग ${a}° झुकी रही। अगली बार फ़ोन थोड़ा ऊपर रखें।`,
    neckOk: (a) => `आपकी गर्दन काफ़ी सीधी रही, लगभग ${a}°।`,
    rtUp: (a, b, p) => `आपका रिएक्शन टाइम ${a} ms से धीमा होकर ${b} ms हो गया (+${p}%)।`,
    rtFlat: (a, b) => `आपका रिएक्शन टाइम स्थिर रहा, ${a} ms से ${b} ms।`,
    breaks: (n, v, t) => `आपने ${n} कूलडाउन ${n === 1 ? 'लिया' : 'लिए'}; कैमरे ने ${t} में से ${v} स्टेप की पुष्टि की।`,
    noBreaks: 'इस सेशन में आपने कोई कूलडाउन नहीं लिया।',
    dark: 'आप अँधेरे कमरे में खेले। अगली बार कमरे की लाइट जलाएँ।',
    next: (m, min) => `अगला कूलडाउन: ${m} मैच या ${min} मिनट के बाद, जो पहले हो।`,
    good: 'अच्छा सेशन। कल भी ऐसे ही।',
    push: 'ब्रेक लीजिए, फिर खेलिए।',
    steps: {
      far: (n) => ['दूर देखिए', `किसी दूर की चीज़ को देखिए, लगभग 6 मीटर दूर, ${n} सेकंड तक।`],
      neck: (n) => ['गर्दन रीसेट', `धीरे से ऊपर छत की ओर देखिए, फिर वापस स्क्रीन पर। ${n} बार।`],
      blink: (n) => ['धीमी पलकें', `${n} बार धीरे-धीरे पलकें झपकाइए। हर बार आँखें पूरी बंद कीजिए।`],
    },
    start: 'मैच ख़त्म। अब कूलडाउन का समय।',
    done: 'कूलडाउन पूरा हुआ। जब तैयार हों, खेलिए।',
  },
};

export const phrases = (lang) => P[lang] || P.en;

export function stepText(id, target, lang) {
  return phrases(lang).steps[id](target);
}

// The numbers a report is written from.
export function factsFromSession(ss, profile, settings) {
  const s = ss.summary;
  return {
    matches: s.matches,
    minutes: Math.max(1, Math.round(s.minutes)),
    blinkPerMin: s.blinkPerMin,
    blinkBaseline: Math.round(profile.blinkBaseline || 15),
    blinkLow: s.flags.includes('blink'),
    distanceCm: s.distanceCm != null ? Math.round(s.distanceCm) : null,
    nearPct: s.nearPct,
    minDistanceCm: settings.family?.enabled ? Math.max(settings.thresholds.minDistanceCm, settings.family.minDistanceCm) : settings.thresholds.minDistanceCm,
    near: s.flags.includes('near'),
    neckDeg: s.neckDeg != null ? Math.round(s.neckDeg) : null,
    neckHigh: s.flags.includes('neck'),
    rtFirst: s.rtFirst,
    rtLast: s.rtLast,
    breaks: s.breaks,
    stepsCamera: s.stepsCamera,
    stepsTotal: s.stepsTotal,
    dark: s.flags.includes('dark'),
    next: ss.plan,
    anyFlag: s.flags.some((f) => f !== 'dark'),
  };
}

export function writeReport(f, lang = 'en') {
  const p = phrases(lang);
  const lines = [p.played(f.matches, f.minutes)];
  if (f.blinkPerMin != null) lines.push(f.blinkLow ? p.blinkLow(round(f.blinkPerMin), f.blinkBaseline) : p.blinkOk(round(f.blinkPerMin)));
  if (f.distanceCm != null) lines.push(f.near ? p.near(f.distanceCm, f.minDistanceCm, f.nearPct) : p.distOk(f.distanceCm));
  if (f.neckDeg != null) lines.push(f.neckHigh ? p.neckHigh(f.neckDeg) : p.neckOk(f.neckDeg));
  if (f.rtFirst && f.rtLast && f.matches > 1) {
    const d = round((100 * (f.rtLast - f.rtFirst)) / f.rtFirst);
    lines.push(d >= 5 ? p.rtUp(f.rtFirst, f.rtLast, d) : p.rtFlat(f.rtFirst, f.rtLast));
  }
  lines.push(f.breaks ? p.breaks(f.breaks, f.stepsCamera, f.stepsTotal) : p.noBreaks);
  if (f.dark) lines.push(p.dark);
  if (f.next) lines.push(p.next(f.next.matches, f.next.minutes));
  lines.push(f.anyFlag ? p.push : p.good);
  return lines.join(' ');
}

// --- Optional on-device language model (WebLLM, runs on the phone's GPU through WebGPU) ---
let engine = null;
let engineModel = null;

export const aiSupported = () => typeof navigator !== 'undefined' && !!navigator.gpu;
export const aiIsLoaded = (model) => !!engine && engineModel === model;

export async function aiLoad(model, onProgress) {
  if (engine && engineModel === model) return engine;
  const webllm = await import(/* @vite-ignore */ CDN.webllm);
  engine = await webllm.CreateMLCEngine(model, { initProgressCallback: (p) => onProgress?.(p) });
  engineModel = model;
  return engine;
}

export async function aiRewrite(facts, lang, model, onProgress) {
  const e = await aiLoad(model, onProgress);
  const langName = { en: 'English', hi: 'Hindi, in Devanagari script', hinglish: 'Hinglish (Hindi in Latin letters, mixed with English)' }[lang] || 'English';
  const messages = [
    {
      role: 'system',
      content: `You are Cooldown, a friendly coach for mobile gamers. Write in ${langName}. Use only the numbers you are given and invent nothing. Write 4 or 5 short sentences: what happened, one thing to change, when the next break is. Talk about playing better, not about limits. Never diagnose or give medical advice.`,
    },
    { role: 'user', content: `Session numbers: ${JSON.stringify(facts)}` },
  ];
  const r = await e.chat.completions.create({ messages, temperature: 0.4, max_tokens: 240 });
  return (r.choices?.[0]?.message?.content || '').trim();
}

// --- Voice ---
export function speak(text, lang, enabled = true) {
  if (!enabled || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = VOICE[lang] || 'en-IN';
    const v = window.speechSynthesis.getVoices().find((x) => x.lang === u.lang) || window.speechSynthesis.getVoices().find((x) => x.lang?.startsWith(u.lang.slice(0, 2)));
    if (v) u.voice = v;
    u.rate = 1;
    window.speechSynthesis.speak(u);
  } catch {
    /* voice is optional */
  }
}
