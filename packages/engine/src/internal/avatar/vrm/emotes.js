import { Quaternion, Vector3 } from "three";

/**
 * Emotes built in code: sitting cross-legged on the floor, two dances, a yoga
 * pose, a wave and a Kamehameha. Every client builds the same clips, so other
 * players see them too (only the clip name travels over the network).
 *
 * Clips use Mixamo bone names like the packed animations. They are applied
 * straight onto the VRM normalized bones (see load-mixamo-animation), whose
 * rest pose is a T-pose with every bone aligned to the axes: the body faces
 * +Z, its left side is +X, up is +Y. So a pose can be written as the world
 * direction each bone points in, and turned into local rotations here.
 *
 * Only Hips, Spine, Neck, Head, arms and legs are posed; chest, upper chest
 * and shoulders stay at rest, so avatars without those optional bones get the
 * same pose.
 */

/** Hips height of the packed clips when standing (Mixamo units). */
const STAND = 97.3;

// Bone tree: [name, parent, rest direction (towards the child, in the T-pose)].
const BONES = [
  ["Hips", null, [0, 1, 0]],
  ["Spine", "Hips", [0, 1, 0]],
  ["Spine1", "Spine", [0, 1, 0]],
  ["Spine2", "Spine1", [0, 1, 0]],
  ["Neck", "Spine2", [0, 1, 0]],
  ["Head", "Neck", [0, 1, 0]],
  ["LeftShoulder", "Spine2", [1, 0, 0]],
  ["LeftArm", "LeftShoulder", [1, 0, 0]],
  ["LeftForeArm", "LeftArm", [1, 0, 0]],
  ["LeftHand", "LeftForeArm", [1, 0, 0]],
  ["RightShoulder", "Spine2", [-1, 0, 0]],
  ["RightArm", "RightShoulder", [-1, 0, 0]],
  ["RightForeArm", "RightArm", [-1, 0, 0]],
  ["RightHand", "RightForeArm", [-1, 0, 0]],
  ["LeftUpLeg", "Hips", [0, -1, 0]],
  ["LeftLeg", "LeftUpLeg", [0, -1, 0]],
  ["LeftFoot", "LeftLeg", [0, 0, 1]],
  ["RightUpLeg", "Hips", [0, -1, 0]],
  ["RightLeg", "RightUpLeg", [0, -1, 0]],
  ["RightFoot", "RightLeg", [0, 0, 1]],
];

const DEG = Math.PI / 180;
const _a = new Vector3();
const _b = new Vector3();

/** Mirror a direction left <-> right. */
const m = ([x, y, z]) => [-x, y, z];

/**
 * A pose: { hips: [x, y, z] position (Mixamo units), turn: [x, y, z] hips
 * rotation in degrees, dirs: { Bone: [x, y, z] world direction } }. Bones
 * without a direction keep their parent's orientation (local rest).
 * Returns the local quaternion of every bone.
 */
function solve(pose) {
  const world = {};
  const local = {};
  for (const [name, parent, rest] of BONES) {
    const parentWorld = parent ? world[parent] : new Quaternion();
    let w;
    if (name === "Hips") {
      const t = pose.turn || [0, 0, 0];
      w = new Quaternion().setFromEuler({ x: t[0] * DEG, y: t[1] * DEG, z: t[2] * DEG, order: "YXZ", isEuler: true });
    } else if (pose.dirs[name]) {
      // Shortest turn from where the parent carries the bone to the wanted direction.
      _a.fromArray(rest).applyQuaternion(parentWorld).normalize();
      _b.fromArray(pose.dirs[name]).normalize();
      w = new Quaternion().setFromUnitVectors(_a, _b).multiply(parentWorld);
    } else {
      w = parentWorld.clone();
    }
    world[name] = w;
    local[name] = parentWorld.clone().invert().multiply(w);
  }
  return local;
}

/** Arms hanging, legs straight: the base every pose starts from. */
const BASE = {
  hips: [0, STAND, 0],
  dirs: {
    LeftArm: [0.18, -1, 0.02],
    LeftForeArm: [0.1, -1, 0.18],
    RightArm: m([0.18, -1, 0.02]),
    RightForeArm: m([0.1, -1, 0.18]),
    LeftUpLeg: [0.03, -1, 0],
    LeftLeg: [0.03, -1, -0.02],
    LeftFoot: [0.05, -0.35, 1],
    RightUpLeg: m([0.03, -1, 0]),
    RightLeg: m([0.03, -1, -0.02]),
    RightFoot: m([0.05, -0.35, 1]),
  },
};

/** BASE with some bones (and hips/turn) replaced. */
function pose(over = {}) {
  return {
    hips: over.hips || BASE.hips,
    turn: over.turn || [0, 0, 0],
    dirs: { ...BASE.dirs, ...(over.dirs || {}) },
  };
}

/**
 * Build a clip from keyframes [[time, pose], ...]. Rotations are slerped
 * between keys by three.js, so a few keys are enough.
 */
function clip(name, duration, keys) {
  const times = keys.map((k) => k[0]);
  const solved = keys.map((k) => solve(k[1]));
  const tracks = [];
  for (const [bone] of BONES) {
    const values = [];
    let prev = null;
    for (const q of solved) {
      const v = q[bone].clone();
      // Keep neighbouring keys in the same hemisphere so nothing spins the long way.
      if (prev && prev.dot(v) < 0) v.set(-v.x, -v.y, -v.z, -v.w);
      values.push(v.x, v.y, v.z, v.w);
      prev = v;
    }
    tracks.push({ name: `mixamorig${bone}.quaternion`, type: "quaternion", times, values });
  }
  tracks.push({
    name: "mixamorigHips.position",
    type: "vector",
    times,
    values: keys.flatMap((k) => k[1].hips),
  });
  return { name, duration, tracks, blendMode: 2500, uuid: `emote-${name}` };
}

function entry(name, json, loop) {
  return { name, clip: json, emote: { name, loop, timeScale: 1 } };
}

// ------------------------------------------------------------------ the emotes

/** Cross-legged, hands joined in the lap, slow breathing (4 s loop). */
function sittingFloor() {
  const sit = (breath) =>
    pose({
      hips: [0, STAND * 0.17, -3],
      dirs: {
        Spine: [0, 1, 0.06 - breath * 0.04],
        Head: [0, 1, 0.12],
        // Thighs forward and wide, knees just above the floor; shins crossed
        // in front, the right one over the left.
        LeftUpLeg: [0.6, -0.06, 0.8],
        LeftLeg: [-0.95, 0, -0.3],
        LeftFoot: [-0.4, -0.1, 0.9],
        RightUpLeg: m([0.6, -0.06, 0.8]),
        RightLeg: [0.95, 0.06, -0.25],
        RightFoot: m([-0.4, -0.1, 0.9]),
        // Elbows out, hands joined in the lap.
        LeftArm: [0.18, -0.92, 0.3 + breath * 0.02],
        LeftForeArm: [-0.95, -0.25, 0.22],
        LeftHand: [-0.9, -0.2, 0.4],
        RightArm: m([0.18, -0.92, 0.3 + breath * 0.02]),
        RightForeArm: m([-0.95, -0.25, 0.22]),
        RightHand: m([-0.9, -0.2, 0.4]),
      },
    });
  return entry("SITTINGFLOOR", clip("SITTINGFLOOR", 4, [[0, sit(0)], [2, sit(1)], [4, sit(0)]]), "repeat");
}

/** Bouncing side steps, fists pumping in turn (1 s loop: two beats). */
function dance1() {
  const beat = (side, down) => {
    const s = side; // +1: weight on the left, -1: on the right
    const bend = down ? 1 : 0;
    return pose({
      hips: [4 * s, STAND - 6 * bend, 0],
      turn: [0, 8 * s, -4 * s],
      dirs: {
        Spine: [-0.06 * s, 1, 0.04],
        Head: [0.05 * s, 1, down ? 0.18 : -0.02],
        LeftUpLeg: [0.12, -1, 0.28 * bend],
        LeftLeg: [0.08, -1, -0.2 * bend],
        RightUpLeg: [-0.12, -1, 0.28 * bend],
        RightLeg: [-0.08, -1, -0.2 * bend],
        LeftArm: [0.35, -0.9, 0.25],
        LeftForeArm: s > 0 ? [0.1, 0.75, 0.65] : [0.1, -0.2, 1],
        RightArm: m([0.35, -0.9, 0.25]),
        RightForeArm: s > 0 ? m([0.1, -0.2, 1]) : m([0.1, 0.75, 0.65]),
      },
    });
  };
  return entry(
    "DANCE1",
    clip("DANCE1", 1, [
      [0, beat(1, true)],
      [0.25, beat(1, false)],
      [0.5, beat(-1, true)],
      [0.75, beat(-1, false)],
      [1, beat(1, true)],
    ]),
    "repeat",
  );
}

/** Arms up in the air swaying side to side, hips rolling (2 s loop). */
function dance2() {
  const sway = (s) =>
    pose({
      hips: [6 * s, STAND - 3, 0],
      turn: [0, -12 * s, 6 * s],
      dirs: {
        Spine: [-0.18 * s, 1, 0],
        Head: [-0.12 * s, 1, 0.05],
        LeftArm: s > 0 ? [0.85, 0.55, 0.1] : [0.15, 1, 0.1],
        LeftForeArm: s > 0 ? [0.95, 0.35, 0.1] : [-0.4, 0.92, 0.1],
        RightArm: s > 0 ? [-0.15, 1, 0.1] : [-0.85, 0.55, 0.1],
        RightForeArm: s > 0 ? [0.4, 0.92, 0.1] : [-0.95, 0.35, 0.1],
        LeftUpLeg: s > 0 ? [0.1, -1, 0] : [0.05, -1, 0.3],
        LeftLeg: s > 0 ? [0.1, -1, 0] : [0.05, -1, -0.25],
        RightUpLeg: s > 0 ? [-0.05, -1, 0.3] : [-0.1, -1, 0],
        RightLeg: s > 0 ? [-0.05, -1, -0.25] : [-0.1, -1, 0],
      },
    });
  const mid = pose({
    hips: [0, STAND - 6, 0],
    dirs: {
      Spine: [0, 1, 0.05],
      LeftArm: [0.5, 0.85, 0.15],
      LeftForeArm: [0.25, 1, 0.15],
      RightArm: m([0.5, 0.85, 0.15]),
      RightForeArm: m([0.25, 1, 0.15]),
      LeftUpLeg: [0.08, -1, 0.25],
      LeftLeg: [0.08, -1, -0.2],
      RightUpLeg: m([0.08, -1, 0.25]),
      RightLeg: m([0.08, -1, -0.2]),
    },
  });
  return entry(
    "DANCE2",
    clip("DANCE2", 2, [[0, sway(1)], [0.5, mid], [1, sway(-1)], [1.5, mid], [2, sway(1)]]),
    "repeat",
  );
}

/** Tree pose: standing on the right leg, left foot against the right thigh, palms joined above the head. */
function yoga() {
  const tree = (breath) =>
    pose({
      hips: [-2, STAND - 1, 0],
      turn: [0, 0, breath * 1.5],
      dirs: {
        Spine: [breath * 0.02, 1, 0],
        Head: [0, 1, 0.04],
        RightUpLeg: [-0.02, -1, 0],
        RightLeg: [-0.02, -1, 0],
        // Knee out to the side and forward, the foot against the inside of the right thigh.
        LeftUpLeg: [0.45, -0.5, 0.55],
        LeftLeg: [-0.85, -0.27, -0.45],
        LeftFoot: [-0.4, -0.85, 0.2],
        // Arms leaning in from the shoulders: palms joined above the head.
        LeftArm: [-0.06, 1, 0.05],
        LeftForeArm: [-0.42, 0.9, 0.05],
        LeftHand: [-0.45, 0.9, 0],
        RightArm: m([-0.06, 1, 0.05]),
        RightForeArm: m([-0.42, 0.9, 0.05]),
        RightHand: m([-0.45, 0.9, 0]),
      },
    });
  return entry("YOGA", clip("YOGA", 4, [[0, tree(0)], [2, tree(1)], [4, tree(0)]]), "repeat");
}

/** Right hand up, waving three times (plays once, 2.8 s). */
function wave() {
  const up = (side) =>
    pose({
      hips: [-1.5, STAND, 0],
      turn: [0, -6, 0],
      dirs: {
        Spine: [0.04, 1, 0],
        Head: [-0.06, 1, 0.02],
        RightArm: [-0.75, 0.5, 0.3],
        RightForeArm: side > 0 ? [-0.55, 0.85, 0.2] : [0.25, 0.95, 0.2],
        RightHand: side > 0 ? [-0.6, 0.8, 0.1] : [0.35, 0.9, 0.1],
      },
    });
  return entry(
    "WAVE",
    clip("WAVE", 2.8, [
      [0, pose()],
      [0.35, up(1)],
      [0.7, up(-1)],
      [1.05, up(1)],
      [1.4, up(-1)],
      [1.75, up(1)],
      [2.1, up(-1)],
      [2.8, pose()],
    ]),
    "once",
  );
}

/**
 * Kamehameha (plays once, 3.8 s): crouch and charge with cupped hands at the
 * right hip (0.4 - 1.6 s), then push both hands forward and hold the beam
 * (1.8 - 3.3 s). KAMEHAMEHA_TIMING lets the game time its glow and beam.
 */
export const KAMEHAMEHA_TIMING = { chargeFrom: 0.4, fireAt: 1.8, fireUntil: 3.3, duration: 3.8 };

function kamehameha() {
  const charge = (shake) =>
    pose({
      hips: [0, STAND - 14 + shake, -2],
      turn: [0, -35, 0],
      dirs: {
        Spine: [0.12, 1, -0.12],
        Head: [-0.35, 1, 0.55],
        LeftUpLeg: [0.45, -0.88, 0.2],
        LeftLeg: [0.3, -1, -0.12],
        RightUpLeg: [-0.45, -0.88, -0.05],
        RightLeg: [-0.3, -1, -0.15],
        // Both hands cupped together behind the right hip.
        RightArm: [-0.45, -0.75, -0.5],
        RightForeArm: [0.25, -0.15, 0.95],
        RightHand: [0.2, 0.1, 1],
        LeftArm: [-0.25, -0.75, 0.6],
        LeftForeArm: [-0.95, -0.15, -0.25],
        LeftHand: [-0.6, 0.1, -0.8],
      },
    });
  const fire = pose({
    hips: [0, STAND - 12, 4],
    turn: [0, 0, 0],
    dirs: {
      Spine: [0, 1, 0.18],
      Head: [0, 1, 0.1],
      LeftUpLeg: [0.25, -0.9, 0.4],
      LeftLeg: [0.1, -1, -0.15],
      RightUpLeg: [-0.2, -0.95, -0.35],
      RightLeg: [-0.05, -1, -0.15],
      // Arms straight ahead, wrists bent back: palms facing forward.
      LeftArm: [0.1, 0.05, 1],
      LeftForeArm: [0.02, 0.05, 1],
      LeftHand: [0.1, 1, 0.25],
      RightArm: [-0.1, 0.05, 1],
      RightForeArm: [-0.02, 0.05, 1],
      RightHand: [-0.1, 1, 0.25],
    },
  });
  const T = KAMEHAMEHA_TIMING;
  return entry(
    "KAMEHAMEHA",
    clip("KAMEHAMEHA", T.duration, [
      [0, pose()],
      [T.chargeFrom, charge(0)],
      [0.8, charge(-1.2)],
      [1.1, charge(0.8)],
      [1.4, charge(-1.2)],
      [1.6, charge(0)],
      [T.fireAt, fire],
      [T.fireUntil, fire],
      [T.duration, pose()],
    ]),
    "once",
  );
}

/** All the built-in emotes, keyed by clip name (upper case, like the packed animations). */
export function makeEmotes() {
  const out = {};
  for (const make of [sittingFloor, dance1, dance2, yoga, wave, kamehameha]) {
    try {
      const e = make();
      out[e.name] = e;
    } catch (err) {
      console.warn("emote", make.name, err);
    }
  }
  return out;
}
