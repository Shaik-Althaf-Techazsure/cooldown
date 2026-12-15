// XP, levels, badges and streaks. Everything is worked out from the saved sessions and tests,
// so the numbers always match the history, and deleting a session takes its XP with it.
import { dayKey } from './energy.js';
import { xpForBody, BODY_BADGES } from './body.js';

export const XP = {
  match: 10, // each match played
  cleanMatch: 15, // bonus when a match has no warnings
  cooldown: 30, // each cooldown finished
  stepCamera: 10, // each break step the camera confirmed
  stepSelf: 4, // each step the player reported
  firstTestOfDay: 25, // the first readiness test of a day
  laterTest: 5,
};

// XP needed to go from level n to n + 1 grows by 50 each level: 100, 150, 200, …
export const levelStart = (n) => (n <= 1 ? 0 : ((n - 1) * (100 + 100 + 50 * (n - 2))) / 2);

const TIERS = ['Rookie', 'Rookie', 'Contender', 'Contender', 'Pro', 'Pro', 'Elite', 'Elite', 'Master', 'Master'];
export const levelName = (n) => TIERS[n - 1] || 'Legend';

export function levelFor(xp) {
  let n = 1;
  while (xp >= levelStart(n + 1)) n++;
  const base = levelStart(n);
  const next = levelStart(n + 1);
  return { level: n, name: levelName(n), base, next, into: xp - base, need: next - base, pct: Math.round((100 * (xp - base)) / (next - base)) };
}

const warnFlags = (m) => (m.flags || []).filter((k) => k !== 'dark');
const goodVideo = (m) => (m.detectFps ?? 0) >= 8 && (m.faceSeenPct ?? 0) >= 50;
const matchTime = (s, m) => m.startedAt || s.startedAt;

// A match is clean only if the camera saw the player for most of it (older saves have no faceSeenPct).
export const isCleanMatch = (m, simulated = false) => !warnFlags(m).length && (simulated || (m.faceSeenPct ?? 100) >= 50);

export function xpForSession(s) {
  let xp = 0;
  for (const m of s.matches || []) xp += XP.match + (isCleanMatch(m, s.simulated) ? XP.cleanMatch : 0);
  for (const b of s.breaks || []) {
    const steps = b.steps || [];
    if (!b.skipped) xp += XP.cooldown;
    for (const st of steps) xp += st.verified === 'camera' ? XP.stepCamera : st.verified === 'self' ? XP.stepSelf : 0;
  }
  return xp;
}

export function xpForTests(readiness) {
  const seen = new Set();
  let xp = 0;
  for (const r of [...readiness].sort((a, b) => a.at - b.at)) {
    const d = dayKey(r.at);
    xp += seen.has(d) ? XP.laterTest : XP.firstTestOfDay;
    seen.add(d);
  }
  return xp;
}

// A healthy day: a readiness test, a session with at least one finished cooldown, or a body game.
export function activeDays(sessions, readiness, body = null) {
  const days = new Set();
  for (const r of readiness) days.add(dayKey(r.at));
  for (const s of sessions) if ((s.breaks || []).some((b) => !b.skipped)) days.add(dayKey(s.startedAt));
  for (const p of body?.plays || []) days.add(dayKey(p.at));
  return days;
}

const prevDay = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d - 1, 12).getTime());
};

export function streakFor(days, now = Date.now()) {
  const today = dayKey(now);
  let cur = 0;
  let k = days.has(today) ? today : prevDay(today); // a streak stays alive until the end of today
  while (days.has(k)) {
    cur++;
    k = prevDay(k);
  }
  let best = 0;
  for (const d of days) {
    if (days.has(prevDay(d))) continue; // count each run once, from its first day
    let n = 0;
    let x = d;
    for (;;) {
      n++;
      const [y, m, dd] = x.split('-').map(Number);
      const next = dayKey(new Date(y, m - 1, dd + 1, 12).getTime());
      if (!days.has(next)) break;
      x = next;
    }
    best = Math.max(best, n);
  }
  return { current: cur, best: Math.max(best, cur), activeToday: days.has(today) };
}

// Each test returns the time the badge was earned, or null.
const firstMatch = (sessions, ok) => {
  for (const s of sessions) for (const m of s.matches || []) if (ok(m, s)) return matchTime(s, m);
  return null;
};
const nthBreak = (sessions, n, ok = () => true) => {
  let k = 0;
  for (const s of sessions) for (const b of s.breaks || []) if (ok(b) && ++k >= n) return s.startedAt;
  return null;
};
const nthCameraStep = (sessions, n) => {
  let k = 0;
  for (const s of sessions) for (const b of s.breaks || []) for (const st of b.steps || []) if (st.verified === 'camera' && ++k >= n) return s.startedAt;
  return null;
};

const CORE_BADGES = [
  { id: 'first_cooldown', icon: 'bi-snow2', name: 'First Cooldown', desc: 'Finish your first cooldown.',
    test: ({ sessions }) => nthBreak(sessions, 1, (b) => !b.skipped) },
  { id: 'recharged', icon: 'bi-battery-charging', name: 'Recharged', desc: 'Finish 5 cooldowns.',
    test: ({ sessions }) => nthBreak(sessions, 5, (b) => !b.skipped) },
  { id: 'proof', icon: 'bi-camera-video', name: 'Proof of Rest', desc: 'Get 10 break steps checked by the camera.',
    test: ({ sessions }) => nthCameraStep(sessions, 10) },
  { id: 'eagle_eye', icon: 'bi-eye', name: 'Eagle Eye', desc: 'Blink 12 or more times a minute through a whole match.',
    test: ({ sessions }) => firstMatch(sessions, (m) => goodVideo(m) && m.blinkPerMin >= 12 && !m.flags?.includes('blink') && !m.flags?.includes('closure')) },
  { id: 'arms_length', icon: 'bi-rulers', name: "Arm's Length", desc: 'Play a whole match without holding the phone too close.',
    test: ({ sessions }) => firstMatch(sessions, (m) => m.distanceCm != null && m.nearPct === 0) },
  { id: 'chin_up', icon: 'bi-person-standing', name: 'Chin Up', desc: 'Play a match with your neck upright at least 90% of the time.',
    test: ({ sessions }) => firstMatch(sessions, (m) => m.neckDeg != null && m.neckHighPct <= 10) },
  { id: 'clean_sweep', icon: 'bi-stars', name: 'Clean Sweep', desc: 'Play 3 matches in one session with no warnings.',
    test: ({ sessions }) => sessions.find((s) => (s.matches || []).length >= 3 && s.matches.every((m) => isCleanMatch(m, s.simulated)))?.startedAt ?? null },
  { id: 'early_bird', icon: 'bi-sunrise', name: 'Early Bird', desc: 'Take the readiness test before 9 am.',
    test: ({ readiness }) => readiness.find((r) => new Date(r.at).getHours() < 9)?.at ?? null },
  { id: 'sharp', icon: 'bi-lightning-charge', name: 'Sharp', desc: 'Score 80 or more in the readiness test.',
    test: ({ readiness }) => readiness.find((r) => r.score >= 80)?.at ?? null },
  { id: 'on_a_roll', icon: 'bi-fire', name: 'On a Roll', desc: 'Keep a 3-day healthy-gaming streak.',
    test: ({ streak, now }) => (streak.best >= 3 ? now : null) },
  { id: 'iron_habit', icon: 'bi-trophy', name: 'Iron Habit', desc: 'Keep a 7-day healthy-gaming streak.',
    test: ({ streak, now }) => (streak.best >= 7 ? now : null) },
  { id: 'pro', icon: 'bi-award', name: 'Pro Player', desc: 'Reach level 5.',
    test: ({ level, now }) => (level.level >= 5 ? now : null) },
];

// Play and wellbeing badges together: the first 12 come from matches and tests, the rest from the Body tab.
export const BADGES = [...CORE_BADGES, ...BODY_BADGES];

export function computeProgress(sessions = [], readiness = [], now = Date.now(), earnedBefore = {}, body = null) {
  const sorted = [...sessions].sort((a, b) => a.startedAt - b.startedAt);
  const xp = sorted.reduce((a, s) => a + xpForSession(s), 0) + xpForTests(readiness) + xpForBody(body);
  const level = levelFor(xp);
  const streak = streakFor(activeDays(sorted, readiness, body), now);
  const ctx = { sessions: sorted, readiness: [...readiness].sort((a, b) => a.at - b.at), streak, level, now, body };
  const badges = BADGES.map(({ test, ...b }) => {
    const at = test(ctx);
    // Streak and level badges stay earned once won, even after the streak ends.
    const kept = earnedBefore[b.id];
    return { ...b, earned: at != null || kept != null, at: kept ?? at };
  });
  const steps = sorted.flatMap((s) => (s.breaks || []).flatMap((b) => b.steps || []));
  return {
    xp, level, streak, badges,
    earnedCount: badges.filter((b) => b.earned).length,
    totals: {
      matches: sorted.reduce((a, s) => a + (s.matches || []).length, 0),
      cooldowns: sorted.reduce((a, s) => a + (s.breaks || []).filter((b) => !b.skipped).length, 0),
      cameraSteps: steps.filter((s) => s.verified === 'camera').length,
      minutes: Math.round(sorted.reduce((a, s) => a + (s.summary?.minutes || 0), 0)),
      tests: readiness.length,
      bodyChecks: (body?.checks || []).length,
      bodyGames: (body?.plays || []).length,
    },
  };
}

// What changed between two snapshots: new badges and a level-up, for the celebration.
export function progressGains(before, after) {
  const had = new Set(before.badges.filter((b) => b.earned).map((b) => b.id));
  return {
    xp: after.xp - before.xp,
    levelUp: after.level.level > before.level.level ? after.level : null,
    badges: after.badges.filter((b) => b.earned && !had.has(b.id)),
  };
}

export const earnedMap = (p) => Object.fromEntries(p.badges.filter((b) => b.earned).map((b) => [b.id, b.at]));
