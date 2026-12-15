// Player Battery: one number, 0 to 100%, for how fresh the player is right now.
// It drains while you play, faster when the camera sees strain, and recharges with cooldowns and rest.
// It is built from the same signals as the reports. It is a wellness indicator, not a medical measure.

export const ENERGY = {
  defaultStart: 80, // a new day, before any readiness test
  drainBase: 1.5, // % a minute of play with no warnings
  drainPerWarning: 4, // extra % a minute for each live warning (blinking, distance, neck, reactions, eyes closed)
  stepCamera: 6, // % for a cooldown step the camera confirmed
  stepSelf: 3, // % for a step the player reported
  fullBonus: 4, // % extra when every step of a cooldown is done
  restPerHour: 12, // % recovered for each hour away from play
};

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Today's starting charge. A readiness score of 100 starts the day full; 0 starts it at 40%.
export function startFromReadiness(score) {
  if (score == null) return ENERGY.defaultStart;
  return Math.round(clamp(40 + 0.6 * score, 40, 100));
}

// Brings a stored battery up to now: a fresh start on a new day, plus recovery for time away from play.
export function energyNow(state, { now = Date.now(), readinessToday = null } = {}) {
  const today = dayKey(now);
  if (!state || state.day !== today || state.level == null) {
    const level = startFromReadiness(readinessToday);
    return { day: today, level, at: now, start: level, fromTest: readinessToday != null };
  }
  const hours = Math.max(0, (now - (state.at || now)) / 3.6e6);
  return { ...state, level: clamp(state.level + hours * ENERGY.restPerHour, 0, 100), at: now };
}

export const drainRate = (warnings = 0) => ENERGY.drainBase + ENERGY.drainPerWarning * Math.max(0, warnings);

export function drain(level, ms, warnings = 0) {
  return clamp(level - (drainRate(warnings) * Math.max(0, ms)) / 60000, 0, 100);
}

export function chargeForStep(verified) {
  if (verified === 'camera') return ENERGY.stepCamera;
  if (verified === 'self') return ENERGY.stepSelf;
  return 0;
}

// Charge from one cooldown. Steps done before a skip still count; the bonus needs every step.
export function chargeForBreak(res) {
  const steps = res?.steps || [];
  let c = steps.reduce((a, s) => a + chargeForStep(s.verified), 0);
  if (steps.length && steps.every((s) => s.verified === 'camera' || s.verified === 'self')) c += ENERGY.fullBonus;
  return c;
}

// The most a full cooldown can add, for the "recharge up to" hint.
export const maxBreakCharge = (stepCount = 3) => stepCount * ENERGY.stepCamera + ENERGY.fullBonus;

export function energyTone(level) {
  if (level == null) return 'cool';
  return level >= 60 ? 'cool' : level >= 35 ? 'amber' : 'hot';
}
export const TONE_COLOR = { cool: '#3ccfe0', amber: '#ffc35a', hot: '#ff7a50' };

export function energyLabel(level) {
  if (level == null) return 'Not measured';
  if (level >= 80) return 'Fully charged';
  if (level >= 60) return 'Good to play';
  if (level >= 35) return 'Running low';
  return 'Low: take a break';
}
