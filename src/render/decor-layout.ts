import * as THREE from 'three';
import {
  type Decor,
  type Leaf,
  OBSTACLE_DRIFTWOOD,
  OBSTACLE_PLANT,
  obstacleRadius,
} from '../sim/decor';
import { TAU } from '../sim/math';
import type { Vec3 } from '../sim/vec3';
import type { TankBounds } from '../sim/world';

/**
 * Where the parts of the decor model (docs/decor-model-spec.md) go: every leaf of the sim's
 * layout, a few more leaves only the picture has, the driftwood with the rhizome creeping up it
 * and the stems that join leaves to the rhizome or the suction cup. Pure: the same Decor always
 * gives the same layout, and nothing here touches the sim.
 */

/** Leaf parts of the model. */
export const LEAF_PARTS = [
  'leaf.a',
  'leaf.perch',
  'leaf.perch.left',
  'leaf.perch.droop',
  'leaf.b',
  'leaf.c',
  'leaf.d',
  'leaf.hammock',
] as const;
export type LeafPartName = (typeof LEAF_PARTS)[number];
/** Grown leaves; a sim leaf takes the one closest to its width-to-length ratio. */
const MATURE_LEAVES: readonly LeafPartName[] = ['leaf.a', 'leaf.b', 'leaf.c'];
/**
 * The leaves a fish lies on (per perch, in the sim's order): a grown blade held out nearly flat,
 * twisting its tip's upper side toward the viewer, so the way it twists follows the way it points
 * along the tank (leaf.perch for +x, the others for -x); the three bend their tips down by
 * different amounts.
 */
export const PERCH_PARTS: readonly LeafPartName[] = [
  'leaf.perch.left',
  'leaf.perch',
  'leaf.perch.droop',
];

/** What the layout reads from a leaf part (its glTF extras), in blade lengths. */
export interface LeafPart {
  /** Widest width of the blade. */
  readonly width: number;
  /** End of the petiole stub; a stem arrives there heading for the blade base (the origin). */
  readonly petioleEnd: Readonly<Vec3>;
  readonly petioleRadius: number;
}

/** A leaf scar on the rhizome, where a petiole may start (plant space). */
export interface RhizomeScar {
  /** On the rhizome's skin, half a radius out from its middle line. */
  readonly at: Readonly<Vec3>;
  /** Unit direction a petiole sets off in: out of the wood and toward the growing tip. */
  readonly leave: Readonly<Vec3>;
  /** How far along its run (0 old end, 1 growing tip). */
  readonly along: number;
}

export interface DecorParts {
  readonly leaves: Readonly<Record<LeafPartName, LeafPart>>;
  /**
   * The rhizome's middle lines, its leaf scars (per run) and its radius, in plant space (body
   * lengths, origin on the sand under the plant's root): petioles start on the scars.
   */
  readonly rhizome: {
    readonly paths: readonly (readonly Readonly<Vec3>[])[];
    /**
     * Per path point, how much it rests on the sand rather than the wood (0-1): the model's sand
     * is flat (y = 0), and the layout settles it onto the tank's by that much. The rhizome's
     * vertices carry the same as `_sand`.
     */
    readonly sand: readonly (readonly number[])[];
    readonly scars: readonly (readonly RhizomeScar[])[];
    readonly radius: number;
  };
  /** The driftwood's middle lines and their radii, in plant space. */
  readonly wood: {
    readonly spines: readonly (readonly Readonly<Vec3>[])[];
    readonly radii: readonly (readonly number[])[];
  };
  /** Where the hammock's stem leaves the cup, and its radius, in body lengths. */
  readonly cupStemAnchor: Readonly<Vec3>;
  readonly cupStemRadius: number;
}

export interface LeafPlacement {
  readonly part: LeafPartName;
  /** Blade space (base at the origin, tip at x = 1) to world. */
  readonly matrix: THREE.Matrix4;
  /** Blade length (sim units). */
  readonly length: number;
  /** Share of the full sway: leaves a fish lies on barely move. */
  readonly sway: number;
  /** Sway phase (rad), so no two leaves move together. */
  readonly phase: number;
  /** Multiplies the leaf's colour (linear); young leaves are paler. */
  readonly tint: THREE.Color;
}

/** A tapering tube along a cubic Bézier: a petiole, or the hammock's stem. */
export interface Stem {
  readonly points: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  readonly radiusStart: number;
  readonly radiusEnd: number;
  /**
   * Share of the length over which it narrows from radiusStart, like a petiole's sheath round
   * the rhizome; without one it tapers evenly all the way.
   */
  readonly sheath?: number;
}

export interface DecorLayout {
  /** Every plant leaf (the sim's first, perch leaves leading), then the hammock leaf. */
  readonly leaves: readonly LeafPlacement[];
  /** Plant space (body lengths, origin on the sand under the root) to world: wood and rhizome. */
  readonly plant: THREE.Matrix4;
  /**
   * Moves a rhizome point (world, placed by `plant`) that rests `weight` on the sand (the
   * rhizome's `sand` weights) onto the tank's sand: up or down by how far that lies from the
   * sand under the root.
   */
  readonly settle: (point: THREE.Vector3, weight: number) => THREE.Vector3;
  /** The rhizome's middle lines (world), settled on the sand. */
  readonly rhizome: readonly (readonly THREE.Vector3[])[];
  readonly stems: readonly Stem[];
  /** Cup space (body lengths, pressed face at x = 0) to world. */
  readonly cup: THREE.Matrix4;
}

/** The owner's choice (Q8): leaves a fish lies on sway at 30%, the hammock leaf at 10%. */
export const PERCH_SWAY = 0.3;
export const HAMMOCK_SWAY = 0.1;
/**
 * A perch leaf lies under its spot, but not as a shelf square to the tank, and no two alike
 * (per perch, in the sim's order): about its middle it turns this far (rad) to bring its tip
 * toward the viewer, tilts this far about its midrib, its near edge down, and tips its tip down
 * this far (negative: up) about its middle; under the fish it stays about level.
 */
export const PERCH_FANS = [0.18, 0.26, 0.4] as const;
export const PERCH_ROLLS = [0.28, 0.32, 0.3] as const;
export const PERCH_PITCHES = [0.1, -0.03, 0.02] as const;
/**
 * Perch blades rise from their petiole and run level under the fish higher than a flat blade's
 * middle: they sit this much lower (BL, along their upper side's normal, per perch), so the fish
 * still lies on them, not in them, even at the bottom of its bob where its belly is broadest.
 */
export const PERCH_DROPS = [0.067, 0.072, 0.065] as const;
/**
 * The hammock leaf tilts this far (rad) about its midrib, its near edge up: from the wallpaper's
 * camera, just below it, it shows a sliver of its underside instead of an edge.
 */
export const HAMMOCK_ROLL = 0.2;
/**
 * ...and lies this far (BL) further along its midrib, away from the glass, under the same spot:
 * with its base right against the glass, the cup's stem has no room to curve into its stub.
 */
export const HAMMOCK_SHIFT = 0.08;

/**
 * Petioles widen into a sheath this share of the rhizome's radius round, over this share of
 * their length but no further than PETIOLE_SHEATH_MAX rhizome radii.
 */
const PETIOLE_BOOT = 0.6;
const PETIOLE_SHEATH = 0.25;
const PETIOLE_SHEATH_MAX = 1.5;
/**
 * A petiole bends one way only, like an arc of a circle: it sets off to one side of the straight
 * line to its stub this share as far as it arrives on the other (a circle would be 1: it bends
 * evenly but twice as far), and never more than PETIOLE_SPREAD (rad), so a leaf facing back over
 * its scar bends more near its blade instead of looping wide.
 */
const PETIOLE_SET_OFF = 0.35;
const PETIOLE_SPREAD = 0.5;
/** Petioles shorter than PETIOLE_SHORT (BL) set off PETIOLE_SHORT_SET_OFF as far aside instead. */
const PETIOLE_SHORT = 0.3;
const PETIOLE_SHORT_SET_OFF = 0.6;
/** Petioles leave the rhizome at least this much outward (cos from its surface's normal). */
const PETIOLE_OUT = 0.25;
/** Petioles rise from the rhizome at least this steeply (sin). */
const PETIOLE_MIN_RISE = Math.sin((20 * Math.PI) / 180);
/**
 * ...and a perch leaf's this steeply: it lies low and level over the rhizome, and a petiole
 * leaving it flat reads as a level stick into a level board.
 */
const PERCH_PETIOLE_RISE = Math.sin((40 * Math.PI) / 180);
/**
 * A perch leaf's petiole should climb to its blade, not run level to it: each share (sin) by
 * which the line from its scar to its stub climbs less steeply than PERCH_PETIOLE_CLIMB costs
 * PERCH_PETIOLE_LEVEL times as much again.
 */
const PERCH_PETIOLE_CLIMB = Math.sin((15 * Math.PI) / 180);
const PERCH_PETIOLE_LEVEL = 10;
/**
 * What choosing a scar weighs, per radian a petiole bends and per radian past PETIOLE_FREE_TURN
 * (a hook), per point where it would run through another leaf or petiole, and per point through
 * the wood or back into the rhizome.
 */
const PETIOLE_BEND = 3;
const PETIOLE_FREE_TURN = (50 * Math.PI) / 180;
const PETIOLE_HOOK = 10;
const PETIOLE_CLASH = 1.5;
/**
 * A short petiole that bends far curls like a fish hook: each share by which its bend's radius
 * falls short of PETIOLE_MIN_BEND (BL) costs this much.
 */
const PETIOLE_TIGHT = 6;
const PETIOLE_MIN_BEND = 0.15;
/**
 * Petioles longer than this many times their blade read as wire run from the plant's foot to a
 * leaf; scars that would need one come only when no other will do.
 */
const PETIOLE_MAX_PER_BLADE = 1.05;
const PETIOLE_BLOCKED = 3;
/** Each body length of petiole costs this much more again: long ones wander across the plant. */
const PETIOLE_LONG = 3;
/** Leaves crowd toward the rhizome's growing tips: an old scar costs up to this much more. */
const PETIOLE_YOUNG = 2;
/**
 * A growing tip's newest scar goes to the nearest leaf within this reach (BL) whose petiole from
 * it bends no more than PETIOLE_GIVEN_TURN (rad).
 */
const PETIOLE_REACH = 0.5;
const PETIOLE_GIVEN_TURN = (60 * Math.PI) / 180;
/**
 * Petioles start at least PETIOLE_APART rhizome radii apart along a run, where scars allow; a
 * scar closer than PETIOLE_GAP to a taken one costs PETIOLE_CROWDED times as much.
 */
const PETIOLE_APART = 0.5;
const PETIOLE_GAP = 1.6;
const PETIOLE_CROWDED = 2;
/** Stems end this far (stub radii) inside the stub they join, and a touch thinner than it. */
const STEM_OVERLAP = 0.6;
const STEM_TUCK = 0.95;
/**
 * The sim's other leaves turn this share of the way, about their midrib, from facing the sky to
 * facing the viewer, plus a little lean of their own (rad); seen from the wallpaper's camera,
 * level with the plant, a leaf facing straight up shows only its edge. The perch leaves stay
 * level.
 */
const FACE_VIEWER = 0.55;
const FACE_VIEWER_MAX = 0.9;
const LEAF_ROLLS = [0.12, -0.15, 0.08, -0.1, 0.15, -0.08];
const VIEWER = new THREE.Vector3(0, 0, 1);
const YOUNG_TINT = new THREE.Color(1.55, 1.6, 1.05);

/**
 * Leaves only the picture has, sprouting from the rhizome on the driftwood and staying inside the
 * plant's obstacle ellipsoid, so the fish, which steers around that ellipsoid, never passes
 * through them. `base` is in plant space (body lengths from the sand under the root, like the
 * wood); yaw and pitch give the direction the blade grows, as for a sim Leaf; the blade turns
 * toward the viewer about its midrib (FILL_FACE_VIEWER) plus `roll`; length and width are in
 * body lengths. They grow every way round, so the plant is a bush from any side.
 */
interface FillLeaf {
  readonly base: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly length: number;
  readonly width: number;
  readonly young: boolean;
}

export const FILL_LEAVES: readonly FillLeaf[] = [
  {
    base: [-0.21, 0.45, 0.08],
    yaw: -2.33,
    pitch: 1.37,
    roll: -1.11,
    length: 0.5,
    width: 0.25,
    young: false,
  },
  {
    base: [-0.66, 1, 0.1],
    yaw: 3,
    pitch: 0.97,
    roll: -0.44,
    length: 0.5,
    width: 0.25,
    young: false,
  },
  {
    base: [0.14, 1.1, -0.12],
    yaw: -0.06,
    pitch: 0.38,
    roll: -0.01,
    length: 0.48,
    width: 0.24,
    young: false,
  },
  {
    base: [-0.56, 1.37, 0.02],
    yaw: 3.05,
    pitch: 0.75,
    roll: 0.03,
    length: 0.5,
    width: 0.25,
    young: false,
  },
  {
    base: [0.09, 1.73, -0.03],
    yaw: -0.2,
    pitch: 0.65,
    roll: 0,
    length: 0.48,
    width: 0.24,
    young: false,
  },
  {
    base: [-0.95, 2.05, -0.4],
    yaw: 2.9,
    pitch: 1,
    roll: -0.05,
    length: 0.45,
    width: 0.225,
    young: false,
  },
  {
    base: [-1.15, 2.2, -0.55],
    yaw: 3.2,
    pitch: 1.1,
    roll: 0.1,
    length: 0.45,
    width: 0.225,
    young: false,
  },
];
/** How far the picture-only leaves turn toward the viewer. */
const FILL_FACE_VIEWER = 0.3;

/**
 * Runs (in the model's order: log, fork, the two knobs, the run on the sand) whose growing tip
 * gets a young leaf of its own when no other leaf takes its newest scar: a bare bud reads as a
 * worm's head. Young leaves there are this long (body lengths), sit this far out along their way
 * from the scar, and grow up past the tip's heading by the first of BUD_LEAF_RISES that keeps them
 * clear of the wood.
 */
export const BUD_LEAF_RUNS: readonly number[] = [0, 1, 4];
const BUD_LEAF_LENGTH = 0.26;
const BUD_LEAF_OUTS = [0.16, 0.2, 0.25];
const BUD_LEAF_RISES = [0.6, 1, 1.5, 2.5, 4, 8];
/** Points (Bezier t) along a young leaf's petiole that must lie outside the rhizome. */
const BUD_STEM_PROBES = [0.25, 0.4, 0.55, 0.7, 0.85];

/** True when a blade (blade space to world) lies well inside the plant's or the driftwood's obstacle. */
function insidePlant(decor: Decor, matrix: THREE.Matrix4, width: number): boolean {
  const plant = decor.obstacles[OBSTACLE_PLANT];
  const wood = decor.obstacles[OBSTACLE_DRIFTWOOD];
  if (!plant || !wood) return false;
  for (const s of [0, 0.25, 0.5, 0.75, 1]) {
    for (const a of [-0.5, 0, 0.5]) {
      for (const y of [-0.03, 0.03]) {
        probe.set(s, y, a * width).applyMatrix4(matrix);
        if (Math.min(obstacleRadius(plant, probe), obstacleRadius(wood, probe)) > 0.9) return false;
      }
    }
  }
  return true;
}

const UP = new THREE.Vector3(0, 1, 0);
const growth = new THREE.Vector3();
const blade = new THREE.Vector3();
const side = new THREE.Vector3();
const point = new THREE.Vector3();

/** Unit vector a sim leaf points along (yaw about +y, pitch tipping the end up). */
export function leafAxis(leaf: Leaf, out: THREE.Vector3): THREE.Vector3 {
  return directionOf(leaf.yaw, leaf.pitch, out);
}

function directionOf(yaw: number, pitch: number, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(pitch);
  return out.set(c * Math.cos(yaw), Math.sin(pitch), -c * Math.sin(yaw));
}

/** End of the blade where its stalk joins: toward `toward` (the plant's root or the cup). */
export function leafBase(leaf: Leaf, toward: Readonly<Vec3>, out: THREE.Vector3): THREE.Vector3 {
  leafAxis(leaf, growth);
  const half = leaf.length / 2;
  const ax = leaf.center.x + growth.x * half;
  const ay = leaf.center.y + growth.y * half;
  const az = leaf.center.z + growth.z * half;
  const bx = leaf.center.x - growth.x * half;
  const by = leaf.center.y - growth.y * half;
  const bz = leaf.center.z - growth.z * half;
  const da = (ax - toward.x) ** 2 + (ay - toward.y) ** 2 + (az - toward.z) ** 2;
  const db = (bx - toward.x) ** 2 + (by - toward.y) ** 2 + (bz - toward.z) ** 2;
  return da < db ? out.set(ax, ay, az) : out.set(bx, by, bz);
}

/**
 * Blade space to world: the base at `base`, the blade growing along `direction` (unit) for
 * `length`, its upper side toward the sky turned by `roll` about the midrib, and its width
 * stretched by `widen`.
 */
export function bladeMatrix(
  base: Readonly<Vec3>,
  direction: THREE.Vector3,
  roll: number,
  length: number,
  widen: number,
  out: THREE.Matrix4,
): THREE.Matrix4 {
  blade.copy(UP).addScaledVector(direction, -direction.dot(UP));
  if (blade.lengthSq() < 1e-8) blade.set(1, 0, 0);
  blade.normalize().applyAxisAngle(direction, roll);
  side.crossVectors(direction, blade);
  return out
    .makeBasis(
      point.copy(direction).multiplyScalar(length),
      blade.multiplyScalar(length),
      side.multiplyScalar(length * widen),
    )
    .setPosition(base.x, base.y, base.z);
}

/** Direction a sim leaf grows in: from its base (the end nearest `toward`) to the other end. */
function simLeafDirection(leaf: Leaf, toward: Readonly<Vec3>, out: THREE.Vector3): THREE.Vector3 {
  const base = leafBase(leaf, toward, point);
  return out
    .set(leaf.center.x - base.x, leaf.center.y - base.y, leaf.center.z - base.z)
    .normalize();
}

/** Blade space to world for a sim leaf, rooted at the end nearest `toward`. */
export function simLeafMatrix(
  leaf: Leaf,
  toward: Readonly<Vec3>,
  part: LeafPart,
  roll: number,
  out: THREE.Matrix4,
): THREE.Matrix4 {
  const base = leafBase(leaf, toward, new THREE.Vector3());
  const direction = simLeafDirection(leaf, toward, new THREE.Vector3());
  return bladeMatrix(
    base,
    direction,
    roll,
    leaf.length,
    leaf.width / leaf.length / part.width,
    out,
  );
}

/** The roll (rad) that turns a blade growing along `direction` from the sky toward `viewer`. */
export function rollToward(direction: THREE.Vector3, viewer: THREE.Vector3): number {
  blade.copy(UP).addScaledVector(direction, -direction.dot(UP));
  side.copy(viewer).addScaledVector(direction, -direction.dot(viewer));
  if (blade.lengthSq() < 1e-8 || side.lengthSq() < 1e-8) return 0;
  blade.normalize();
  side.normalize();
  return Math.atan2(point.crossVectors(blade, side).dot(direction), blade.dot(side));
}

/** The grown leaf part whose blade is closest in shape to a leaf `ratio` (width / length) wide. */
export function matureLeafFor(parts: DecorParts, ratio: number): LeafPartName {
  let best = MATURE_LEAVES[0] as LeafPartName;
  for (const name of MATURE_LEAVES) {
    if (Math.abs(parts.leaves[name].width - ratio) < Math.abs(parts.leaves[best].width - ratio)) {
      best = name;
    }
  }
  return best;
}

/** A repeatable 0-1 value per leaf. */
function hash(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** World position of a leaf's petiole stub end, and the direction a stem must arrive in. */
function stubEnd(
  leaf: LeafPlacement,
  part: LeafPart,
): { end: THREE.Vector3; heading: THREE.Vector3 } {
  const end = new THREE.Vector3(part.petioleEnd.x, part.petioleEnd.y, part.petioleEnd.z);
  const heading = end.clone().negate().transformDirection(leaf.matrix);
  end.applyMatrix4(leaf.matrix);
  return { end, heading };
}

/** World radius of a leaf's stub end (the blade's width stretch is ignored: stubs are round). */
function stubRadius(leaf: LeafPlacement, part: LeafPart): number {
  return part.petioleRadius * leaf.length;
}

/** Unit `v` turned toward unit `axis` until it is no more than `max` (rad) from it. */
function within(v: THREE.Vector3, axis: THREE.Vector3, max: number): THREE.Vector3 {
  const cos = Math.min(Math.max(v.dot(axis), -1), 1);
  if (Math.acos(cos) <= max) return v;
  const across = v.clone().addScaledVector(axis, -cos);
  if (across.lengthSq() < 1e-12) across.set(0, 1, 0).addScaledVector(axis, -axis.y);
  if (across.lengthSq() < 1e-12) across.set(1, 0, 0).addScaledVector(axis, -axis.x);
  across.normalize();
  return v.copy(axis).multiplyScalar(Math.cos(max)).addScaledVector(across, Math.sin(max));
}

/** Points along a stem at which its turning is summed. */
const STEM_TURN_SAMPLES = 24;

/** A stem's curve, and how far it bends on the way (rad). */
interface StemShape {
  readonly stem: Stem;
  readonly turn: number;
  /** Radius (sim units) of its tightest bend, between neighbouring sample points. */
  readonly tightest: number;
}

/**
 * A stem from `start` into a stub end, sliding a little way into the stub so the joint never
 * shows a gap: bending one way only (PETIOLE_SET_OFF), arriving along the stub. It sets off no
 * less than PETIOLE_OUT along `out`, away from whatever it grows out of, and rising at least
 * `rise` (sin).
 */
function stemInto(
  start: THREE.Vector3,
  out: THREE.Vector3,
  stub: { end: THREE.Vector3; heading: THREE.Vector3 },
  radiusStart: number,
  radiusEnd: number,
  rise = -1,
  share = PETIOLE_SET_OFF,
): StemShape {
  const chord = new THREE.Vector3().subVectors(stub.end, start);
  const span = chord.length();
  chord.divideScalar(span || 1);
  // An arc arriving along the heading sets off along the heading mirrored in the chord.
  const setOff = chord
    .clone()
    .multiplyScalar(2 * chord.dot(stub.heading))
    .sub(stub.heading);
  if (setOff.lengthSq() < 1e-12) setOff.copy(chord);
  const arrive = Math.acos(Math.min(Math.max(chord.dot(stub.heading), -1), 1));
  within(setOff.normalize(), chord, Math.min(share * arrive, PETIOLE_SPREAD));
  const outward = setOff.dot(out);
  if (outward < PETIOLE_OUT) setOff.addScaledVector(out, PETIOLE_OUT - outward).normalize();
  if (setOff.y < rise) setOff.addScaledVector(UP, rise - setOff.y).normalize();
  // Handles of the cubic that best follows an arc turning from the set-off to the heading (a third
  // of the span when straight), never so long that a sharp turn bulges out past its ends.
  const swing = Math.acos(Math.min(Math.max(setOff.dot(stub.heading), -1), 1));
  const half = Math.max(swing / 2, 1e-3);
  const handle = Math.min((span * (4 / 3) * Math.tan(half / 2)) / (2 * Math.sin(half)), 0.6 * span);
  const stem: Stem = {
    points: [
      start,
      start.clone().addScaledVector(setOff, handle),
      stub.end.clone().addScaledVector(stub.heading, -handle),
      stub.end.clone().addScaledVector(stub.heading, STEM_OVERLAP * radiusEnd),
    ],
    radiusStart,
    radiusEnd: STEM_TUCK * radiusEnd,
  };
  // How far it really turns: where it must leave outward or upward, it no longer bends one way.
  let turn = 0;
  let tightest = Number.POSITIVE_INFINITY;
  const before = bezierTangent(stem, 0, new THREE.Vector3());
  const after = new THREE.Vector3();
  const from = bezier(stem, 0, new THREE.Vector3());
  const to = new THREE.Vector3();
  for (let k = 1; k <= STEM_TURN_SAMPLES; k++) {
    bezierTangent(stem, k / STEM_TURN_SAMPLES, after);
    bezier(stem, k / STEM_TURN_SAMPLES, to);
    const bent = Math.acos(Math.min(Math.max(after.dot(before), -1), 1));
    turn += bent;
    if (bent > 1e-6) tightest = Math.min(tightest, to.distanceTo(from) / bent);
    before.copy(after);
    from.copy(to);
  }
  return { stem, turn, tightest };
}

const probe = new THREE.Vector3();

/** A ball of wood: a point on a piece's middle line and its radius (world). */
interface WoodBall {
  readonly centre: THREE.Vector3;
  readonly radius: number;
}

/** A leaf scar in world space: on run `run`, `reach` (sim units) from its old end. */
interface Scar {
  readonly at: THREE.Vector3;
  readonly leave: THREE.Vector3;
  /** Out of the rhizome's skin at the scar. */
  readonly out: THREE.Vector3;
  /**
   * For a scar on the middle line (a growing tip's newest, its sheath wrapping the bud), the
   * other way a petiole may set off: the way its leaf leaves, less the part along the rhizome.
   */
  readonly otherOut?: THREE.Vector3;
  readonly along: number;
  readonly run: number;
  readonly reach: number;
}

/** What a stem must keep out of: the wood, the rhizome and the blades and stems already placed. */
interface Crowd {
  readonly wood: readonly WoodBall[];
  /** The rhizome's middle lines (world), and its radius. */
  readonly rhizome: readonly THREE.Line3[];
  readonly rhizomeRadius: number;
  /** Blade space of every leaf (inverse of its matrix), its length and widest width. */
  readonly blades: readonly { inverse: THREE.Matrix4; length: number; width: number }[];
  /** Points along the stems placed so far, with their radii and Bezier t. */
  readonly stems: { point: THREE.Vector3; radius: number; t: number }[];
}

/** Rhizome radii: a leaf scar closer than this to the middle line sits on it. */
const SCAR_ON_MIDDLE = 0.15;
/** The rhizome's nodes and sheaths stand proud of its radius by up to this share. */
const RHIZOME_SKIN = 1.3;
/** Points a stem is checked at (Bezier t). */
const STEM_PROBES = [0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95];
/** Room a stem keeps from blades and other stems beyond its own radius (BL). */
const STEM_ROOM = 0.02;
const segmentPoint = new THREE.Vector3();

function stemRadiusAt(stem: Stem, t: number): number {
  const narrow = stem.sheath ? 1 - smoothstep(0, stem.sheath, t) : 1 - t;
  return stem.radiusEnd + (stem.radiusStart - stem.radiusEnd) * narrow;
}

/**
 * How many of a stem's probes run through the wood or back into the rhizome (`blocked`), and
 * through another leaf's blade or a stem already placed (`clashes`). Its own leaf is `own`.
 */
function crowding(
  stem: Stem,
  own: number,
  crowd: Crowd,
  bl: number,
): { blocked: number; clashes: number } {
  let blocked = 0;
  let clashes = 0;
  const room = STEM_ROOM * bl;
  for (const t of STEM_PROBES) {
    bezier(stem, t, probe);
    const radius = stemRadiusAt(stem, t);
    if (crowd.wood.some((w) => probe.distanceTo(w.centre) < BARK * w.radius + radius)) blocked++;
    else if (
      probe.distanceTo(stem.points[0]) > 2.5 * crowd.rhizomeRadius &&
      crowd.rhizome.some(
        (line) =>
          line.closestPointToPoint(probe, true, segmentPoint).distanceTo(probe) <
          RHIZOME_SKIN * crowd.rhizomeRadius + radius,
      )
    ) {
      blocked++;
    }
    crowd.blades.forEach((blade, j) => {
      if (j === own) return;
      point.copy(probe).applyMatrix4(blade.inverse);
      if (point.x < -0.1 || point.x > 1) return;
      // Broad blades are wide right from their base: the base half's estimate is the fuller.
      const half =
        (blade.width / 2) *
        Math.sin(Math.PI * Math.min(Math.max(point.x, 0.05), 0.95)) ** (point.x < 0.5 ? 0.35 : 0.6);
      // The blade cups and droops a little either side of its midrib's plane.
      if (
        Math.abs(point.z) < 1.1 * half &&
        Math.abs(point.y) * blade.length < radius + room + 0.05 * blade.length
      ) {
        clashes++;
      }
    });
    for (const other of crowd.stems) {
      if (t < 0.2 && other.t < 0.2) continue;
      if (probe.distanceTo(other.point) < radius + other.radius + room) {
        clashes++;
        break;
      }
    }
  }
  return { blocked, clashes };
}

/**
 * What it costs a petiole to start from `scar`: low when the scar is near, the petiole bends
 * little and the scar is young; far higher when it would hook round, curl tightly or run
 * through the wood, the rhizome, another blade or another petiole, and higher the longer it
 * would be: a short hook is still better than a stem reaching across the plant.
 */
function scarCost(shape: StemShape, scar: Scar, own: number, crowd: Crowd, bl: number): number {
  const { stem, turn } = shape;
  const span = stem.points[0].distanceTo(stem.points[3]);
  const { blocked, clashes } = crowding(stem, own, crowd, bl);
  const young = 1 + PETIOLE_YOUNG * (1 - scar.along);
  // The radius of the arc it bends along, or of its tightest stretch where that is tighter.
  const bend = Math.min(span / (2 * Math.max(Math.sin(turn / 2), 1e-6)), shape.tightest);
  return (
    span *
    (1 + PETIOLE_LONG * (span / bl)) *
    young *
    (1 +
      PETIOLE_BEND * turn +
      PETIOLE_HOOK * Math.max(0, turn - PETIOLE_FREE_TURN) +
      PETIOLE_TIGHT * Math.max(0, (PETIOLE_MIN_BEND * bl) / bend - 1) +
      PETIOLE_CLASH * clashes +
      PETIOLE_BLOCKED * blocked)
  );
}

/** True when a taken scar on the same run lies within `gap` of `scar`. */
function crowded(scar: Scar, taken: ReadonlySet<Scar>, gap: number): boolean {
  for (const other of taken) {
    if (other.run === scar.run && Math.abs(other.reach - scar.reach) < gap) return true;
  }
  return false;
}

/** Rolls a leaf may take beside the one it wants (rad), nearest first. */
const ROLL_TRIES = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.6, -1.6];
/** Bark stands proud of the wood's middle line by this share of its radius. */
const BARK = 1.15;
/** Blades keep this far out (share of the radius): the bark's knobs stand proud of BARK. */
const BLADE_BARK = 1.3;
const scratch = new THREE.Matrix4();

/** Least distance (sim units) from a blade to the wood's bark; negative where it cuts in. */
function bladeClearance(matrix: THREE.Matrix4, width: number, wood: readonly WoodBall[]): number {
  let clear = Number.POSITIVE_INFINITY;
  // From the stub, behind the blade's base, to the tip.
  for (let s = -0.07; s <= 1.0001; s += 0.12) {
    // About the blade's outline: narrow at the base and the tip.
    const half = s > 0 ? (width / 2) * Math.sin(Math.PI * Math.min(s, 0.95)) ** 0.6 : 0;
    for (const a of [-1, -0.5, 0, 0.5, 1]) {
      probe.set(s, 0, a * half).applyMatrix4(matrix);
      for (const w of wood) {
        clear = Math.min(clear, probe.distanceTo(w.centre) - BLADE_BARK * w.radius);
      }
    }
  }
  return clear;
}

/** The rhizome part placed in the world and settled on the sand by its `_sand` weights. */
export function placeRhizome(
  geometry: THREE.BufferGeometry,
  layout: DecorLayout,
): THREE.BufferGeometry {
  const placed = geometry.clone().applyMatrix4(layout.plant);
  const positions = placed.getAttribute('position');
  const weights = placed.getAttribute('_sand');
  if (weights) {
    const point = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
      layout.settle(point.fromBufferAttribute(positions, i), weights.getX(i));
      positions.setY(i, point.y);
    }
    placed.deleteAttribute('_sand');
  }
  return placed;
}

/**
 * A grown leaf's tint (linear multiplier), its own for every leaf: brighter or darker, and a little
 * warmer or bluer, so no two neighbours look cut from one sheet.
 */
function leafTint(i: number): THREE.Color {
  const k = 0.82 + 0.22 * hash(i + 40);
  const h = hash(i + 41);
  return new THREE.Color(k * (0.94 + 0.12 * h), k, k * (1.06 - 0.12 * h));
}

/** Everything the decor view builds, from the sim's decor and the model's parts. */
export function layoutDecor(
  decor: Decor,
  bounds: TankBounds,
  bl: number,
  parts: DecorParts,
  floorAt: (x: number, z: number) => number,
): DecorLayout {
  const root = decor.plant.base;
  const perchLeaves = decor.perches.filter((p) => p.kind === 'plant').length;
  const leaves: LeafPlacement[] = [];

  // The driftwood stands on the sand under the plant's root; the rhizome creeps up it, and on
  // past it over the sand, lying wherever that rises or dips.
  const rootFloor = floorAt(root.x, root.z);
  const plant = new THREE.Matrix4().makeScale(bl, bl, bl).setPosition(root.x, rootFloor, root.z);
  const settle = (point: THREE.Vector3, weight: number): THREE.Vector3 => {
    if (weight > 0) point.y += weight * (floorAt(point.x, point.z) - rootFloor);
    return point;
  };
  const wood: WoodBall[] = parts.wood.spines.flatMap((spine, i) =>
    spine.map((p, j) => ({
      centre: new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(plant),
      radius: (parts.wood.radii[i]?.[j] ?? 0) * bl,
    })),
  );

  decor.plant.leaves.forEach((leaf, i) => {
    const perch = i < perchLeaves;
    const right = leafAxis(leaf, growth).x >= 0;
    const part = perch
      ? (PERCH_PARTS[i] ?? 'leaf.perch')
      : matureLeafFor(parts, leaf.width / leaf.length);
    const matrix = new THREE.Matrix4();
    if (perch) {
      // The yaw that swings its tip toward the viewer (+z) depends on which way it points.
      const fanBy = PERCH_FANS[i] ?? 0;
      const fan = right ? -fanBy : fanBy;
      const fanned: Leaf = { ...leaf, yaw: leaf.yaw + fan };
      const roll =
        Math.sign(rollToward(simLeafDirection(fanned, root, growth), VIEWER)) *
        (PERCH_ROLLS[i] ?? 0);
      simLeafMatrix(fanned, root, parts.leaves[part], roll, matrix);
      const up = new THREE.Vector3().setFromMatrixColumn(matrix, 1).normalize();
      const at = new THREE.Vector3()
        .setFromMatrixPosition(matrix)
        .addScaledVector(up, -(PERCH_DROPS[i] ?? 0) * bl);
      matrix.setPosition(at);
      // Tip down about the blade's crosswise axis through its middle: turning the midrib about
      // (midrib x up) by a positive angle would lift it.
      const midrib = new THREE.Vector3().setFromMatrixColumn(matrix, 0).normalize();
      const across = new THREE.Vector3().crossVectors(midrib, up).normalize();
      const middle = new THREE.Vector3(0.5, 0, 0).applyMatrix4(matrix);
      matrix
        .premultiply(new THREE.Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z))
        .premultiply(new THREE.Matrix4().makeRotationAxis(across, -(PERCH_PITCHES[i] ?? 0)))
        .premultiply(new THREE.Matrix4().makeTranslation(middle.x, middle.y, middle.z));
    } else {
      // The others turn toward the viewer, but never so far that their blade cuts the wood.
      const facing = rollToward(simLeafDirection(leaf, root, growth), VIEWER) * FACE_VIEWER;
      const wanted =
        Math.min(Math.max(facing, -FACE_VIEWER_MAX), FACE_VIEWER_MAX) +
        (LEAF_ROLLS[i % LEAF_ROLLS.length] as number);
      let best = Number.NEGATIVE_INFINITY;
      for (const turn of ROLL_TRIES) {
        const candidate = simLeafMatrix(leaf, root, parts.leaves[part], wanted + turn, scratch);
        const clear = bladeClearance(candidate, parts.leaves[part].width, wood);
        if (clear > best + 1e-9) {
          best = clear;
          matrix.copy(candidate);
        }
        if (clear > 0) break;
      }
    }
    leaves.push({
      part,
      matrix,
      length: leaf.length,
      sway: perch ? PERCH_SWAY : 1,
      phase: hash(i) * TAU,
      tint: leafTint(i),
    });
  });

  FILL_LEAVES.forEach((fill, j) => {
    const i = decor.plant.leaves.length + j;
    const ratio = fill.width / fill.length;
    const part = fill.young ? 'leaf.d' : matureLeafFor(parts, ratio);
    const base = new THREE.Vector3(...fill.base).applyMatrix4(plant);
    const direction = directionOf(fill.yaw, fill.pitch, new THREE.Vector3());
    const roll = rollToward(direction, VIEWER) * FILL_FACE_VIEWER + fill.roll;
    leaves.push({
      part,
      matrix: bladeMatrix(
        base,
        direction,
        roll,
        fill.length * bl,
        ratio / parts.leaves[part].width,
        new THREE.Matrix4(),
      ),
      length: fill.length * bl,
      sway: 1,
      phase: hash(i) * TAU,
      tint: fill.young ? YOUNG_TINT.clone() : leafTint(i),
    });
  });

  const paths = parts.rhizome.paths.map((path, r) =>
    path.map((p, k) =>
      settle(new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(plant), parts.rhizome.sand[r]?.[k] ?? 0),
    ),
  );
  const rhizome = paths.flatMap((path) =>
    path.slice(1).map((p, k) => new THREE.Line3(path[k] as THREE.Vector3, p)),
  );
  const runs: Scar[][] = parts.rhizome.scars.map((run, r) => {
    const path = paths[r] ?? [];
    let length = 0;
    for (let k = 1; k < path.length; k++)
      length += path[k]?.distanceTo(path[k - 1] as THREE.Vector3) ?? 0;
    const lines = path.slice(1).map((p, k) => new THREE.Line3(path[k] as THREE.Vector3, p));
    const model = parts.rhizome.paths[r] ?? [];
    const sand = parts.rhizome.sand[r] ?? [];
    return run.map((scar) => {
      // Settled as much as the point of its run's middle line nearest it.
      let nearest = 0;
      model.forEach((p, k) => {
        const q = model[nearest] as Readonly<Vec3>;
        const d = (p.x - scar.at.x) ** 2 + (p.y - scar.at.y) ** 2 + (p.z - scar.at.z) ** 2;
        if (d < (q.x - scar.at.x) ** 2 + (q.y - scar.at.y) ** 2 + (q.z - scar.at.z) ** 2)
          nearest = k;
      });
      const onSand = sand[nearest] ?? 0;
      const at = settle(
        new THREE.Vector3(scar.at.x, scar.at.y, scar.at.z).applyMatrix4(plant),
        onSand,
      );
      let middle = at;
      let along: THREE.Line3 | null = null;
      for (const line of lines) {
        const closest = line.closestPointToPoint(at, true, new THREE.Vector3());
        if (closest.distanceTo(at) < middle.distanceTo(at) || middle === at) {
          middle = closest;
          along = line;
        }
      }
      const leave = new THREE.Vector3(scar.leave.x, scar.leave.y, scar.leave.z).transformDirection(
        plant,
      );
      // Out from the middle line. On the sand, the way its leaf leaves, less the part along the
      // rhizome: there it lies half buried and its leaves grow from its upper side. A growing
      // tip's newest scar sits on the middle line itself, its sheath wrapping the bud, so its
      // petiole may set off either way (otherOut).
      const out = at.clone().sub(middle);
      const leaving = leave.clone();
      if (along) {
        const tangent = along.delta(new THREE.Vector3()).normalize();
        leaving.addScaledVector(tangent, -leaving.dot(tangent)).normalize();
      }
      const onMiddle = out.length() < SCAR_ON_MIDDLE * parts.rhizome.radius * bl;
      if (onSand > 0.5) out.copy(leaving);
      return {
        at,
        leave,
        out: out.normalize(),
        ...(onMiddle && onSand <= 0.5 ? { otherOut: leaving } : {}),
        along: scar.along,
        run: r,
        reach: scar.along * length,
      };
    });
  });
  const scars = runs.flat();
  const boot = PETIOLE_BOOT * parts.rhizome.radius * bl;
  const crowd: Crowd = {
    wood,
    rhizome,
    rhizomeRadius: parts.rhizome.radius * bl,
    blades: [],
    stems: [],
  };
  const bladeOf = (leaf: LeafPlacement) => ({
    inverse: leaf.matrix.clone().invert(),
    length: leaf.length,
    width: parts.leaves[leaf.part].width,
  });
  const blades = crowd.blades as { inverse: THREE.Matrix4; length: number; width: number }[];
  blades.push(...leaves.map(bladeOf));
  const shapeFrom = (scar: Scar, leaf: LeafPlacement): StemShape => {
    const r = stubRadius(leaf, parts.leaves[leaf.part]);
    const stub = stubEnd(leaf, parts.leaves[leaf.part]);
    // A short petiole sets off further aside, so its bend spreads along it instead of curling
    // into a hook at its blade.
    const short = scar.at.distanceTo(stub.end) < PETIOLE_SHORT * bl;
    const into = (out: THREE.Vector3) =>
      stemInto(
        scar.at.clone(),
        out,
        stub,
        Math.max(boot, r),
        r,
        PERCH_PARTS.includes(leaf.part) ? PERCH_PETIOLE_RISE : PETIOLE_MIN_RISE,
        short ? PETIOLE_SHORT_SET_OFF : PETIOLE_SET_OFF,
      );
    const shape = into(scar.out);
    if (!scar.otherOut) return shape;
    // Whichever way round bends it less.
    const other = into(scar.otherOut);
    return other.turn < shape.turn ? other : shape;
  };

  // The newest scar of every run goes to the nearest leaf it suits (a short petiole that neither
  // hooks round nor runs through anything), so no growing tip is left bare: a bare tip reads as a
  // worm's head.
  const given = new Map<number, Scar>();
  for (const run of runs) {
    const newest = run.reduce<Scar | null>((a, s) => (!a || s.along > a.along ? s : a), null);
    if (!newest) continue;
    let best = -1;
    let nearest = PETIOLE_REACH * bl;
    leaves.forEach((leaf, i) => {
      if (given.has(i)) return;
      const shape = shapeFrom(newest, leaf);
      const span = shape.stem.points[0].distanceTo(shape.stem.points[3]);
      if (span >= nearest || shape.turn > PETIOLE_GIVEN_TURN) return;
      if (shape.tightest < PETIOLE_MIN_BEND * bl) return;
      const { blocked, clashes } = crowding(shape.stem, i, crowd, bl);
      if (blocked || clashes) return;
      nearest = span;
      best = i;
    });
    if (best >= 0) given.set(best, newest);
  }
  const claimed = new Set<Scar>(given.values());

  // True when a stem, past its sheath, keeps outside the rhizome: a bud's petiole runs along the
  // bud it grows from, and would otherwise sink into it.
  const clearOfRhizome = (stem: Stem): boolean =>
    BUD_STEM_PROBES.every((t) => {
      bezier(stem, t, probe);
      // Its middle line clear of the rhizome; past the sheath, all of it.
      const reach = crowd.rhizomeRadius + (t < 0.4 ? 0 : stem.radiusEnd);
      return rhizome.every(
        (line) => line.closestPointToPoint(probe, true, segmentPoint).distanceTo(probe) >= reach,
      );
    });
  const budLeaf: LeafPlacement = {
    part: 'leaf.d',
    matrix: new THREE.Matrix4(),
    length: BUD_LEAF_LENGTH * bl,
    sway: 1,
    phase: 0,
    tint: YOUNG_TINT,
  };

  // A young leaf at every growing tip no leaf has taken.
  for (const r of BUD_LEAF_RUNS) {
    const run = runs[r] ?? [];
    const path = paths[r] ?? [];
    const newest = run.reduce<Scar | null>((a, s) => (!a || s.along > a.along ? s : a), null);
    const last = path[path.length - 1];
    const before = path[path.length - 2];
    if (!newest || claimed.has(newest) || !last || !before) continue;
    const tip = new THREE.Vector3().subVectors(last, before).normalize();
    // Up past the tip's heading, turned toward the viewer, clear of the wood and inside the
    // plant's obstacle, where the fish never swims: rising more steeply, or turned further about
    // its midrib, where it must; none at all where nothing will do.
    const matrix = new THREE.Matrix4();
    let found = false;
    search: for (const [rise, out] of BUD_LEAF_OUTS.flatMap((o) =>
      BUD_LEAF_RISES.map((r) => [r, o] as const),
    )) {
      const direction = tip.clone().addScaledVector(UP, rise).normalize();
      const base = newest.at.clone().addScaledVector(direction, out * bl);
      const facing = rollToward(direction, VIEWER) * FILL_FACE_VIEWER;
      for (const turn of ROLL_TRIES) {
        bladeMatrix(base, direction, facing + turn, BUD_LEAF_LENGTH * bl, 1, matrix);
        const width = parts.leaves['leaf.d'].width;
        if (
          bladeClearance(matrix, width, wood) > 0 &&
          insidePlant(decor, matrix, width) &&
          clearOfRhizome(shapeFrom(newest, { ...budLeaf, matrix }).stem)
        ) {
          found = true;
          break search;
        }
      }
    }
    if (!found) continue;
    const i = leaves.length;
    const placed: LeafPlacement = {
      part: 'leaf.d',
      matrix,
      length: BUD_LEAF_LENGTH * bl,
      sway: 1,
      phase: hash(i) * TAU,
      tint: YOUNG_TINT.clone(),
    };
    leaves.push(placed);
    blades.push(bladeOf(placed));
    given.set(i, newest);
    claimed.add(newest);
  }
  const taken = new Set<Scar>(claimed);
  // Two petioles from one spot read as a single forked stalk, and many from a few close
  // scars as a bouquet.
  const apart = PETIOLE_APART * parts.rhizome.radius * bl;
  const gap = PETIOLE_GAP * parts.rhizome.radius * bl;

  // Each petiole starts on the free leaf scar that gives it the cheapest shape (scarCost): one
  // leaf to a scar. Scars too close to another petiole's start, from which it would curl tighter
  // than PETIOLE_MIN_BEND, or run longer than PETIOLE_MAX_PER_BLADE, only when no other will do.
  const stems: Stem[] = [];
  leaves.forEach((leaf, i) => {
    let scar = given.get(i) ?? null;
    let shape = scar ? shapeFrom(scar, leaf) : null;
    if (!scar) {
      let bestCost = Number.POSITIVE_INFINITY;
      const perchLeaf = PERCH_PARTS.includes(leaf.part);
      for (const pass of [apart, 0]) {
        for (const candidate of scars) {
          if (taken.has(candidate) || crowded(candidate, taken, pass)) continue;
          const candidateShape = shapeFrom(candidate, leaf);
          if (pass && candidateShape.tightest < PETIOLE_MIN_BEND * bl) continue;
          if (pass && stemLength(candidateShape.stem) > PETIOLE_MAX_PER_BLADE * leaf.length)
            continue;
          const [from, , , to] = candidateShape.stem.points;
          const climb = (to.y - from.y) / Math.max(from.distanceTo(to), 1e-9);
          const cost =
            scarCost(candidateShape, candidate, i, crowd, bl) *
            (crowded(candidate, taken, gap) ? PETIOLE_CROWDED : 1) *
            (perchLeaf ? 1 + PERCH_PETIOLE_LEVEL * Math.max(0, PERCH_PETIOLE_CLIMB - climb) : 1);
          if (cost < bestCost) {
            bestCost = cost;
            scar = candidate;
            shape = candidateShape;
          }
        }
        if (scar) break;
      }
      if (!scar || !shape) throw new Error('BettaByte: the decor model has too few leaf scars');
      taken.add(scar);
    }
    const stem = (shape as StemShape).stem;
    // The sheath is a collar round the rhizome, never a long horn on a long petiole.
    const sheath = Math.min(
      PETIOLE_SHEATH,
      (PETIOLE_SHEATH_MAX * parts.rhizome.radius * bl) / stemLength(stem),
    );
    const placed = { ...stem, sheath };
    stems.push(placed);
    for (const t of STEM_PROBES) {
      crowd.stems.push({
        point: bezier(placed, t, new THREE.Vector3()),
        radius: stemRadiusAt(placed, t),
        t,
      });
    }
  });

  // The hammock: the leaf hangs below the cup on a short stem.
  const { mount, leaf: hammockLeaf } = decor.hammock;
  const hammockPart = parts.leaves['leaf.hammock'];
  const hammockMatrix = simLeafMatrix(
    hammockLeaf,
    mount,
    hammockPart,
    -Math.sign(rollToward(simLeafDirection(hammockLeaf, mount, growth), VIEWER)) * HAMMOCK_ROLL,
    new THREE.Matrix4(),
  );
  const hammockMidrib = new THREE.Vector3().setFromMatrixColumn(hammockMatrix, 0).normalize();
  hammockMatrix.setPosition(
    new THREE.Vector3()
      .setFromMatrixPosition(hammockMatrix)
      .addScaledVector(hammockMidrib, HAMMOCK_SHIFT * bl),
  );
  const hammock: LeafPlacement = {
    part: 'leaf.hammock',
    matrix: hammockMatrix,
    length: hammockLeaf.length,
    sway: HAMMOCK_SWAY,
    phase: hash(99) * TAU,
    tint: new THREE.Color(1, 1, 1),
  };
  leaves.push(hammock);
  const cup = new THREE.Matrix4()
    .makeScale(bl, bl, bl)
    .setPosition(bounds.halfWidth, mount.y, mount.z);
  const anchor = new THREE.Vector3(
    parts.cupStemAnchor.x,
    parts.cupStemAnchor.y,
    parts.cupStemAnchor.z,
  ).applyMatrix4(cup);
  stems.push(
    stemInto(
      anchor,
      new THREE.Vector3(0, -1, 0),
      stubEnd(hammock, hammockPart),
      parts.cupStemRadius * bl,
      stubRadius(hammock, hammockPart),
    ).stem,
  );

  return { leaves, plant, settle, rhizome: paths, stems, cup };
}

/**
 * Stems sample their curve this often, and are this many sides round. Half the rings crowd toward
 * both ends (t = (1 - cos(pi u)) / 2), so a petiole's sheath stays round, not a cone, and its last
 * stretch runs straight into the stub; the other half go where it bends (STEM_BEND_SHARE), so a
 * tight bend is drawn round, not as a corner.
 */
const STEM_SEGMENTS = 14;
const STEM_SIDES = 8;
const STEM_BEND_SHARE = 0.5;
const STEM_SPACING_SAMPLES = 48;
/** How far behind a stem's start its closing cone reaches, in start radii. */
const STEM_CAP = 0.5;
/** Where stems take their colour in the leaf atlas (glTF UVs, see the spec). */
const STEM_U = [0.02, 0.48] as const;
const STEM_V = [0.964, 0.994] as const;

const tangent = new THREE.Vector3();
const normal = new THREE.Vector3();
const binormal = new THREE.Vector3();
const centre = new THREE.Vector3();
const ring = new THREE.Vector3();

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

function bezier(stem: Stem, t: number, out: THREE.Vector3): THREE.Vector3 {
  const [a, b, c, d] = stem.points;
  const s = 1 - t;
  return out
    .copy(a)
    .multiplyScalar(s * s * s)
    .addScaledVector(b, 3 * s * s * t)
    .addScaledVector(c, 3 * s * t * t)
    .addScaledVector(d, t * t * t);
}

function bezierTangent(stem: Stem, t: number, out: THREE.Vector3): THREE.Vector3 {
  const [a, b, c, d] = stem.points;
  const s = 1 - t;
  out
    .subVectors(b, a)
    .multiplyScalar(3 * s * s)
    .addScaledVector(point.subVectors(c, b), 6 * s * t)
    .addScaledVector(point.subVectors(d, c), 3 * t * t);
  if (out.lengthSq() < 1e-12) out.subVectors(d, a);
  return out.normalize();
}

/** About how long a stem is (sim units): its curve sampled as a polyline. */
function stemLength(stem: Stem): number {
  let length = 0;
  bezier(stem, 0, centre);
  for (let i = 1; i <= STEM_SEGMENTS; i++) {
    bezier(stem, i / STEM_SEGMENTS, ring);
    length += ring.distanceTo(centre);
    centre.copy(ring);
  }
  return length;
}

/** The Bezier t of each of a stem's rings (STEM_SEGMENTS + 1, from 0 to 1). */
function ringSpacing(stem: Stem): number[] {
  // Running total, along the curve, of how far it has turned.
  const bent = [0];
  bezierTangent(stem, 0, normal);
  for (let k = 1; k <= STEM_SPACING_SAMPLES; k++) {
    bezierTangent(stem, k / STEM_SPACING_SAMPLES, tangent);
    bent.push((bent[k - 1] as number) + Math.acos(Math.min(Math.max(tangent.dot(normal), -1), 1)));
    normal.copy(tangent);
  }
  const total = bent[STEM_SPACING_SAMPLES] as number;
  // The share of the rings due before `t`: half by the end-crowding spacing, half by the turning.
  const measure = (t: number) => {
    const ends = Math.acos(1 - 2 * t) / Math.PI;
    if (total < 1e-6) return ends;
    const f = t * STEM_SPACING_SAMPLES;
    const k = Math.min(Math.floor(f), STEM_SPACING_SAMPLES - 1);
    const turned = (bent[k] as number) + ((bent[k + 1] as number) - (bent[k] as number)) * (f - k);
    return (1 - STEM_BEND_SHARE) * ends + (STEM_BEND_SHARE * turned) / total;
  };
  const spacing = [0];
  for (let i = 1; i < STEM_SEGMENTS; i++) {
    // The measure only grows with t: halve the interval until it lands on i / STEM_SEGMENTS.
    let lo = spacing[i - 1] as number;
    let hi = 1;
    for (let n = 0; n < 30; n++) {
      const mid = (lo + hi) / 2;
      if (measure(mid) < i / STEM_SEGMENTS) lo = mid;
      else hi = mid;
    }
    spacing.push((lo + hi) / 2);
  }
  spacing.push(1);
  return spacing;
}

/** Every stem as one indexed geometry: position, normal and uv, like the model's parts. */
export function stemGeometry(stems: readonly Stem[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const row = STEM_SIDES + 1;
  for (const stem of stems) {
    const first = positions.length / 3;
    const spacing = ringSpacing(stem);
    for (let i = 0; i <= STEM_SEGMENTS; i++) {
      const t = spacing[i] as number;
      bezier(stem, t, centre);
      bezierTangent(stem, t, tangent);
      if (i === 0) {
        // Any normal to start with; then carried along so the tube never twists.
        normal.set(0, 1, 0).cross(tangent);
        if (normal.lengthSq() < 1e-8) normal.set(1, 0, 0).cross(tangent);
      } else {
        normal.addScaledVector(tangent, -normal.dot(tangent));
      }
      normal.normalize();
      binormal.crossVectors(tangent, normal);
      const narrow = stem.sheath ? 1 - smoothstep(0, stem.sheath, t) : 1 - t;
      const radius = stem.radiusEnd + (stem.radiusStart - stem.radiusEnd) * narrow;
      for (let k = 0; k <= STEM_SIDES; k++) {
        const angle = (k / STEM_SIDES) * TAU;
        ring
          .copy(normal)
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(binormal, Math.sin(angle));
        positions.push(
          centre.x + ring.x * radius,
          centre.y + ring.y * radius,
          centre.z + ring.z * radius,
        );
        normals.push(ring.x, ring.y, ring.z);
        uvs.push(
          STEM_U[0] + (STEM_U[1] - STEM_U[0]) * t,
          STEM_V[0] + ((STEM_V[1] - STEM_V[0]) * k) / STEM_SIDES,
        );
      }
    }
    for (let i = 0; i < STEM_SEGMENTS; i++) {
      for (let k = 0; k < STEM_SIDES; k++) {
        const a = first + i * row + k;
        indices.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
      }
    }
    // A cone closing the start, a little back inside the rhizome: an open tube end shows as a
    // hole from inside (only front faces are drawn).
    bezier(stem, 0, centre);
    bezierTangent(stem, 0, tangent);
    const apex = positions.length / 3;
    centre.addScaledVector(tangent, -STEM_CAP * stem.radiusStart);
    positions.push(centre.x, centre.y, centre.z);
    normals.push(-tangent.x, -tangent.y, -tangent.z);
    uvs.push(STEM_U[0], (STEM_V[0] + STEM_V[1]) / 2);
    for (let k = 0; k < STEM_SIDES; k++) indices.push(apex, first + k + 1, first + k);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}
