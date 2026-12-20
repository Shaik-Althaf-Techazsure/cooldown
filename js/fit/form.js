// What "done right" means for each exercise: the mistakes the camera looks for, the joints to show in red, and what to
// say. Plain angles from the body model's points, with no camera or screen code, so each rule can be tested.
// The limits are this app's own. They are set wide enough that a normal body is not corrected for being itself.
import { bend, lean, viewOf } from './posture.js';

const DEG = 180 / Math.PI;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.max(a.v, b.v) });
const nearer = (b, n) => (b[`${n}L`].v >= b[`${n}R`].v ? b[`${n}L`] : b[`${n}R`]);
/** One point for a pair of joints: the middle when both are seen, otherwise the one that is. */
const at = (b, n) => (Math.min(b[`${n}L`].v, b[`${n}R`].v) >= 0.5 ? mid(b[`${n}L`], b[`${n}R`]) : nearer(b, n));
/** Is either side of this joint in the picture? */
export const seen = (b, n, min = 0.5) => (n === 'nose' ? b.nose.v : Math.max(b[`${n}L`].v, b[`${n}R`].v)) >= min;

/** Which way the person faces in a side view: 1 is towards the right of the picture. */
export function facing(b, by) {
  if (by === 'head') return Math.sign(at(b, 'ear').x - at(b, 'hip').x) || 1; // lying or on all fours: the head end
  if (by === 'knee') return Math.sign(knees(b).front.x - at(b, 'hip').x) || 1;
  const toe = nearer(b, 'toe');
  const heel = nearer(b, 'heel');
  const foot = toe.x - heel.x;
  if (Math.min(toe.v, heel.v) >= 0.5 && Math.abs(foot) > 0.08 * b.torso) return Math.sign(foot);
  return Math.sign(b.nose.x - at(b, 'ear').x) || 1;
}
/** Half kneeling: the knee on the floor is the lower one. */
function knees(b) {
  return b.knL.y >= b.knR.y ? { rear: b.knL, front: b.knR, frontAnkle: b.anR } : { rear: b.knR, front: b.knL, frontAnkle: b.anL };
}

/** Every number the rules use, for one frame. Angles in degrees; lengths as a share of the trunk. */
export function measure(b, dir = 1) {
  const T = b.torso || 1e-6;
  const [ear, sh, hip, kn, an, el, wr, toe, heel] = ['ear', 'sh', 'hip', 'kn', 'an', 'el', 'wr', 'toe', 'heel'].map((n) => at(b, n));
  const trunk = lean(sh, hip) * dir;
  const k = knees(b);
  const ears = { x: b.earL.x - b.earR.x, y: b.earL.y - b.earR.y };
  const half = Math.hypot(ears.x, ears.y) / 2 || 1e-6;
  const earMid = { x: (b.earL.x + b.earR.x) / 2, y: (b.earL.y + b.earR.y) / 2 };
  const arms = (s) => (b[`sh${s}`].y - b[`wr${s}`].y) / T;
  return {
    view: viewOf(b), dir, torso: b.torso, trunk,
    head: lean(ear, sh) * dir, // forward is positive
    nod: Math.atan2(b.nose.y - ear.y, Math.abs(b.nose.x - ear.x)) * DEG, // chin down is positive
    neck: (sh.y - ear.y) / T, // gets shorter when the shoulders come up
    knee: 180 - bend(hip, kn, an), // 0 is a straight leg
    fold: lean(hip, an) * dir - trunk, // 0 is one line from shoulders to feet; hips dropped forward is positive
    open: bend(sh, hip, kn), // 180 is a straight hip
    arm: Math.atan2((el.x - sh.x) * dir, el.y - sh.y) * DEG, // upper arm: in front of the body is positive
    elbow: 180 - bend(sh, el, wr),
    heel: (toe.y - heel.y) / T, // rises when the heel leaves the floor
    shY: sh.y,
    sway: lean(sh, hip), // in the front view, to the side
    tilt: Math.atan2(b.earR.y - b.earL.y, b.earL.x - b.earR.x) * DEG,
    shTilt: Math.atan2(b.shR.y - b.shL.y, b.shL.x - b.shR.x) * DEG,
    turn: ((b.nose.x - earMid.x) * ears.x + (b.nose.y - earMid.y) * ears.y) / (2 * half * half), // 1: the nose is over an ear
    armL: arms('L'), armR: arms('R'),
    elL: (b.shL.y - b.elL.y) / T, elR: (b.shR.y - b.elR.y) / T, // elbows above the shoulders are positive
    foreL: (b.elL.y - b.wrL.y) / T, foreR: (b.elR.y - b.wrR.y) / T,
    footGap: Math.abs(b.anL.x - b.anR.x) / T, kneeGap: Math.abs(b.knL.x - b.knR.x) / T,
    footLift: (b.anR.y - b.anL.y) / T, // one foot higher than the other, in the front view
    hipOff: (hip.x - an.x) / T,
    handOff: ((wr.x - sh.x) * dir) / T, kneeOff: ((hip.x - kn.x) * dir) / T,
    rear: lean(hip, k.rear) * dir, // half kneeling: hips in front of the knee on the floor are positive
    frontKnee: 180 - bend(hip, k.front, k.frontAnkle),
    rearDrop: (k.rear.y - hip.y) / T, frontDrop: (k.front.y - hip.y) / T,
    kneeDrop: (kn.y - hip.y) / T, handDrop: (wr.y - sh.y) / T,
  };
}

// when: 'deep' is near the end of the movement, 'move' is any time during it, 'any' is always.
// soft: say it, but still count the rep. ms: how long it must last before it is called a mistake.
// miss: something that must happen at least once in every rep.
const LYING = 'Lie on your back with your knees bent, side-on to the phone';
const FOURS = 'Go on your hands and knees, side-on to the phone';
const KNEEL = 'Kneel on one knee, side-on to the phone';
const ONE_LINE = [
  { id: 'sag', say: 'Tighten your stomach, do not let your hips drop', at: ['hip'], when: 'any', bad: (a) => a.fold > 22 },
  { id: 'pike', say: 'Bring your hips in, keep one straight line', at: ['hip'], when: 'any', bad: (a) => a.fold < -24 },
];

export const FORM = {
  chin_tuck: {
    see: ['ear', 'sh'], view: 'side', still: true,
    faults: [
      { id: 'nod', say: 'Keep your chin level, do not tip your head', at: ['nose', 'ear'], when: 'move', bad: (a, o) => a.nod - o.nod > 14 || a.nod - o.nod < -22 }, // a good tuck itself reads as a little up
      { id: 'body', say: 'Move only your head, keep your body still', at: ['sh', 'hip'], when: 'move', bad: (a, o) => Math.abs(a.trunk - o.trunk) > 8 },
    ],
  },
  neck_stretch: {
    see: ['ear', 'sh'], view: 'front', side: (a) => Math.sign(a.tilt), in: (a) => Math.abs(a.tilt) >= 12, rest: (a) => Math.abs(a.tilt) < 7,
    faults: [
      { id: 'shoulder', say: 'Keep both shoulders down', at: ['sh'], when: 'any', bad: (a, o = null) => {
        // Against the trunk, as a lean tips the shoulders too, and against how level they were before. The model also
        // reads the shoulders as tipping a fifth of what the head does.
        return Math.abs(a.shTilt + a.sway - 0.2 * a.tilt - (o ? o.shTilt + o.sway : 0)) > 8;
      } },
      { id: 'lean', say: 'Sit up straight, only your head moves', at: ['sh', 'hip'], when: 'any', bad: (a) => Math.abs(a.sway) > 10 },
      { id: 'turn', say: 'Look straight ahead, do not turn your head', at: ['nose'], when: 'any', bad: (a) => Math.abs(a.turn) > 0.8 },
      { id: 'far', say: 'Not so far, a light stretch is enough', at: ['ear'], when: 'any', soft: true, bad: (a) => Math.abs(a.tilt) > 52 },
    ],
  },
  shoulder_squeeze: {
    see: ['ear', 'sh', 'hip', 'el'], view: 'side', still: true,
    faults: [
      { id: 'shrug', say: 'Drop your shoulders, away from your ears', at: ['sh', 'ear'], when: 'move', bad: (a, o) => a.neck < 0.8 * o.neck },
      { id: 'elbows', say: 'Keep your elbows bent', at: ['el', 'wr'], when: 'deep', bad: (a) => a.elbow < 42 },
      { id: 'lean', say: 'Stand still, only your arms move', at: ['sh', 'hip'], when: 'move', bad: (a, o) => Math.abs(a.trunk - o.trunk) > 10 },
    ],
  },
  wall_angel: {
    see: ['sh', 'hip', 'arm'], view: 'front',
    faults: [
      { id: 'even', say: 'Lift both arms together', at: ['wr', 'el'], when: 'move', ms: 400, bad: (a) => Math.abs(a.armL - a.armR) > 0.4 },
      { id: 'lean', say: 'Stand straight, do not lean to one side', at: ['sh', 'hip'], when: 'move', bad: (a) => Math.abs(a.sway) > 9 },
    ],
  },
  chest_stretch: {
    see: ['sh', 'el', 'arm'], view: 'front', in: () => true,
    faults: [
      { id: 'low', say: 'Raise both elbows to shoulder height', at: ['el'], when: 'any', bad: (a) => Math.min(a.elL, a.elR) < -0.28 },
      { id: 'high', say: 'Lower your elbows to shoulder height', at: ['el'], when: 'any', bad: (a) => Math.max(a.elL, a.elR) > 0.35 },
      { id: 'hands', say: 'Point both forearms up, along the door frame', at: ['wr'], when: 'any', ms: 350, bad: (a) => Math.min(a.foreL, a.foreR) < 0.2 },
      { id: 'lean', say: 'Stand straight, do not lean to one side', at: ['sh', 'hip'], when: 'any', bad: (a) => Math.abs(a.sway) > 10 },
    ],
  },
  side_bend: {
    see: ['sh', 'hip'], view: 'front',
    faults: [
      { id: 'forward', say: 'Bend to the side, not forward', at: ['sh'], when: 'deep', bad: (a, o) => a.torso < 0.82 * o.torso },
      { id: 'hips', say: 'Keep your hips still, bend at the waist', at: ['hip'], when: 'deep', needs: ['an'], bad: (a, o) => Math.abs(a.hipOff - o.hipOff) > 0.32 },
    ],
  },
  hip_hinge: {
    see: ['sh', 'hip', 'kn', 'an'], view: 'side',
    faults: [
      { id: 'knees', say: 'Bend from your hips, not your knees', at: ['kn'], when: 'deep', bad: (a) => a.knee > 52 },
      { id: 'neck', say: 'Keep your head in line with your back', at: ['ear', 'sh'], when: 'deep', soft: true, needs: ['ear'], bad: (a) => a.head - a.trunk > 48 || a.head - a.trunk < -45 },
      { id: 'low', say: 'That is low enough, stop when your legs feel the stretch', at: ['sh'], when: 'any', soft: true, bad: (a) => a.trunk > 100 },
    ],
  },
  squat: {
    see: ['sh', 'hip', 'kn', 'an'], feet: true,
    faults: [
      // A leg kicked out, or a dip to one side, also brings the hips nearer to the feet. Neither is a squat.
      { id: 'foot', say: 'Keep both feet on the floor', at: ['an'], when: 'move', ms: 90, bad: (a) => a.view !== 'side' && Math.abs(a.footLift) > 0.35 },
      { id: 'side', say: 'Keep your chest up, do not lean to the side', at: ['sh', 'hip'], when: 'move', ms: 120, bad: (a, o) => a.view !== 'side' && Math.abs(a.sway - o.sway) > 14 },
      { id: 'knees_in', say: 'Push your knees out, over your toes', at: ['kn'], when: 'deep', bad: (a) => a.view === 'front' && a.footGap > 0.25 && a.kneeGap < 0.7 * a.footGap },
      { id: 'chest', say: 'Lift your chest, you are leaning too far forward', at: ['sh', 'hip'], when: 'deep', bad: (a) => a.view === 'side' && a.trunk > 58 },
      { id: 'heels', say: 'Keep your heels on the floor', at: ['heel', 'an'], when: 'deep', needs: ['heel', 'toe'], bad: (a, o) => a.view === 'side' && a.heel - o.heel > 0.13 },
      { id: 'shift', say: 'Keep your weight even on both feet', at: ['hip'], when: 'deep', bad: (a, o) => a.view === 'front' && Math.abs(a.hipOff - o.hipOff) > 0.25 },
    ],
  },
  march: {
    see: ['sh', 'hip', 'kn', 'an'],
    faults: [
      { id: 'lean', say: 'Stand tall, do not lean', at: ['sh', 'hip'], when: 'any', ms: 350, bad: (a) => (a.view === 'side' ? a.trunk < -15 || a.trunk > 25 : Math.abs(a.sway) > 13) },
    ],
  },
  step_jack: {
    see: ['sh', 'hip', 'an', 'arm'], view: 'front',
    faults: [
      { id: 'even', say: 'Swing both arms up together', at: ['wr', 'el'], when: 'move', bad: (a) => Math.abs(a.armL - a.armR) > 0.6 },
    ],
    miss: [{ id: 'step', say: 'Step your foot out to the side as well', at: ['an'], of: (a, o) => a.footGap - o.footGap, need: 0.17 }],
  },
  wall_push_up: { see: ['sh', 'hip', 'an', 'arm'], view: 'side', faults: ONE_LINE.map((f) => ({ ...f, when: 'move' })) },
  plank: {
    see: ['sh', 'hip', 'kn'], by: 'head',
    faults: [{ id: 'neck', say: 'Look at the floor, keep your neck long', at: ['ear'], when: 'any', soft: true, ms: 700, needs: ['ear'], bad: (a) => a.head - a.trunk > 45 || a.head - a.trunk < -55 }],
  },
  glute_bridge: {
    see: ['sh', 'hip', 'kn', 'an'], by: 'head',
    place: (a) => (Math.abs(a.trunk) > 55 && Math.abs(a.trunk) < 135 && a.kneeDrop < -0.1 ? null : LYING),
    faults: [{ id: 'feet', say: 'Walk your feet closer to your hips', at: ['an', 'kn'], when: 'deep', bad: (a) => a.knee < 55 }],
  },
  calf_raise: {
    see: ['sh', 'hip', 'kn', 'an', 'heel'], view: 'side', still: true,
    faults: [
      { id: 'knees', say: 'Keep your knees straight', at: ['kn'], when: 'move', bad: (a, o) => a.knee - o.knee > 18 },
      { id: 'lean', say: 'Stand tall, do not lean', at: ['sh', 'hip'], when: 'move', bad: (a, o) => Math.abs(a.trunk - o.trunk) > 11 },
    ],
  },
  cat_cow: {
    see: ['ear', 'sh', 'hip', 'kn', 'wr'], by: 'head',
    place: (a) => (Math.abs(a.trunk) > 55 && Math.abs(a.trunk) < 125 && a.kneeDrop > 0.3 && a.handDrop > 0.4 ? null : FOURS),
    faults: [
      { id: 'hands', say: 'Put your hands under your shoulders', at: ['wr'], when: 'any', ms: 900, bad: (a) => Math.abs(a.handOff) > 0.45 },
      { id: 'hips', say: 'Keep your hips over your knees', at: ['hip', 'kn'], when: 'any', ms: 900, bad: (a) => Math.abs(a.kneeOff) > 0.45 },
    ],
  },
  hip_flexor: {
    see: ['sh', 'hip', 'kn'], by: 'knee', in: (a) => a.rear >= 15,
    place: (a) => (a.rearDrop > 0.45 && a.frontDrop < 0.5 && a.rearDrop - a.frontDrop > 0.3 ? null : KNEEL),
    faults: [
      { id: 'chest', say: 'Lift your chest, keep your body upright', at: ['sh', 'hip'], when: 'any', bad: (a) => Math.abs(a.trunk) > 22 },
      { id: 'foot', say: 'Put your front foot a little further forward', at: ['an', 'kn'], when: 'any', needs: ['an'], soft: true, bad: (a) => a.frontKnee > 118 },
    ],
  },
};

const BASE = ['head', 'nod', 'trunk', 'neck', 'heel', 'knee', 'hipOff', 'torso', 'footGap', 'shY', 'shTilt', 'sway'];

/** Remembers how the person stands before they start, so a mistake is measured against their own body. */
export class Baseline {
  constructor() {
    this.seen = [];
    this.at = null;
  }

  get ready() {
    return !!this.at;
  }

  /**
   * Takes a frame. The starting point is the middle of twelve frames in which the body stayed still, so that walking
   * into place is not taken for standing. Someone who keeps swaying gets one after about six seconds all the same.
   */
  add(a, t = 0) {
    if (this.at) return;
    this.from ??= t;
    this.seen.push(a);
    if (this.seen.length > 12) this.seen.shift();
    if (this.seen.length < 12) return;
    const wander = (k) => Math.max(...this.seen.map((x) => x[k])) - Math.min(...this.seen.map((x) => x[k]));
    if ((wander('trunk') > 6 || wander('shY') > 0.07 * a.torso) && t - this.from < 6000) return;
    this.at = {};
    for (const k of BASE) {
      const v = this.seen.map((x) => x[k]).sort((x, y) => x - y);
      this.at[k] = v[v.length >> 1];
    }
  }

  /** Between reps the person may shift a little or step closer: follow them slowly. */
  follow(a, k = 0.02) {
    if (this.at) for (const key of BASE) this.at[key] += k * (a[key] - this.at[key]);
  }
}

/** Runs the rules of one exercise over time. A mistake counts once it lasts, so one shaky frame is never a mistake. */
export class FormCheck {
  constructor(id) {
    this.rules = FORM[id].faults || [];
    this.missing = FORM[id].miss || [];
    this.state = new Map();
    this.newRep();
  }

  newRep() {
    this.inRep = new Map();
    this.best = {};
  }

  /** Returns the mistake to correct now, or null. moving is true from the start of a rep to its end. */
  feed(b, a, base, { t, depth = 0, moving = false }) {
    let now = null;
    for (const r of this.rules) {
      const s = this.state.get(r.id) || { bad: null, good: null, on: false };
      const due = r.when === 'any' || (r.when === 'deep' ? depth > 0.6 : depth > 0.15);
      const clear = [...(r.needs || []), ...r.at.filter((n) => n !== 'nose')].every((n) => seen(b, n));
      const bad = due && clear && (r.bad.length < 2 || !!base) && r.bad(a, base); // a rule that asks for a start waits for it
      if (bad) {
        s.good = null;
        s.bad ??= t;
        if (t - s.bad >= (r.ms ?? 220)) s.on = true;
      } else {
        s.good ??= t;
        if (t - s.good >= 150) {
          s.bad = null;
          s.on = false;
        }
      }
      this.state.set(r.id, s);
      if (!s.on) continue;
      if (moving && !r.soft) this.inRep.set(r.id, r);
      if (!now || (now.soft && !r.soft)) now = r;
    }
    if (moving && base) for (const m of this.missing) this.best[m.id] = Math.max(this.best[m.id] ?? -Infinity, m.of(a, base));
    return now;
  }

  /** At the end of a rep: the mistake that spoils it, or null when it was good. */
  verdict() {
    const first = this.inRep.values().next().value || this.missing.find((m) => m.id in this.best && this.best[m.id] < m.need) || null;
    this.newRep();
    return first;
  }
}
