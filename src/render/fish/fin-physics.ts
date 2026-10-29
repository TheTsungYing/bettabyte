import { TAU, wrapAngle } from '../../sim/math';

/**
 * A small physical model of the long fins. Each fin is a few control rays; each ray is a chain
 * of RAY_NODES nodes from its root on the body (fixed) to the rim, simulated in the fish's own
 * frame (model space: head +x, back +y, the fish's right +z, 1 unit = 1 BL). Every segment
 * springs back toward its rest direction, the root segment hardest, so loads bend a ray into a
 * curve that grows toward the rim. Loads: water drag against the flow streaming past the
 * swimming fish, a little gravity (fins are nearly as dense as water), and the fictitious forces
 * of the accelerating, turning body. Segments keep their length, so a streaming ray swings back
 * instead of stretching. The deform shader moves each fin vertex by its rays' node offsets.
 */

/** Nodes per ray, root included. */
export const RAY_NODES = 4;
/** Free nodes per ray; the deform shader's cubic along a ray assumes three. */
export const RAY_FREE_NODES = RAY_NODES - 1;

/** Frames longer than this (s) are integrated as this long. */
export const FIN_PHYSICS_MAX_STEP_SEC = 0.1;
/** After a gap longer than this (s), e.g. a paused wallpaper, the fins start again settled. */
export const FIN_PHYSICS_RESET_SEC = 1;
/** Integration substep (s): well inside the stability limit of the stiffest ray the panel allows. */
const SUBSTEP_SEC = 1 / 240;
/** Starting over, the fins first settle this long (s) under the current flow, unseen. */
const SETTLE_SEC = 2;

/**
 * What a fin weighs in water, as an acceleration (BL/s²): the membrane is only a little denser
 * than water, so its rays sag a little at rest instead of hanging limp.
 */
const GRAVITY = 8;
/**
 * Water drag, along the membrane and across it, grows as the relative speed to the power 1.5
 * (BL/s² at 1 BL/s): between the linear drag of a slow flow and the quadratic one of a fast
 * flow, so a cruise already streams the fins back while a burst does not flatten them.
 */
const DRAG_ALONG = 10;
const DRAG_ACROSS = 5;
/**
 * A swimming fish's fins stream back already at a cruise: on top of the drag, the flow lays
 * them back with this push (BL/s²) at full, reached quickly: half of it when the water passes
 * them this fast (BL/s), nearly all at a burst. Along the fin's plane, so it shows side-on.
 */
const STREAM = 22;
const STREAM_HALF = 0.35;
/**
 * The water right around a swimming fish is dragged along with it: this share of the body's
 * velocity, catching up over this long (s). So a fish that stops dead has its fins carried on
 * by its own wake, as a real one does.
 */
const WAKE_SHARE = 0.5;
const WAKE_SEC = 0.4;
/**
 * The fins hang behind the pivot, where the tail swings wide, so they feel the turn's pull
 * toward its centre this many times over: they swing out of the turn. Of a rigid body's other
 * spin forces only Coriolis is kept: the body bends to follow its path rather than pivoting
 * as a stick, so the Euler and centrifugal pulls on its far end never really happen.
 */
const TURN_PULL = 1.5;
/**
 * Each fin's root rides on the body as it curls into a turn and straightens out of it, and the
 * water drags the fin against that sideways motion: out while the tail curls into the turn,
 * then the other way, a counter-swing, while it straightens. The roots' motion is followed
 * this smoothly (Hz); the fins feel this share of its speed (the membrane moves some water
 * with it), counted up to this much (BL/s).
 */
const ROOT_HZ = 3;
const ROOT_SHARE = 0.6;
const MAX_ROOT_SPEED = 3;
/**
 * Turning, the fins far behind the pivot sweep through the water faster, so they stream back
 * further: as if the flow were this share of their sweep speed (spin times distance) faster.
 * Back along the fin's plane only, so it shows from the side.
 */
const TURN_STREAM = 0.35;
/** Asleep, the fins' muscles let go: their stiffness falls by this share at full slack. */
const SLACK_SOFTEN = 0.45;
/**
 * Bending gets stiffer past these angles (rad), in the fin's plane and out of it, up to this
 * many times: a streaming fin keeps most of its spread instead of folding into pleats, and a
 * turn swings it out a little, never round the body. Out of its plane a fin is also this much
 * stiffer to begin with.
 */
const BEND_SOFT = 0.25;
const SWING_SOFT = 0.45;
const SWING_STIFFNESS = 1;
const MAX_STIFFEN = 6;
/**
 * Slow, uneven currents in the tank keep the rims moving at rest: two pushes (BL/s²) at these
 * frequencies (Hz), across each ray in the fin's plane, each ray this far (rad) out of phase
 * with the one before; and a weaker push across the membrane.
 */
const CURRENT = 0.6;
const CURRENT_HZ = [0.27, 0.43] as const;
const CURRENT_SECOND = 0.6;
const CURRENT_ACROSS = 0.5;
const CURRENT_SPREAD = 0.4;
/** Swimming, the fish's own flow drowns the tank's currents: half of them at this speed (BL/s). */
const CURRENT_HALF_SPEED = 0.6;
/**
 * Swimming, the flow and the tail beat make the fins flutter at the beat: a push (BL/s² per BL/s
 * of flow at a full tail beat, flow counted up to this much) that grows toward the rim, runs
 * back along the body as the body wave does (rad per BL) and out along each ray (rad per node).
 * A membrane cannot follow a quick beat: above this tail frequency (Hz) the push fades, so a
 * burst's fast beat adds no shiver.
 */
const FLUTTER = 6;
const FLUTTER_MAX_FLOW = 1.5;
const FLUTTER_WAVE = TAU * 0.8;
const FLUTTER_OUT = 0.9;
const FLUTTER_CORNER_HZ = 1.6;
/** Root segment, middle, rim: the root is held hardest, so a ray bends rather than pivots. */
const SEGMENT_STIFFNESS = [3, 1.7, 1] as const;
/**
 * A ray this long (BL) swings at the panel's frequency; shorter rays are quicker, as a short
 * cantilever is, within these bounds.
 */
const REFERENCE_LENGTH = 0.45;
const MIN_RATE = 0.7;
const MAX_RATE = 3;
/** The body's motion is smoothed this much (Hz) before the fins feel it: the sim steps at 10 Hz. */
const INPUT_HZ = 3.5;
/** Faster than these is a glitch or a teleport, not swimming (BL/s, BL/s², rad/s, rad/s²). */
const MAX_SPEED = 8;
const MAX_ACCEL = 25;
const MAX_SPIN = 8;
const MAX_SPIN_ACCEL = 30;

/** The fins' control rays at rest, read from the model (see model.ts `rigFin`). */
export interface FinRayRest {
  readonly rays: number;
  /** Rest positions, RAY_NODES vec3 per ray, root first. */
  readonly nodes: Float32Array;
  /** Each ray's membrane normal (either side), vec3 per ray. */
  readonly normals: Float32Array;
  /**
   * How pliant each ray is, 1 as designed: a more pliant ray swings further and later (its
   * stiffness divides by this), so long fins trail and settle after short ones.
   */
  readonly flex: Float32Array;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** The body's motion this frame, in the fish's frame. */
export interface FinDrive {
  /** The fish's velocity through the water (BL/s). */
  readonly velocity: Readonly<Vec3>;
  /** Angular velocity (rad/s). */
  readonly spin: Readonly<Vec3>;
  /** Unit vector toward the tank floor. */
  readonly down: Readonly<Vec3>;
  /** Natural frequency (Hz) of a REFERENCE_LENGTH ray, and the damping ratio. */
  hz: number;
  damping: number;
  /** The body wave's phase (rad) and amplitude (0-1). */
  tailPhase: number;
  tailAmplitude: number;
  /** Strength of the currents and the flutter: 1 as designed, 0 still. */
  liveliness: number;
  /** 0-1: how far the fish has let its fins go slack (asleep). */
  slack: number;
  /**
   * Per ray: where its root has been carried sideways (model z, BL) by the body's turn, without
   * the tail beat. Zero when the body is straight.
   */
  readonly rootShift: Float32Array;
}

export interface FinPhysics {
  readonly rest: FinRayRest;
  /** Node positions and velocities, RAY_FREE_NODES vec3 per ray (the roots never move). */
  readonly position: Float32Array;
  readonly velocity: Float32Array;
  /**
   * Node offsets from rest, laid out as the shader's vec4 array: RAY_FREE_NODES per ray, xyz
   * used. Written by every step.
   */
  readonly offsets: Float32Array;
  /** Smoothed body velocity (BL/s) and its rate, angular velocity and its rate, the wake. */
  readonly flow: Vec3;
  readonly flowRate: Vec3;
  readonly spin: Vec3;
  readonly spinRate: Vec3;
  readonly wake: Vec3;
  /** Per ray: the followed sideways position of its root and that position's rate. */
  readonly root: Float32Array;
  readonly rootRate: Float32Array;
  /** False until the first step, and again after a reset: then the fins settle first. */
  primed: boolean;
  /** Time (s) the currents have run, the tail phase the last step ended at, its rate (Hz). */
  time: number;
  tailPhase: number;
  tailHz: number;
  /** Per ray, its frequency relative to the panel's; per segment, rest vector and length. */
  readonly rate: Float32Array;
  /** Per ray: the in-plane direction across it (vec3), and its flutter's phase offset (rad). */
  readonly side: Float32Array;
  readonly phase: Float32Array;
  readonly segment: Float32Array;
  readonly length: Float32Array;
}

export function createFinPhysics(rest: FinRayRest): FinPhysics {
  const free = rest.rays * RAY_FREE_NODES;
  const rate = new Float32Array(rest.rays);
  const segment = new Float32Array(free * 3);
  const length = new Float32Array(free);
  const side = new Float32Array(rest.rays * 3);
  const phase = new Float32Array(rest.rays);
  for (let r = 0; r < rest.rays; r++) {
    const root = r * RAY_NODES * 3;
    const rim = root + (RAY_NODES - 1) * 3;
    const dx = (rest.nodes[rim] as number) - (rest.nodes[root] as number);
    const dy = (rest.nodes[rim + 1] as number) - (rest.nodes[root + 1] as number);
    const dz = (rest.nodes[rim + 2] as number) - (rest.nodes[root + 2] as number);
    const nx = rest.normals[r * 3] as number;
    const ny = rest.normals[r * 3 + 1] as number;
    const nz = rest.normals[r * 3 + 2] as number;
    const cx = ny * dz - nz * dy;
    const cy = nz * dx - nx * dz;
    const cz = nx * dy - ny * dx;
    const c = Math.hypot(cx, cy, cz) || 1;
    side.set([cx / c, cy / c, cz / c], r * 3);
    // Rims further back beat later, as the body wave reaches them later.
    phase[r] = FLUTTER_WAVE * (rest.nodes[rim] as number);
    let total = 0;
    for (let j = 1; j < RAY_NODES; j++) {
      const a = (r * RAY_NODES + j - 1) * 3;
      const s = r * RAY_FREE_NODES + j - 1;
      for (let c = 0; c < 3; c++) {
        segment[s * 3 + c] = (rest.nodes[a + 3 + c] as number) - (rest.nodes[a + c] as number);
      }
      const l = Math.hypot(
        segment[s * 3] as number,
        segment[s * 3 + 1] as number,
        segment[s * 3 + 2] as number,
      );
      length[s] = l;
      total += l;
    }
    const ratio = total > 1e-6 ? REFERENCE_LENGTH / total : MAX_RATE;
    const flex = Math.max(rest.flex[r] ?? 1, 0.05);
    rate[r] = Math.min(Math.max(ratio, MIN_RATE), MAX_RATE) / Math.sqrt(flex);
  }
  return resetFinPhysics({
    rest,
    position: new Float32Array(free * 3),
    velocity: new Float32Array(free * 3),
    offsets: new Float32Array(Math.max(free, 1) * 4),
    flow: { x: 0, y: 0, z: 0 },
    flowRate: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    spinRate: { x: 0, y: 0, z: 0 },
    wake: { x: 0, y: 0, z: 0 },
    root: new Float32Array(rest.rays),
    rootRate: new Float32Array(rest.rays),
    primed: false,
    time: 0,
    tailPhase: 0,
    tailHz: 0,
    rate,
    side,
    phase,
    segment,
    length,
  });
}

const zero = (v: Vec3) => {
  v.x = 0;
  v.y = 0;
  v.z = 0;
};

/** Puts every ray back at rest; the next step settles them under the flow it is given. */
export function resetFinPhysics(physics: FinPhysics): FinPhysics {
  const { rest, position, velocity, offsets } = physics;
  for (let r = 0; r < rest.rays; r++) {
    for (let j = 1; j < RAY_NODES; j++) {
      const s = (r * RAY_FREE_NODES + j - 1) * 3;
      const n = (r * RAY_NODES + j) * 3;
      position[s] = rest.nodes[n] as number;
      position[s + 1] = rest.nodes[n + 1] as number;
      position[s + 2] = rest.nodes[n + 2] as number;
    }
  }
  velocity.fill(0);
  offsets.fill(0);
  zero(physics.flow);
  zero(physics.flowRate);
  zero(physics.spin);
  zero(physics.spinRate);
  zero(physics.wake);
  physics.root.fill(0);
  physics.rootRate.fill(0);
  physics.primed = false;
  physics.time = 0;
  physics.tailHz = 0;
  return physics;
}

const clampMagnitude = (v: Vec3, max: number) => {
  const m = Math.hypot(v.x, v.y, v.z);
  if (m > max) {
    const k = max / m;
    v.x *= k;
    v.y *= k;
    v.z *= k;
  }
};

const target: Vec3 = { x: 0, y: 0, z: 0 };
const targetSpin: Vec3 = { x: 0, y: 0, z: 0 };
const accel: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Critically damped second-order follow of `goal`: the output's rate (an acceleration) stays
 * continuous although the sim's velocities step every tick.
 */
function follow(value: Vec3, rate: Vec3, goal: Readonly<Vec3>, h: number, maxRate: number) {
  const omega = TAU * INPUT_HZ;
  const k = omega * omega;
  const c = 1 + 2 * omega * h;
  rate.x = (rate.x + k * (goal.x - value.x) * h) / c;
  rate.y = (rate.y + k * (goal.y - value.y) * h) / c;
  rate.z = (rate.z + k * (goal.z - value.z) * h) / c;
  clampMagnitude(rate, maxRate);
  value.x += rate.x * h;
  value.y += rate.y * h;
  value.z += rate.z * h;
}

/** Advances the fins by one frame of `dtSec`. */
export function stepFinPhysics(physics: FinPhysics, drive: FinDrive, dtSec: number): FinPhysics {
  // Negated so a NaN gap resets too; the gap itself is not played out.
  const gap = !(dtSec <= FIN_PHYSICS_RESET_SEC);
  if (gap) resetFinPhysics(physics);
  target.x = drive.velocity.x;
  target.y = drive.velocity.y;
  target.z = drive.velocity.z;
  clampMagnitude(target, MAX_SPEED);
  targetSpin.x = drive.spin.x;
  targetSpin.y = drive.spin.y;
  targetSpin.z = drive.spin.z;
  clampMagnitude(targetSpin, MAX_SPIN);
  if (!physics.primed) {
    // Start from the fins' resting shape under this flow, not from the model's pose.
    Object.assign(physics.flow, target);
    Object.assign(physics.spin, targetSpin);
    Object.assign(physics.wake, target);
    physics.tailPhase = drive.tailPhase;
    for (let r = 0; r < physics.rest.rays; r++) physics.root[r] = drive.rootShift[r] ?? 0;
    physics.primed = true;
    const steps = Math.round(SETTLE_SEC / SUBSTEP_SEC);
    integrate(physics, drive, SUBSTEP_SEC, steps, Math.max(drive.damping, 1), false);
  }
  if (!gap && dtSec > 0) {
    const dt = Math.min(dtSec, FIN_PHYSICS_MAX_STEP_SEC);
    const steps = Math.ceil(dt / SUBSTEP_SEC);
    integrate(physics, drive, dt / steps, steps, drive.damping, true);
  }
  writeOffsets(physics);
  return physics;
}

function integrate(
  physics: FinPhysics,
  drive: FinDrive,
  h: number,
  steps: number,
  dampingRatio: number,
  moving: boolean,
): void {
  const { rest, position, velocity, rate, segment, length } = physics;
  const { flow, flowRate, spin, spinRate, wake, side, phase, root: rootZ, rootRate } = physics;
  const rootK = (TAU * ROOT_HZ) ** 2;
  const rootC = 2 * TAU * ROOT_HZ;
  const down = drive.down;
  const lively = Math.max(drive.liveliness, 0);
  // The tail phase is sampled once a frame; spread its advance over the substeps.
  const tailStart = physics.tailPhase;
  const tailStep = moving ? wrapAngle(drive.tailPhase - tailStart) / steps : 0;
  if (moving) {
    physics.tailPhase = drive.tailPhase;
    // The beat's frequency, smoothed over about a beat.
    const hz = Math.abs(tailStep) / (TAU * h);
    physics.tailHz += (hz - physics.tailHz) * (1 - Math.exp(-(h * steps) / 0.3));
  }
  const fade = physics.tailHz / FLUTTER_CORNER_HZ;
  const flutterGain = 1 / (1 + fade * fade);
  const omega =
    TAU *
    Math.max(drive.hz, 0.05) *
    Math.sqrt(1 - SLACK_SOFTEN * Math.min(Math.max(drive.slack, 0), 1));
  const damping = Math.max(dampingRatio, 0);
  const wakeStep = 1 - Math.exp(-h / WAKE_SEC);

  for (let step = 0; step < steps; step++) {
    if (moving) {
      physics.time += h;
      follow(flow, flowRate, target, h, MAX_ACCEL);
      follow(spin, spinRate, targetSpin, h, MAX_SPIN_ACCEL);
      wake.x += (flow.x - wake.x) * wakeStep;
      wake.y += (flow.y - wake.y) * wakeStep;
      wake.z += (flow.z - wake.z) * wakeStep;
    }
    // The body's acceleration in its own (turning) frame: dv/dt + spin x v. Turning at a steady
    // speed, that is the pull toward the turn's centre.
    accel.x = flowRate.x + TURN_PULL * (spin.y * flow.z - spin.z * flow.y);
    accel.y = flowRate.y + TURN_PULL * (spin.z * flow.x - spin.x * flow.z);
    accel.z = flowRate.z + TURN_PULL * (spin.x * flow.y - spin.y * flow.x);
    const wx = spin.x;
    const wy = spin.y;
    const wz = spin.z;
    // The water the fins move through: streaming past, less what the fish drags along.
    const fx = flow.x - WAKE_SHARE * wake.x;
    const fy = flow.y - WAKE_SHARE * wake.y;
    const fz = flow.z - WAKE_SHARE * wake.z;
    const passing = Math.max(fx, 0);
    const stream = (STREAM * passing * passing) / (passing * passing + STREAM_HALF * STREAM_HALF);
    const time = physics.time;
    const swim = Math.hypot(flow.x, flow.y, flow.z) / CURRENT_HALF_SPEED;
    const calm = lively / (1 + swim * swim);
    const flutter =
      lively *
      FLUTTER *
      Math.min(Math.hypot(flow.x, flow.y, flow.z), FLUTTER_MAX_FLOW) *
      Math.max(drive.tailAmplitude, 0) *
      flutterGain;
    const tail = tailStart + tailStep * (step + 1);

    for (let r = 0; r < rest.rays; r++) {
      const k0 = omega * (rate[r] as number);
      const nx = rest.normals[r * 3] as number;
      const ny = rest.normals[r * 3 + 1] as number;
      const nz = rest.normals[r * 3 + 2] as number;
      // The currents' and the flutter's push across this ray, in the fin's plane and out of it.
      const drift = r * CURRENT_SPREAD;
      const current =
        calm *
        CURRENT *
        (Math.sin(TAU * CURRENT_HZ[0] * time + drift) +
          CURRENT_SECOND * Math.sin(TAU * CURRENT_HZ[1] * time - 1.7 * drift));
      const billow = calm * CURRENT * CURRENT_ACROSS * Math.sin(TAU * CURRENT_HZ[1] * time + drift);
      const beat = tail + (phase[r] as number);
      // The root's sideways speed, from a critically damped follow of where the body carries
      // it: smooth although the sim turns in 10 Hz steps.
      if (moving) {
        const goal = drive.rootShift[r] ?? 0;
        const pull = rootK * (goal - (rootZ[r] as number)) - rootC * (rootRate[r] as number);
        rootRate[r] = (rootRate[r] as number) + pull * h;
        rootZ[r] = (rootZ[r] as number) + (rootRate[r] as number) * h;
      }
      const rootSpeed =
        ROOT_SHARE * Math.min(Math.max(rootRate[r] as number, -MAX_ROOT_SPEED), MAX_ROOT_SPEED);
      const sx = side[r * 3] as number;
      const sy = side[r * 3 + 1] as number;
      const sz = side[r * 3 + 2] as number;
      const root = r * RAY_NODES * 3;
      let px = rest.nodes[root] as number;
      let py = rest.nodes[root + 1] as number;
      let pz = rest.nodes[root + 2] as number;
      for (let j = 0; j < RAY_FREE_NODES; j++) {
        const s = r * RAY_FREE_NODES + j;
        const i = s * 3;
        const x = position[i] as number;
        const y = position[i + 1] as number;
        const z = position[i + 2] as number;
        let vx = velocity[i] as number;
        let vy = velocity[i + 1] as number;
        let vz = velocity[i + 2] as number;
        const kj = k0 * k0 * (SEGMENT_STIFFNESS[j] as number);
        // Each segment springs toward its rest direction from where its inner node is now,
        // harder the further it is bent, and harder out of the fin's plane.
        const l = length[s] as number;
        const ddx = px + (segment[i] as number) - x;
        const ddy = py + (segment[i + 1] as number) - y;
        const ddz = pz + (segment[i + 2] as number) - z;
        const dn = ddx * nx + ddy * ny + ddz * nz;
        const bend = Math.hypot(ddx - dn * nx, ddy - dn * ny, ddz - dn * nz) / (l * BEND_SOFT);
        const swing = Math.abs(dn) / (l * SWING_SOFT);
        const inPlane = kj * Math.min(1 + bend * bend, MAX_STIFFEN);
        const across = kj * SWING_STIFFNESS * Math.min(1 + swing * swing, MAX_STIFFEN) - inPlane;
        // The flutter grows toward the rim and travels out along the ray.
        const reach = (j + 1) / RAY_FREE_NODES;
        const push = current + flutter * reach * Math.sin(beat - FLUTTER_OUT * j);
        let ax = inPlane * ddx + across * dn * nx + GRAVITY * down.x - accel.x + push * sx;
        let ay = inPlane * ddy + across * dn * ny + GRAVITY * down.y - accel.y + push * sy;
        let az = inPlane * ddz + across * dn * nz + GRAVITY * down.z - accel.z + push * sz;
        ax += billow * nx;
        ay += billow * ny;
        az += billow * nz;
        // The streaming push, back along the fin's plane (-x less its part across the membrane).
        ax -= stream * (1 - nx * nx);
        ay += stream * nx * ny;
        az += stream * nx * nz;
        // Coriolis, for a node moving in the turning frame.
        ax -= 2 * (wy * vz - wz * vy);
        ay -= 2 * (wz * vx - wx * vz);
        az -= 2 * (wx * vy - wy * vx);
        // Drag against the water, stronger across the membrane than along it. Turning, the far
        // fins sweep through more water (back along x only); the root's sideways ride drags them
        // across.
        const ux = vx + fx + TURN_STREAM * Math.abs(wy) * Math.max(-x, 0);
        const uy = vy + fy;
        const uz = vz + fz + rootSpeed;
        // Drag grows as |u|^1.5: this times u.
        const speed = Math.sqrt(Math.hypot(ux, uy, uz));
        const dragAcross = (DRAG_ACROSS - DRAG_ALONG) * (ux * nx + uy * ny + uz * nz);
        ax -= speed * (DRAG_ALONG * ux + dragAcross * nx);
        ay -= speed * (DRAG_ALONG * uy + dragAcross * ny);
        az -= speed * (DRAG_ALONG * uz + dragAcross * nz);
        // Semi-implicit Euler, the damping taken implicitly so stiff rays stay stable.
        const friction = 1 / (1 + 2 * damping * Math.sqrt(inPlane + Math.max(across, 0)) * h);
        vx = (vx + ax * h) * friction;
        vy = (vy + ay * h) * friction;
        vz = (vz + az * h) * friction;
        // Then the segment is held at its length from the inner node.
        let qx = x + vx * h - px;
        let qy = y + vy * h - py;
        let qz = z + vz * h - pz;
        const q = Math.hypot(qx, qy, qz);
        if (q > 1e-9) {
          const k = l / q;
          qx *= k;
          qy *= k;
          qz *= k;
        }
        px += qx;
        py += qy;
        pz += qz;
        velocity[i] = (px - x) / h;
        velocity[i + 1] = (py - y) / h;
        velocity[i + 2] = (pz - z) / h;
        position[i] = px;
        position[i + 1] = py;
        position[i + 2] = pz;
      }
    }
  }
}

function writeOffsets(physics: FinPhysics): void {
  const { rest, position, offsets } = physics;
  for (let r = 0; r < rest.rays; r++) {
    for (let j = 1; j < RAY_NODES; j++) {
      const s = r * RAY_FREE_NODES + j - 1;
      const n = (r * RAY_NODES + j) * 3;
      offsets[s * 4] = (position[s * 3] as number) - (rest.nodes[n] as number);
      offsets[s * 4 + 1] = (position[s * 3 + 1] as number) - (rest.nodes[n + 1] as number);
      offsets[s * 4 + 2] = (position[s * 3 + 2] as number) - (rest.nodes[n + 2] as number);
      offsets[s * 4 + 3] = 0;
    }
  }
}

/** Speed (BL/s) of the smoothed flow past the fins. */
export function finFlowSpeed(physics: FinPhysics): number {
  const { x, y, z } = physics.flow;
  return Math.hypot(x, y, z);
}
