// The exercises: how to do each one, the figure that shows it, and how the camera follows it.
// count: 'reps' are full movements, 'hold' is one long hold, 'stretch' is a hold that is done more than once.
// The camera watches all of them. form.js says what counts as a mistake; a rep with a mistake in it is not counted.
import { FRONT, SIDE, between } from './figure.js';
import { bend, lean, viewOf } from './posture.js';
import { FORM, Baseline, FormCheck, facing, measure, seen } from './form.js';

const front = (o) => ({ ...FRONT, ...o });
const side = (o) => ({ ...SIDE, ...o });

// What the camera measures for a rep. Each is a number that rises as the move goes deeper.
const METRIC = {
  // Wrists above the shoulders, in trunk lengths: -1 hanging down, 1 overhead.
  arms: (b) => ((b.sh.y - b.wrL.y) + (b.sh.y - b.wrR.y)) / 2 / b.torso,
  // How far the hips have dropped, as a share of the standing height from ankle to hip.
  squat: (b, base) => (base?.legs ? 1 - (b.an.y - b.hip.y) / base.legs : 0),
  // A knee that comes up towards the camera is read too low, but the foot is seen leaving the floor: the larger one counts.
  kneeL: (b) => Math.max(1 - (b.knL.y - b.hipL.y) / (b.torso * 0.85), (b.anR.y - b.anL.y) / (b.torso * 0.85)),
  kneeR: (b) => Math.max(1 - (b.knR.y - b.hipR.y) / (b.torso * 0.85), (b.anL.y - b.anR.y) / (b.torso * 0.85)),
  bendL: (b) => lean(b.sh, b.hip),
  bendR: (b) => -lean(b.sh, b.hip),
  hinge: (b) => Math.abs(lean(b.sh, b.hip)),
  elbow: (b) => {
    const s = b.elL.v >= b.elR.v ? 'L' : 'R';
    return 180 - bend(b[`sh${s}`], b[`el${s}`], b[`wr${s}`]);
  },
  // a: this frame's angles (form.js), o: how the person stood before starting.
  tuck: (b, base, a, o) => (o ? o.head - a.head : 0),
  squeeze: (b, base, a) => -a.arm,
  open: (b, base, a) => a.open,
  nodDown: (b, base, a) => a.head,
  // Up on the toes: the heel comes off the floor and the shoulders rise by about as much.
  rise: (b, base, a, o) => (o ? ((a.heel - o.heel) + (o.shY - a.shY) / o.torso) / 2 : 0),
};

export const MOVES = {
  chin_tuck: {
    name: 'Chin tucks', part: 'Neck', count: 'reps', metric: ['tuck'], lo: 3, hi: 7, view: 'side', secs: 6, hold: 3, holdMs: 1800, gentle: true, close: true,
    why: 'Trains the small muscles that keep your head over your shoulders.',
    more: 'Slide your head further back',
    steps: ['Sit or stand tall, side-on to the phone, and look straight ahead.', 'Slide your head straight back, as if making a double chin. Do not tip it up or down.', 'Hold for 3 seconds, then let go.'],
    say: ['Slide your head back', 'and let go'], demo: [side({ n: 24, nod: 8 }), side({ n: 3, nod: 8 })],
  },
  neck_stretch: {
    name: 'Neck side stretch', part: 'Neck', count: 'stretch', view: 'front', secs: 24, hold: 20, gentle: true, close: true, sides: true,
    why: 'Eases the muscles from your neck to your shoulder.',
    more: 'Lower your ear a little more', turn: 'Now the other side',
    steps: ['Sit tall, facing the phone, with your shoulders down.', 'Let one ear drop towards that shoulder until you feel a light stretch.', 'Hold for 20 seconds, then change sides. Do not pull with your hand.'],
    say: ['Lower your ear towards your shoulder', 'and slowly back up'], demo: [front({}), front({ n: 26, et: 0 }), front({}), front({ n: -26, et: 0 })],
  },
  shoulder_squeeze: {
    name: 'Shoulder blade squeeze', part: 'Upper back', count: 'reps', metric: ['squeeze'], lo: 8, hi: 22, view: 'side', secs: 6, hold: 3, holdMs: 1800, gentle: true, close: true,
    why: 'Pulls rounded shoulders back and wakes up your upper back.',
    more: 'Pull your elbows further back',
    steps: ['Stand side-on to the phone. Bend your elbows and keep them by your sides.', 'Pull your elbows back and squeeze your shoulder blades together, as if holding a pencil between them.', 'Hold for 3 seconds, then relax. Keep your shoulders away from your ears.'],
    say: ['Pull your elbows back and squeeze', 'and relax'], demo: [side({ aL: [10, 92], aR: [6, 90] }), side({ aL: [-34, 72], aR: [-38, 70], t: -2 })],
  },
  wall_angel: {
    name: 'Wall angels', part: 'Upper back', count: 'reps', metric: ['arms'], lo: 0.35, hi: 0.78, view: 'front', secs: 5, avoid: ['shoulder'],
    why: 'Opens the chest and strengthens the muscles between your shoulder blades.',
    steps: ['Stand with your back against a wall, facing the phone.', 'Bend your elbows so your hands are near your shoulders, then slide both arms up the wall until they are overhead.', 'Slide them back down slowly. Keep your lower back close to the wall.'],
    more: 'Reach a little higher', demo: [front({ aL: [38, 168], aR: [-38, -168] }), front({ aL: [160, 172], aR: [-160, -172] })], wall: 'back',
  },
  chest_stretch: {
    name: 'Doorway chest stretch', part: 'Chest', count: 'stretch', view: 'front', secs: 24, hold: 20, gentle: true,
    why: 'Loosens a tight chest, which pulls the shoulders forward.',
    more: 'Put your forearms on the door frame', turn: 'Step back and rest your arms, then go again',
    steps: ['Stand in a doorway, facing the phone. Put your forearms on the frame, elbows at shoulder height.', 'Step one foot through until you feel a light stretch across your chest.', 'Hold for 20 seconds and keep breathing.'],
    say: ['Step through and hold the stretch', 'and step back'], demo: [front({}), front({ aL: [92, 178], aR: [-92, -178], lL: [4, 2], tR: 0.9 })],
  },
  side_bend: {
    name: 'Standing side bends', part: 'Sides and back', count: 'reps', metric: ['bendL', 'bendR'], lo: 6, hi: 14, view: 'front', secs: 4, gentle: true,
    why: 'Moves your spine sideways, which sitting never does.',
    steps: ['Face the phone with your feet under your hips.', 'Slide one hand down the side of your leg and bend that way.', 'Come back up, then bend to the other side. Do not lean forward.'],
    more: 'Bend a little further', demo: [front({}), front({ t: 24, n: 30, aL: [8, 4], aR: [-34, -70] }), front({}), front({ t: -24, n: -30, aR: [-8, -4], aL: [34, 70] })],
  },
  hip_hinge: {
    name: 'Hip hinges', part: 'Back and hamstrings', count: 'reps', metric: ['hinge'], lo: 15, hi: 40, view: 'side', secs: 4, avoid: ['back'],
    why: 'Teaches your hips to do the bending, so your back does not.',
    steps: ['Stand side-on to the phone with your hands on your hips.', 'Push your hips back and tip your chest forward with a straight back. Keep your knees soft.', 'Stop when you feel the back of your legs, then stand tall again.'],
    more: 'Tip a little further forward', demo: [side({ aL: [-38, 46], aR: [-40, 44] }), side({ t: 62, n: 56, aL: [12, 96], aR: [10, 94], lL: [14, -10], lR: [12, -12] })],
  },
  squat: {
    name: 'Squats', part: 'Legs', count: 'reps', metric: ['squat'], lo: 0.1, hi: 0.24, secs: 4, avoid: ['knee'],
    why: 'Strengthens the legs and hips you sit on all day.',
    steps: ['Stand with your feet a little wider than your hips.', 'Sit back and down as if onto a chair, with your heels on the floor.', 'Push through your heels to stand up. A chair behind you helps at first.'],
    more: 'Go a little lower', demo: [side({ aL: [30, 40], aR: [28, 38] }), side({ t: 34, n: 18, aL: [84, 88], aR: [80, 86], lL: [78, -24], lR: [74, -24] })],
  },
  march: {
    name: 'Marching on the spot', part: 'Heart and lungs', count: 'reps', metric: ['kneeL', 'kneeR'], lo: 0.16, hi: 0.36, secs: 1.4, quick: true, gentle: true,
    why: 'Raises your heart rate without any jumping.',
    steps: ['Stand tall facing the phone.', 'Lift one knee to about hip height, then the other, and swing your arms.', 'Keep a steady beat. Each knee counts as one.'],
    more: 'Lift your knees higher', demo: [front({}), front({ tL: 0.14, lL: [6, 1], aL: [10, 4], aR: [-24, -150] }), front({}), front({ tR: 0.14, lR: [-6, -1], aR: [-10, -4], aL: [24, 150] })],
  },
  step_jack: {
    name: 'Step jacks', part: 'Heart and lungs', count: 'reps', metric: ['arms'], lo: -0.3, hi: 0.6, view: 'front', secs: 2, quick: true, avoid: ['shoulder'],
    why: 'A jumping jack without the jump, so it is kind to knees and neighbours.',
    steps: ['Face the phone with your arms by your sides.', 'Step one foot out to the side and swing both arms overhead.', 'Step back in and lower your arms. Change feet each time.'],
    more: 'Arms all the way up', demo: [front({}), front({ aL: [158, 168], aR: [-158, -168], lL: [20, 14], lR: [-3, -1] }), front({}), front({ aL: [158, 168], aR: [-158, -168], lR: [-20, -14], lL: [3, 1] })],
  },
  wall_push_up: {
    name: 'Wall push-ups', part: 'Chest and arms', count: 'reps', metric: ['elbow'], lo: 35, hi: 62, view: 'side', secs: 4, avoid: ['shoulder', 'wrist'],
    why: 'Builds your chest and arms at a level anyone can start from.',
    steps: ['Stand side-on to the phone, at arm’s length from a wall, with your hands on it at chest height.', 'Bend your elbows and bring your chest towards the wall. Keep your body in one line.', 'Push back until your arms are straight.'],
    more: 'Bend your elbows more', demo: [side({ t: 12, n: 10, aL: [84, 88], aR: [82, 88], lL: [-12, -12], lR: [-12, -12] }), side({ t: 24, n: 22, aL: [22, 132], aR: [20, 132], lL: [-24, -24], lR: [-24, -24] })], wall: 'front',
  },
  plank: {
    name: 'Plank', part: 'Core', count: 'hold', secs: 20, view: 'side', avoid: ['back', 'shoulder', 'wrist'], floor: true,
    why: 'Trains your middle to hold you up, sitting or standing.',
    steps: ['Put the phone low, so it sees you from the side.', 'Rest on your forearms and toes, or on your knees to make it easier.', 'Keep one straight line from your shoulders to your heels, and keep breathing. The timer runs only while you are straight.'],
    demo: [side({ t: 80, n: 78, aL: [0, 90], aR: [2, 90], lL: [-82, -84], lR: [-82, -84], foot: 70 }), side({ t: 79, n: 76, aL: [0, 90], aR: [2, 90], lL: [-81, -83], lR: [-81, -83], foot: 70 })],
  },
  glute_bridge: {
    name: 'Glute bridges', part: 'Hips', count: 'reps', metric: ['open'], lo: 143, hi: 163, secs: 6, hold: 2, holdMs: 1000, floor: true,
    why: 'Strengthens the hips, which hold your lower back steady.',
    more: 'Lift your hips higher, squeeze your bottom',
    steps: ['Lie on your back, side-on to the phone, with your knees bent and feet flat.', 'Squeeze your bottom and lift your hips until your body is straight from shoulders to knees.', 'Hold for 2 seconds, then lower slowly.'],
    say: ['Lift your hips', 'and lower slowly'], demo: [side({ t: -90, n: -88, aL: [86, 88], aR: [86, 88], lL: [138, -12], lR: [138, -12] }), side({ t: -116, n: -84, aL: [92, 92], aR: [92, 92], lL: [112, 2], lR: [112, 2] })],
  },
  calf_raise: {
    name: 'Calf raises', part: 'Legs', count: 'reps', metric: ['rise'], lo: 0.035, hi: 0.09, view: 'side', secs: 4, hold: 1, holdMs: 400, gentle: true,
    why: 'Keeps blood moving in your lower legs after long sitting.',
    more: 'Rise higher onto your toes',
    steps: ['Stand tall, side-on to the phone. Hold a wall or chair if you need balance.', 'Rise slowly onto your toes.', 'Lower your heels just as slowly.'],
    say: ['Up onto your toes', 'and down'], demo: [side({}), side({ foot: 42 })],
  },
  cat_cow: {
    name: 'Cat and cow', part: 'Back', count: 'reps', metric: ['nodDown'], lo: 80, hi: 102, secs: 8, hold: 2, gentle: true, floor: true, avoid: ['wrist', 'knee'],
    why: 'Moves every part of your back gently, good after a long sit.',
    more: 'Let your head drop further and round your back',
    steps: ['Go on your hands and knees, side-on to the phone, hands under your shoulders.', 'Breathe out and round your back up, letting your head drop.', 'Breathe in, let your belly drop and look forward.'],
    say: ['Breathe out and round your back', 'breathe in and let it drop'], demo: [side({ t: 86, n: 50, aL: [0, 0], aR: [3, 3], lL: [0, -88], lR: [-3, -88], curve: 0.05, kneel: ['L', 'R'] }), side({ t: 86, n: 118, aL: [0, 0], aR: [3, 3], lL: [0, -88], lR: [-3, -88], curve: -0.06, kneel: ['L', 'R'] })],
  },
  hip_flexor: {
    name: 'Kneeling hip stretch', part: 'Hips', count: 'stretch', secs: 24, hold: 20, floor: true, sides: true, avoid: ['knee'],
    why: 'Loosens the front of the hips, which sitting makes short and tight.',
    more: 'Move your hips further forward', turn: 'Now change legs',
    steps: ['Kneel on one knee, side-on to the phone, with the other foot in front, like a proposal.', 'Tuck your bottom under and move your hips forward until you feel a stretch at the front of the hip.', 'Hold for 20 seconds, then change sides.'],
    say: ['Move your hips forward and hold', 'and ease back'], demo: [side({ aL: [-30, 50], aR: [-32, 48], lL: [86, 0], lR: [-4, -90], kneel: ['R'] }), side({ t: -3, aL: [-30, 50], aR: [-32, 48], lL: [72, -14], lR: [-24, -90], kneel: ['R'] })],
  },
};
export const MOVE_IDS = Object.keys(MOVES);

/** The figure at time t (seconds) into the move, going round its frames and easing in and out of each. */
export function demoPose(id, t, speed = 1) {
  const m = MOVES[id];
  const n = m.demo.length;
  // Long holds are shown as a short loop; the timer shows the real length.
  const loop = (Math.min(m.secs, 6) * (n > 2 && !m.quick ? 2 : n > 2 ? 2 : 1)) / speed;
  const u = ((Math.max(0, t) % loop) / loop) * n; // a first frame can be stamped just before the clock started
  const i = Math.floor(u);
  const k = Math.min(1, (u - i) * (m.hold ? 2.4 : 1.35)); // arrive early and rest there a moment
  return between(m.demo[i], m.demo[(i + 1) % n], k * k * (3 - 2 * k));
}

/** What the stand-in body does in demo mode: the same figure, but stretches are held for their real time. */
export function simPose(id, t) {
  const m = MOVES[id];
  if (m.count !== 'stretch') return demoPose(id, t, 1.15);
  const one = m.hold + 5;
  const pairs = m.demo.length / 2;
  const i = (Math.floor(t / one) % pairs) * 2;
  const s = t % one;
  const k = Math.max(0, Math.min(1, s < one / 2 ? (s - 0.5) / 1.2 : one - 1.5 - s));
  return between(m.demo[i], m.demo[i + 1], k * k * (3 - 2 * k));
}

/** Counts full reps of one metric: up past hi, then back under lo. A try that turns back early is reported once. */
export class RepCounter {
  constructor({ lo, hi, quick, holdMs = 0 }) {
    Object.assign(this, { lo, hi, holdMs, take: quick ? 0.8 : 0.55, v: null, up: false, peak: -Infinity, count: 0, held: 0, lastMs: null, last: null });
  }

  /**
   * Returns 'held' (stayed at the end for long enough), 'rep', 'short' (turned back before the full depth), 'early' (did
   * not hold it) or null. depth says how far into the rep they are, 0 to 1.
   */
  feed(x, t) {
    this.v = this.v == null ? x : this.v + this.take * (x - this.v);
    const v = this.v;
    const dt = this.last == null ? 0 : Math.min(250, t - this.last);
    this.last = t;
    this.depth = Math.max(0, Math.min(1, (v - this.lo) / (this.hi - this.lo)));
    if (v > this.lo) {
      if (this.startAt == null) this.startAt = t;
      this.peak = Math.max(this.peak, v);
      if (v >= this.hi) this.up = true;
      if (!this.up || this.depth < 0.7) return null;
      const before = this.held;
      this.held += dt;
      return this.holdMs && before < this.holdMs && this.held >= this.holdMs ? 'held' : null;
    }
    const was = this.startAt;
    const { up, peak, held } = this;
    this.startAt = null;
    this.up = false;
    this.peak = -Infinity;
    this.held = 0;
    if (was == null) return null;
    if (up && held < this.holdMs) return 'early';
    if (up && t - was >= 300) {
      this.count++;
      this.lastMs = t - was;
      return 'rep';
    }
    return peak > this.lo + (this.hi - this.lo) * 0.45 && t - was >= 300 ? 'short' : null;
  }
}

const SEE = { ear: 'your head', sh: 'your body', hip: 'your body', el: 'your arms', wr: 'your arms', arm: 'your arms', kn: 'your legs', an: 'your feet', heel: 'your feet' };

/**
 * Watches one exercise through the camera. feed(body, t) returns
 * { event, reps, missed, held, left, depth, cue, fault, lost, calm }.
 * event: 'rep' (counted), 'bad' (done, but with a mistake, so not counted), 'short', 'early', 'held' or null.
 */
export class MoveWatcher {
  constructor(id, { hold } = {}) {
    this.id = id;
    this.m = MOVES[id];
    this.f = FORM[id];
    this.hold = (hold || this.m.hold || 0) * 1000;
    this.counters = (this.m.metric || []).map(() => new RepCounter(this.m));
    this.base = { legs: null };
    this.start = new Baseline();
    this.form = new FormCheck(id);
    this.reps = 0;
    this.missed = [];
    this.held = 0;
    this.shorts = 0;
    this.last = null;
    this.dir = null;
    this.stretch = { ms: 0, side: 0, rest: false, outAt: null, idle: 0 };
  }

  /** null when the camera sees what it needs, otherwise what to tell the player. */
  ready(b, a = b && measure(b, facing(b, this.f.by))) {
    if (!b) return 'Step into the picture';
    for (const n of this.f.see) {
      if (n === 'arm' ? !seen(b, 'wr') && !seen(b, 'el') : !seen(b, n)) return n === 'arm' ? 'Keep your arms in the picture' : `${this.m.close && n !== 'ear' ? 'Move the phone' : 'Step'} back so I can see ${SEE[n]}`;
    }
    // From the front both feet count, and the model only guesses at a foot that is cut off at the bottom.
    if (this.f.feet && viewOf(b) !== 'side' && (Math.min(b.anL.v, b.anR.v) < 0.35 || Math.max(b.anL.y, b.anR.y) > 0.485)) return 'Step back, or tilt the phone down, so I can see both feet';
    // Small movements of the head can't be judged from across the room.
    if (this.m.close && b.torso < 0.2) return 'Come closer, about 1 metre away';
    // A head that is cut off at the top of the picture is still found, but its angle comes out wrong.
    if (this.m.close && b.ear.y - 0.28 * b.torso < -0.5) return 'Move the phone back so I can see your whole head';
    const v = viewOf(b);
    if (this.m.view === 'front' && v === 'side') return 'Turn to face the phone';
    if (this.m.view === 'side' && v === 'front' && this.m.count !== 'hold') return 'Turn side-on to the phone';
    return this.f.place?.(a) || null;
  }

  feed(b, t) {
    let a = null;
    if (b) {
      // Which way they face, from many frames: one frame can get it wrong.
      const d = facing(b, this.f.by);
      this.dir = this.dir == null ? d : this.dir + 0.12 * (d - this.dir);
      a = measure(b, Math.sign(this.dir) || 1);
    }
    const out = { event: null, reps: this.reps, missed: this.missed.length, held: this.held, left: null, depth: 0, cue: null, fault: null, lost: false, calm: false };
    const need = this.ready(b, a);
    if (need) {
      // Away for a while: they may come back to another spot, so the old starting point no longer holds.
      if (t - (this.lostAt ??= t) > 2000) this.again();
      // Changing sides in a kneeling stretch takes them out of position, which is what it waits for.
      if (this.stretch.rest && b) this.leave(t);
      this.last = t;
      return { ...out, cue: this.stretch.rest ? this.m.turn : need, lost: true };
    }
    this.lostAt = null;
    // In a movement the start is read between reps, so someone who begins at once is not measured half way down.
    if (this.f.rest ? this.f.rest(a) : this.m.count !== 'reps' || this.f.still || (this.last != null && this.counters.every((c) => c.startAt == null))) this.start.add(a, t);
    const o = this.start.at;
    if (this.f.still && !o) {
      this.last = t;
      return { ...out, cue: 'Good. Stand still for a second', calm: true };
    }
    const r = this.m.count === 'hold' ? this.feedHold(b, a, t, out) : this.m.count === 'stretch' ? this.feedStretch(b, a, t, out) : this.feedReps(b, a, o, t, out);
    this.last = t;
    return { ...r, reps: this.reps, missed: this.missed.length, held: this.held };
  }

  /** Takes a new starting point, and drops a rep that was under way. */
  again() {
    this.start = new Baseline();
    this.dir = null;
    this.form.newRep();
    for (const c of this.counters) Object.assign(c, { v: null, up: false, startAt: null, peak: -Infinity, held: 0 });
  }

  step(t) {
    return this.last == null ? 0 : Math.min(250, t - this.last);
  }

  feedHold(b, a, t, out) {
    const low = b.an.v >= 0.5 ? b.an : b.kn;
    const line = bend(b.sh, b.hip, low);
    const flat = Math.abs(Math.abs(lean(b.sh, low)) - 90) < 40;
    const straight = line > 158;
    out.fault = this.form.feed(b, a, this.start.at, { t });
    if (out.fault) out.cue = out.fault.say;
    if (flat && straight) this.held += this.step(t);
    else if (!flat) out.cue = 'Get into the plank';
    else {
      // Is the hip above or below the line from the shoulders to the feet?
      const k = (b.hip.x - b.sh.x) / (low.x - b.sh.x || 1e-6);
      out.cue = b.hip.y > b.sh.y + k * (low.y - b.sh.y) ? 'Lift your hips a little' : 'Lower your hips a little';
      out.fault = { id: 'line', say: out.cue, at: ['hip'] };
    }
    out.depth = flat && straight ? 1 : 0;
    return out;
  }

  /** Out of the stretch for a moment: the next one may begin. */
  leave(t) {
    const s = this.stretch;
    s.outAt ??= t;
    if (t - s.outAt > 900) {
      s.rest = false;
      s.outAt = null;
    }
  }

  feedStretch(b, a, t, out) {
    const s = this.stretch;
    const fault = this.form.feed(b, a, this.start.at, { t });
    const inside = this.f.in(a) && !(fault && !fault.soft);
    const side = this.f.side?.(a) || 0;
    if (s.rest) {
      // Done with one side: wait until they come out of it, or go straight to the other side.
      if (this.f.side ? !this.f.in(a) || side !== s.side : !inside) this.leave(t);
      else s.outAt = null;
      return { ...out, cue: this.m.turn, left: null };
    }
    out.fault = fault;
    out.left = Math.ceil((this.hold - s.ms) / 1000);
    out.starting = !s.ms; // not there yet: this is how to get in, not a mistake
    if (fault) out.cue = fault.say;
    if (this.f.side && this.f.in(a) && s.side && side === s.side && this.reps) return { ...out, cue: this.m.turn };
    if (!inside) {
      if (!fault) {
        s.idle += this.step(t);
        if (s.idle > 3500) out.cue = this.m.more;
      }
      return out;
    }
    s.idle = 0;
    s.ms += this.step(t);
    out.depth = 1;
    if (s.ms >= this.hold) {
      this.reps++;
      Object.assign(s, { ms: 0, side, rest: true });
      out.event = 'rep';
    }
    return out;
  }

  feedReps(b, a, o, t, out) {
    // Standing height from ankle to hip: the tallest seen lately, so the squat depth has something to compare with.
    const legs = b.an.y - b.hip.y;
    if (legs > 0) this.base.legs = Math.max(legs, (this.base.legs || 0) * 0.9995);
    // From the side the model can mix up left and right, so there the higher knee counts, whichever it is.
    const mixed = this.m.metric.length > 1 && this.id === 'march' && viewOf(b) === 'side';
    const events = [];
    let value = 0;
    this.m.metric.forEach((name, i) => {
      if (mixed && i) return;
      const c = this.counters[i];
      const x = mixed ? Math.max(METRIC.kneeL(b), METRIC.kneeR(b)) : METRIC[name](b, this.base, a, o);
      if (!i) value = x;
      events.push([c.feed(x, t), c]);
      out.depth = Math.max(out.depth, c.depth);
    });
    const moving = this.counters.some((c) => c.startAt != null);
    // Measured against a start they have since moved away from, a rep would never end. Take a new start.
    if (this.f.still && this.counters[0].startAt != null && t - this.counters[0].startAt > 12000) {
      this.again();
      return { ...out, depth: 0, cue: 'Go back to the start and stand still for a second' };
    }
    out.fault = this.form.feed(b, a, o, { t, depth: out.depth, moving });
    if (out.fault) out.cue = out.fault.say;
    for (const [e, c] of events) {
      if (!e || (out.event && e !== 'rep')) continue;
      if (e === 'rep') {
        const wrong = this.form.verdict();
        if (wrong) {
          this.missed.push(wrong.id);
          Object.assign(out, { event: 'bad', cue: wrong.say, fault: wrong });
          continue;
        }
        this.reps++;
        this.shorts = 0;
        out.event = 'rep';
        if (!this.m.quick && c.lastMs < 900) out.cue = 'Slower, with control';
      } else if (e === 'held') out.event = 'held';
      else {
        this.form.newRep();
        out.event = e;
        if (e === 'early') {
          this.missed.push('early');
          out.cue = `Hold it for ${this.m.hold} second${this.m.hold === 1 ? '' : 's'} before you let go`;
        } else if (++this.shorts >= 2) {
          this.shorts = 0;
          out.cue = this.m.more;
        }
      }
    }
    // Back at the start: follow small shifts of the feet, and a start that was not relaxed yet.
    if (!moving && !out.depth) this.start.follow(a, value < -this.m.lo ? 0.15 : 0.02);
    return out;
  }
}

/** What a mistake is called in a summary, such as "knees_in" for squats. */
export const fixText = (id, fault) => (fault === 'early' ? `Hold it for ${MOVES[id]?.hold} seconds` : [...(FORM[id]?.faults || []), ...(FORM[id]?.miss || [])].find((f) => f.id === fault)?.say || '');
