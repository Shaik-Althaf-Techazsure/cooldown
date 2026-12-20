// The fatigue engine: plain rules over each signal, compared with the player's own baseline.
// No language model makes these decisions, so each one can be explained.

export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function percentile(a, p) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
export const round = (x, k = 0) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10 ** k) / 10 ** k);
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0);
const ema = (prev, x, a) => (prev == null ? x : prev + a * (x - prev));

// Counts blinks from the eye-closure score. Thresholds adapt to the player's open-eye level.
// The blink score with the eyes open changes with the angle the camera sees the face from, so the thresholds sit
// above an open-eye level that starts at the calibrated value and then follows the live score: down quickly, up
// slowly, never mid-blink. The Guard's SignalEngine.java does the same.
const OPEN_MAX = 0.5; // eyes that read above this for long are closing, not open

export class BlinkCounter {
  constructor(openLevel = 0.1) {
    this.open = Math.max(0, Math.min(OPEN_MAX, openLevel));
    this.closed = false;
    this.closedAt = 0;
    this.count = 0;
    this.long = 0;
    this.lastT = null;
    this.setThresholds();
  }
  setThresholds() {
    this.hi = Math.min(0.75, Math.max(0.3, this.open + 0.25));
    this.lo = this.hi - 0.15;
  }
  push(score, t) {
    if (score == null) return null;
    const dt = this.lastT == null ? 0 : Math.max(0, Math.min(500, t - this.lastT));
    this.lastT = t;
    let ev = null;
    if (!this.closed && score >= this.hi) {
      this.closed = true;
      this.closedAt = t;
    } else if (this.closed && score < this.lo) {
      this.closed = false;
      if (t - this.closedAt <= 700) {
        this.count++;
        ev = 'blink';
      } else {
        this.long++;
        ev = 'long';
      }
    }
    this.follow(score, t, dt);
    return ev;
  }
  follow(score, t, dt) {
    if (dt <= 0) return;
    let tau;
    if (score < this.open) tau = 400;
    else if (!this.closed) tau = 6000;
    else if (t - this.closedAt > 700) tau = 1500; // closed for longer than a blink: the open level may have risen
    else return;
    this.open = Math.min(OPEN_MAX, this.open + (score - this.open) * (1 - Math.exp(-dt / tau)));
    this.setThresholds();
  }
}

// Forward head bend in degrees: the screen's lean plus the head's tilt relative to the screen,
// both measured from the player's calibrated upright pose.
export function neckAngle(s, tilt, profile) {
  const lean = tilt ?? s.tilt;
  if (lean == null && s.pitch == null) return null;
  const phone = lean != null ? lean - (profile.tilt0 || 0) : 0;
  const head = s.pitch != null ? s.pitch - (profile.pitch0 || 0) : 0;
  return Math.max(0, Math.min(90, phone + head));
}

export function effectiveThresholds(settings) {
  const th = { ...settings.thresholds };
  const fam = settings.family;
  if (fam?.enabled) {
    th.minDistanceCm = Math.max(th.minDistanceCm, fam.minDistanceCm);
    th.sessionMin = Math.min(th.sessionMin, fam.maxSessionMin);
  }
  return th;
}

export class FatigueEngine {
  constructor(profile, settings) {
    this.profile = profile;
    this.settings = settings;
    this.m = null;
    this.sessionRtBase = null;
    this.live = { blinkTimes: [], dist: null, neck: null, rt: [], luma: null, face: false };
  }

  get rtBase() {
    return this.profile.rtBaseline || this.sessionRtBase;
  }

  startMatch(now = performance.now()) {
    this.m = {
      t0: now, lastT: null, samples: 0, face: 0, faceMs: 0, closedMs: 0, blinks: 0, long: 0,
      dist: [], near: 0, neck: [], neckHigh: 0, luma: [], rts: [],
    };
    this.bc = new BlinkCounter(this.profile.blinkOpen ?? 0.1);
    this.live.blinkTimes = [];
    this.live.rt = [];
  }

  pushVision(s, tilt) {
    const m = this.m;
    if (!m) return;
    m.samples++;
    const dt = m.lastT == null ? 0 : Math.min(500, Math.max(0, s.t - m.lastT));
    m.lastT = s.t;
    if (s.luma != null) {
      m.luma.push(s.luma);
      this.live.luma = s.luma;
    }
    this.live.face = s.face;
    if (!s.face) return;
    m.face++;
    m.faceMs += dt;
    const ev = this.bc.push(s.blink, s.t);
    if (ev === 'blink') {
      m.blinks++;
      this.live.blinkTimes.push(s.t);
    } else if (ev === 'long') m.long++;
    if (this.bc.closed) m.closedMs += dt;
    const th = effectiveThresholds(this.settings);
    if (s.distanceCm) {
      m.dist.push(s.distanceCm);
      if (s.distanceCm < th.minDistanceCm) m.near++;
      this.live.dist = ema(this.live.dist, s.distanceCm, 0.2);
    }
    const neck = neckAngle(s, tilt, this.profile);
    if (neck != null) {
      m.neck.push(neck);
      if (neck > th.neckDeg) m.neckHigh++;
      this.live.neck = ema(this.live.neck, neck, 0.15);
    }
  }

  addReaction(ms) {
    if (!this.m) return;
    this.m.rts.push(ms);
    this.live.rt.push(ms);
    if (this.live.rt.length > 6) this.live.rt.shift();
  }

  liveReadings(now = performance.now()) {
    const m = this.m;
    if (!m) return null;
    const from = Math.max(m.t0, now - 60000);
    const span = (now - from) / 1000;
    const blinks = this.live.blinkTimes.filter((t) => t >= from).length;
    const rt = mean(this.live.rt);
    const base = this.rtBase;
    return {
      face: this.live.face,
      blinkPerMin: span >= 15 ? (blinks * 60) / span : null,
      closurePct: m.faceMs ? (100 * m.closedMs) / m.faceMs : null,
      distanceCm: this.live.dist,
      neckDeg: this.live.neck,
      rtMs: rt,
      rtDriftPct: rt && base ? (100 * (rt - base)) / base : null,
      luma: this.live.luma,
    };
  }

  endMatch(game = {}, now = performance.now()) {
    const m = this.m;
    this.m = null;
    if (!m) return null;
    const dur = (now - m.t0) / 1000;
    const faceSec = m.faceMs / 1000;
    const rtMean = mean(m.rts);
    if (this.sessionRtBase == null && rtMean) this.sessionRtBase = rtMean;
    const base = this.rtBase;
    const hits = game.hits ?? m.rts.length;
    const misses = game.misses ?? 0;
    const timeouts = game.timeouts ?? 0;
    return {
      startedAt: Date.now() - Math.round(dur * 1000),
      durationS: round(dur, 1),
      hits, misses, timeouts,
      accuracy: hits + misses + timeouts ? round((100 * hits) / (hits + misses + timeouts)) : null,
      rtMean: round(rtMean),
      rtMedian: round(median(m.rts)),
      rtBase: round(base),
      rtDriftPct: rtMean && base ? round((100 * (rtMean - base)) / base, 1) : null,
      blinks: m.blinks,
      blinkPerMin: faceSec >= 15 ? round((m.blinks * 60) / faceSec, 1) : null,
      closurePct: m.faceMs ? round((100 * m.closedMs) / m.faceMs, 1) : null,
      distanceCm: round(median(m.dist), 1),
      nearPct: pct(m.near, m.dist.length),
      neckDeg: round(median(m.neck), 1),
      neckHighPct: pct(m.neckHigh, m.neck.length),
      luma: round(median(m.luma)),
      faceSeenPct: pct(m.face, m.samples),
      detectFps: dur ? round(m.samples / dur, 1) : 0,
      gameFps: game.fpsAvg != null ? round(game.fpsAvg) : null,
      frameP95: game.frameP95 != null ? round(game.frameP95, 1) : null,
    };
  }
}

const WEIGHT = { blink: 25, closure: 25, near: 20, neck: 25, reaction: 25, family: 30, long: 30 };

export function evaluateMatch(st, { settings, profile, sessionMinutes = 0, matchesSinceBreak = 0 }) {
  const th = effectiveThresholds(settings);
  const flags = [];
  const blinkBase = profile.blinkBaseline || 15;
  const blinkFloor = round(Math.max(th.blinkMin, th.blinkRatio * blinkBase), 1);
  const goodVideo = st.detectFps >= 8 && st.faceSeenPct >= 50;
  if (goodVideo && st.blinkPerMin != null && st.blinkPerMin < blinkFloor)
    flags.push({ key: 'blink', area: 'eyes', level: 'warn', value: st.blinkPerMin, limit: blinkFloor });
  if (goodVideo && st.closurePct != null && st.closurePct > th.closurePct)
    flags.push({ key: 'closure', area: 'eyes', level: 'warn', value: st.closurePct, limit: th.closurePct });
  if (st.distanceCm != null && st.nearPct > th.nearPct)
    flags.push({ key: 'near', area: 'eyes', level: 'warn', value: st.distanceCm, limit: th.minDistanceCm, share: st.nearPct });
  if (st.neckDeg != null && st.neckHighPct > th.neckPct)
    flags.push({ key: 'neck', area: 'neck', level: 'warn', value: st.neckDeg, limit: th.neckDeg });
  if (st.rtDriftPct != null && st.rtDriftPct > th.rtDriftPct)
    flags.push({ key: 'reaction', area: 'focus', level: 'warn', value: st.rtDriftPct, limit: th.rtDriftPct });
  if (st.luma != null && st.luma < th.darkLuma) flags.push({ key: 'dark', area: 'room', level: 'info', value: st.luma });
  const fam = settings.family;
  if (fam?.enabled && fam.forceEvery && matchesSinceBreak >= fam.forceEvery)
    flags.push({ key: 'family', area: 'family', level: 'warn', value: matchesSinceBreak, limit: fam.forceEvery });
  if (sessionMinutes >= th.sessionMin) flags.push({ key: 'long', area: 'session', level: 'warn', value: round(sessionMinutes), limit: th.sessionMin });
  const warn = flags.filter((f) => f.level === 'warn');
  const score = Math.min(100, warn.reduce((a, f) => a + (WEIGHT[f.key] || 20), 0));
  return { flags, needs: warn.length > 0, score };
}

// When the next cooldown should come, in matches and in minutes.
export function nextBreakPlan(lastEval, settings) {
  let matches = lastEval?.needs ? 2 : 3;
  if (settings.family?.enabled && settings.family.forceEvery) matches = Math.min(matches, settings.family.forceEvery);
  const minutes = Math.max(5, Math.ceil((matches * settings.matchSeconds) / 60) + 2);
  return { matches, minutes };
}

export function summarizeSession(ss) {
  const ms = ss.matches;
  const w = (key) => {
    const v = ms.filter((m) => m[key] != null);
    return v.length ? mean(v.map((m) => m[key])) : null;
  };
  const rts = ms.map((m) => m.rtMean).filter((x) => x != null);
  const steps = ss.breaks.flatMap((b) => b.steps || []);
  return {
    matches: ms.length,
    minutes: round(ms.reduce((a, m) => a + (m.durationS || 0), 0) / 60, 1),
    blinkPerMin: round(w('blinkPerMin'), 1),
    closurePct: round(w('closurePct'), 1),
    distanceCm: round(median(ms.map((m) => m.distanceCm).filter((x) => x != null)), 1),
    nearPct: round(w('nearPct')),
    neckDeg: round(median(ms.map((m) => m.neckDeg).filter((x) => x != null)), 1),
    neckHighPct: round(w('neckHighPct')),
    rtFirst: rts.length ? round(rts[0]) : null,
    rtLast: rts.length ? round(rts[rts.length - 1]) : null,
    rtBest: rts.length ? round(Math.min(...rts)) : null,
    accuracy: round(w('accuracy')),
    luma: round(w('luma')),
    breaks: ss.breaks.filter((b) => !b.skipped).length,
    breaksSkipped: ss.breaks.filter((b) => b.skipped).length,
    stepsTotal: steps.length,
    stepsCamera: steps.filter((s) => s.verified === 'camera').length,
    flags: [...new Set(ms.flatMap((m) => m.flags || []))],
    gameFps: round(w('gameFps')),
    detectFps: round(w('detectFps'), 1),
  };
}

export function weeklySummary(sessions, readiness, now = Date.now()) {
  const from = now - 7 * 864e5;
  const ss = sessions.filter((s) => s.startedAt >= from && s.summary);
  const rs = readiness.filter((r) => r.at >= from);
  const pick = (k) => ss.map((s) => s.summary[k]).filter((x) => x != null);
  return {
    from,
    to: now,
    sessions: ss.length,
    minutes: round(ss.reduce((a, s) => a + (s.summary.minutes || 0), 0)),
    matches: ss.reduce((a, s) => a + s.summary.matches, 0),
    breaks: ss.reduce((a, s) => a + s.summary.breaks, 0),
    stepsCamera: ss.reduce((a, s) => a + s.summary.stepsCamera, 0),
    stepsTotal: ss.reduce((a, s) => a + s.summary.stepsTotal, 0),
    blinkPerMin: round(mean(pick('blinkPerMin')), 1),
    distanceCm: round(mean(pick('distanceCm')), 1),
    neckDeg: round(mean(pick('neckDeg')), 1),
    readiness: rs.length ? round(mean(rs.map((r) => r.score))) : null,
    lateSessions: ss.filter((s) => new Date(s.startedAt).getHours() >= 23 || new Date(s.startedAt).getHours() < 5).length,
  };
}
