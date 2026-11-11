import * as THREE from 'three';
import { clamp, lerp, smoothstep, TAU } from '../../sim/math';
import type { WorldView } from '../../sim/world';
import { type ArtTuning, createArtTuning } from '../art-tuning';
import { releaseGeometryAfterUpload } from '../geometry-release';
import { hermite } from '../interpolate';
import { applyFishDeform, createFishUniforms, type FishDeformParams } from './deform';
import {
  createFinPhysics,
  FIN_PHYSICS_MAX_STEP_SEC,
  FIN_PHYSICS_RESET_SEC,
  type FinDrive,
  finFlowSpeed,
  RAY_NODES,
  resetFinPhysics,
  stepFinPhysics,
} from './fin-physics';
import { FISH_PIVOT, type FishModel } from './model';
import {
  computeSpine,
  createSpineBuffer,
  headingAt,
  SPINE_JOINTS,
  SPINE_STRIDE,
  type SpineParams,
} from './spine';

/**
 * Fin rims trail the body by `art.fins.lagSec` and this much tail-wave phase (rad). With
 * `fins.enabled` off they trail by PLAIN_FIN_LAG_SEC.
 */
const FIN_PHASE_LAG = 1.2;
const PLAIN_FIN_LAG_SEC = 0.12;
/**
 * The fin physics carries the fins' own inertia, so the path delay takes only this share of
 * `lagSec`: the full delay would sweep the rims round the head in a fast turn.
 */
const PHYSICS_LAG_SHARE = 0.5;
/**
 * A membrane cannot follow a quick tail beat to its rims: above this beat frequency (Hz) the
 * rims' share of the body wave falls off (second order), so a burst's beat does not shiver
 * them. The share follows the beat this smoothly (Hz, critically damped).
 */
const RIM_BEAT_HZ = 1.8;
const RIM_BEAT_HZ_EASE = 1;
/** The fins relax into sleep (and wake) this smoothly (Hz, critically damped). */
const RELAX_HZ = 0.5;
/** Ripple across the long fins: rim amplitude per BL of free fin length, frequencies (Hz). */
const RIPPLE_AMPLITUDE = 0.1;
const RIPPLE_HZ_1 = 0.65;
const RIPPLE_HZ_2 = 0.47;
/** The rays' sway across the fin (Hz). */
const SWAY_HZ = 0.33;
/** Slow drifts of the ripple's strength and of the fins' spread (Hz); none divides another. */
const DRIFT_HZ = [0.09, 0.061, 0.13] as const;
/** How far the long fins open and close (uFold units) at rest. */
const BREATH = 0.12;
/** Between these speeds (BL/s) the fins stop breathing open and closed and stream instead. */
const RIPPLE_CALM_SPEED = 1;
const RIPPLE_FAST_SPEED = 2.5;
/**
 * In a current the membrane flutters faster: the ripple's and sway's rates grow by this share
 * per BL/s of flow, up to this many times...
 */
const FLUTTER_PER_SPEED = 0.2;
const FLUTTER_MAX = 2.5;
/** ...and the tail beat shakes them: this much more ripple at a full tail beat. */
const FLUTTER_TAIL = 0.5;
/** Asleep, the ripple falls to this share and slows to this share of its frequency... */
const RIPPLE_ASLEEP = 0.15;
const RIPPLE_ASLEEP_RATE = 0.5;
/** ...and the currents stir the fins this much. */
const RIPPLE_ASLEEP_STIR = 0.15;
/**
 * Swimming, the fin physics' flutter carries the membrane's motion; between these speeds
 * (BL/s) the drawn ripple eases to this share, so a turn's swing settles instead of riding on
 * it.
 */
const RIPPLE_SWIM_FROM = 0.3;
const RIPPLE_SWIM_TO = 1.2;
const RIPPLE_SWIMMING = 0.6;
/**
 * With the fin physics on, the flow streams the fins back itself; the fan only closes this
 * share of the way it does without (the fish holding its fins in to swim fast).
 */
const PHYSICS_SPEED_FOLD = 0.35;
/** ...from this speed (BL/s) on, so a cruise already holds the fins a little narrower. */
const PHYSICS_FOLD_FROM = 0.3;
/** Bank into turns: roll (rad) per rad/s of turn rate per BL/s, and its ceiling. */
const BANK_GAIN = 0.08;
const BANK_MAX = 0.25;
/** Gentle bob (BL, Hz) that fades in as the fish slows to a hover. */
const BOB_AMPLITUDE = 0.02;
const BOB_HZ = 0.35;
/**
 * Lying on a leaf or asleep: the body tilts this far (rad, about 15 degrees) onto one side, its
 * back toward the viewer (+z) whichever way it faces, as the perch leaves tilt their near edge
 * down; facing the glass or away from it, it hardly tilts.
 */
const SLUMP_ROLL = 0.26;
/** ...and the long fins sag this far toward folded. */
const SLUMP_FOLD = 0.7;
/**
 * The model's fins are fully spread, kept for a future flaring display; swimming about they
 * are held a little closed, at about 85% of their full height.
 */
const REST_FOLD = 0.43;
/** Share of a light from behind that shines through the fin membranes, at `fins.glow` 1. */
const FIN_GLOW = 0.6;

interface Eased {
  value: number;
  rate: number;
}

/**
 * Critically damped follow of `goal` over `dtSec` (0 snaps to it): no corner where the goal
 * starts or stops moving, even when it moves in 10 Hz steps.
 */
function ease(e: Eased, goal: number, dtSec: number, hz: number): number {
  if (!(dtSec > 0)) {
    e.value = goal;
    e.rate = 0;
    return goal;
  }
  const omega = TAU * hz;
  const steps = Math.ceil(dtSec * 240);
  const h = dtSec / steps;
  for (let i = 0; i < steps; i++) {
    e.rate = (e.rate + omega * omega * (goal - e.value) * h) / (1 + 2 * omega * h);
    e.value += e.rate * h;
  }
  return e.value;
}

export interface FishView {
  readonly group: THREE.Group;
  /** Materials that catch caustics, with how strongly (the sand is 1). */
  readonly causticSurfaces: readonly { material: THREE.Material; strength: number }[];
  /** Poses the fish between the previous and latest sim tick. */
  update(world: WorldView, alpha: number, timeSec: number): void;
  dispose(): void;
}

export interface FishViewOptions {
  /** The renderer's texture anisotropy limit. */
  maxAnisotropy?: number;
  /** Live look settings; `fins` drives the long fins' secondary motion. */
  art?: ArtTuning;
}

export function createFishView(model: FishModel, options: FishViewOptions = {}): FishView {
  const uniforms = createFishUniforms(model.finRays.rays);
  const art = options.art ?? createArtTuning();
  const physics = createFinPhysics(model.finRays);
  uniforms.uFinRays.value = physics.offsets;
  const { bodyColor, bodySurface, bodyNormal, fin: finTexture } = model.textures;
  // The rays are fine, regular lines: without anisotropy they blur where a fin is seen at a
  // slant.
  finTexture.anisotropy = Math.min(8, options.maxAnisotropy ?? 1);

  // Gloss, metal and the iridescence mask come per scale from the surface map (R: iridescence,
  // G: roughness, B: metalness). Without a thickness map the film is the range's maximum: 300 nm
  // at this IOR reflects green head-on and blue toward grazing, the reference's turquoise sheen.
  // Thicker films cycle through magenta, which turns the blue flank purple; kept weak too.
  const bodyMaterial = new THREE.MeshPhysicalMaterial({
    map: bodyColor,
    normalMap: bodyNormal,
    // Tangent-space normals with no tangents: GLTFLoader flips their y for such models, and a
    // material made here must too, or the scales dent in instead of standing out.
    normalScale: new THREE.Vector2(1, -1),
    roughness: 1,
    roughnessMap: bodySurface,
    metalness: 1,
    metalnessMap: bodySurface,
    iridescence: 0.4,
    iridescenceMap: bodySurface,
    iridescenceIOR: 1.3,
    iridescenceThicknessRange: [100, 300],
  });
  // The tail cap over the caudal's root shows the fin texture at the caudal's own UVs, opaque,
  // finished like the fins.
  const finRootMaterial = new THREE.MeshPhysicalMaterial({
    map: finTexture,
    metalness: 0,
    roughness: 0.75,
    specularIntensity: 0.5,
  });
  // Thin membrane: rays and see-through gaps from the map. Half the usual specular, or the
  // sheen over a rough membrane veils the blue milky.
  const finMaterial = new THREE.MeshPhysicalMaterial({
    map: finTexture,
    transparent: true,
    side: THREE.DoubleSide,
    // Fins overlap each other; without depth writes overlapping fins blend instead of cutting.
    depthWrite: false,
    metalness: 0,
    roughness: 0.75,
    specularIntensity: 0.5,
  });
  // Glassy eyes: the body atlas paints them, a clear coat makes them wet.
  const eyeMaterial = new THREE.MeshPhysicalMaterial({
    map: bodyColor,
    roughness: 1,
    roughnessMap: bodySurface,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  const materials = [bodyMaterial, finRootMaterial, finMaterial, eyeMaterial];
  const deform: FishDeformParams = {
    pivot: FISH_PIVOT,
    pectoralHinge: model.pectoralHinge,
    finRays: model.finRays.rays,
  };
  for (const material of materials) {
    applyFishDeform(material, uniforms, deform, material === finMaterial);
  }

  for (const geometry of [model.body, model.eyes, model.fins]) releaseGeometryAfterUpload(geometry);
  const body = new THREE.Mesh(model.body, [bodyMaterial, finRootMaterial]);
  const eyes = new THREE.Mesh(model.eyes, eyeMaterial);
  const fins = new THREE.Mesh(model.fins, finMaterial);
  fins.renderOrder = 1;
  const group = new THREE.Group();
  group.add(body, eyes, fins);
  // Body-relative yaw, then pitch, then roll about the body axis.
  group.rotation.order = 'YZX';

  const heading = { yaw: 0, rate: 0 };
  const spine: SpineParams = {
    yawHistory: [],
    alpha: 0,
    dtSec: 0.1,
    speed: 0,
    tailPhase: 0,
    tailAmplitude: 0,
    extraLagSec: 0,
    phaseLag: 0,
    pivot: FISH_PIVOT,
  };
  const phases = [0, 0, 0, 0, 0, 0];
  const rates = [RIPPLE_HZ_1, RIPPLE_HZ_2, SWAY_HZ, ...DRIFT_HZ];
  let lastTimeSec = Number.NaN;
  // Eased, so neither starts or stops with a corner: the rims' share of the tail beat, and how
  // far the fins have relaxed into sleep.
  const rimBeat: Eased = { value: 1, rate: 0 };
  const relax: Eased = { value: 0, rate: 0 };
  const toBody = new THREE.Quaternion();
  const velocity = new THREE.Vector3();
  const spin = new THREE.Vector3();
  const down = new THREE.Vector3();
  const drive: FinDrive = {
    velocity,
    spin,
    down,
    hz: 1,
    damping: 0,
    tailPhase: 0,
    tailAmplitude: 0,
    liveliness: 1,
    slack: 0,
    rootShift: new Float32Array(model.finRays.rays),
  };
  // Where each control ray's root sits along the body (body coordinate u), and the body's
  // turn alone (no tail beat), from which the roots' sideways shift is read.
  const rootU = Float32Array.from({ length: model.finRays.rays }, (_, r) =>
    clamp(FISH_PIVOT - (model.finRays.nodes[r * RAY_NODES * 3] as number), 0, 1),
  );
  const turnSpine = createSpineBuffer();

  return {
    group,
    causticSurfaces: [
      { material: bodyMaterial, strength: 0.5 },
      { material: finRootMaterial, strength: 0.5 },
      { material: finMaterial, strength: 0.3 },
    ],
    update(world, alpha, timeSec) {
      const a = clamp(alpha, 0, 1);
      const { body: k, prevBody: k0, pose, prevPose: pose0 } = world.fish;
      const bl = world.tuning.bodyLength;
      const dt = world.dtSec > 0 ? world.dtSec : 0.1;

      const v0 = Math.hypot(k0.velocity.x, k0.velocity.y, k0.velocity.z);
      const v1 = Math.hypot(k.velocity.x, k.velocity.y, k.velocity.z);
      const speed = lerp(v0, v1, a) / bl;
      headingAt(world.fish.yawHistory, a, dt, heading);
      const frameSec = timeSec - lastTimeSec;
      lastTimeSec = timeSec;
      // A long gap (paused, hidden) neither advances the ripple nor jolts the fins.
      const live = frameSec > 0 && frameSec <= FIN_PHYSICS_RESET_SEC;
      const stepSec = live ? Math.min(frameSec, FIN_PHYSICS_MAX_STEP_SEC) : 0;
      const bob =
        BOB_AMPLITUDE * bl * (1 - smoothstep(0.1, 0.6, speed)) * Math.sin(TAU * BOB_HZ * timeSec);

      group.position.set(
        hermite(k0.position.x, k0.velocity.x, k.position.x, k.velocity.x, dt, a),
        hermite(k0.position.y, k0.velocity.y, k.position.y, k.velocity.y, dt, a) + bob,
        hermite(k0.position.z, k0.velocity.z, k.position.z, k.velocity.z, dt, a),
      );
      const bank = BANK_GAIN * heading.rate * Math.min(speed + 0.3, 3);
      const slump = lerp(pose0.slump, pose.slump, a);
      // With rotation order YZX a positive roll tips the back toward +z when the fish faces +x
      // (yaw 0) and away when it faces -x: follow the sign of cos(yaw), easing through zero.
      const lean = clamp(4 * Math.cos(heading.yaw), -1, 1);
      const roll = -clamp(bank, -BANK_MAX, BANK_MAX) + SLUMP_ROLL * slump * lean;
      // Yaw comes from the same smooth curve the spine uses, so head and body agree.
      group.rotation.set(roll, heading.yaw, lerp(k0.pitch, k.pitch, a));
      group.scale.setScalar(bl);

      spine.yawHistory = world.fish.yawHistory;
      spine.alpha = a;
      spine.dtSec = dt;
      spine.speed = speed;
      spine.tailPhase = lerp(pose0.tailPhase, pose.tailPhase, a) % TAU;
      spine.tailAmplitude = lerp(pose0.tailAmplitude, pose.tailAmplitude, a);
      spine.extraLagSec = 0;
      spine.phaseLag = 0;
      computeSpine(uniforms.uSpine.value, spine);
      const fins = art.fins;
      if (fins.enabled) {
        const tailAmplitude = spine.tailAmplitude;
        spine.tailAmplitude = 0;
        computeSpine(turnSpine, spine);
        spine.tailAmplitude = tailAmplitude;
        for (let r = 0; r < rootU.length; r++) {
          const x = (rootU[r] as number) * SPINE_JOINTS;
          const j = Math.min(Math.floor(x), SPINE_JOINTS - 1);
          const t = x - j;
          const z0 = turnSpine[j * SPINE_STRIDE + 1] as number;
          const z1 = turnSpine[(j + 1) * SPINE_STRIDE + 1] as number;
          drive.rootShift[r] = z0 + (z1 - z0) * t;
        }
      }
      spine.extraLagSec = fins.enabled ? fins.lagSec * PHYSICS_LAG_SHARE : PLAIN_FIN_LAG_SEC;
      spine.phaseLag = FIN_PHASE_LAG;
      // The sim's tail phase is unwrapped, so its rise over a tick is the beat's frequency.
      const beatHz = Math.abs(pose.tailPhase - pose0.tailPhase) / (TAU * dt);
      const beatShare = fins.enabled ? 1 / (1 + (beatHz / RIM_BEAT_HZ) ** 2) : 1;
      ease(rimBeat, beatShare, live ? stepSec : 0, RIM_BEAT_HZ_EASE);
      const tailAmplitude = spine.tailAmplitude;
      spine.tailAmplitude = tailAmplitude * rimBeat.value;
      // The rims' path delay follows the fins' smoothed flow, not the sim's speed, which turns
      // a corner every tick.
      if (fins.enabled) spine.speed = finFlowSpeed(physics);
      computeSpine(uniforms.uSpineFin.value, spine);
      spine.tailAmplitude = tailAmplitude;
      spine.speed = speed;
      // Falling asleep the fins go slack and still and fold, eased in from whatever they do.
      const asleep = Math.max(lerp(pose0.pallor, pose.pallor, a), slump);
      const sleepy = clamp(ease(relax, asleep, live ? stepSec : 0, RELAX_HZ), 0, 1);

      if (fins.enabled) {
        // The body's motion in its own frame (model space: forward +x, right +z, BL).
        toBody.copy(group.quaternion).invert();
        velocity
          .set(
            lerp(k0.velocity.x, k.velocity.x, a),
            lerp(k0.velocity.y, k.velocity.y, a),
            lerp(k0.velocity.z, k.velocity.z, a),
          )
          .divideScalar(bl)
          .applyQuaternion(toBody);
        spin.set(0, heading.rate, 0).applyQuaternion(toBody);
        down.set(0, -1, 0).applyQuaternion(toBody);
        drive.hz = fins.springHz;
        drive.damping = fins.springDamping;
        drive.tailPhase = spine.tailPhase;
        drive.tailAmplitude = spine.tailAmplitude;
        // Asleep the currents still stir the fins, gently.
        drive.liveliness = fins.ripple * lerp(1, RIPPLE_ASLEEP_STIR, sleepy);
        drive.slack = sleepy;
        stepFinPhysics(physics, drive, frameSec);
      } else {
        resetFinPhysics(physics);
      }
      // The smoothed flow: the sim's speed steps every tick, and the fold and flutter would too.
      const flowSpeed = fins.enabled ? finFlowSpeed(physics) : speed;

      // Phases are unwrapped in the sim; wrap here so float32 sin() keeps its precision.
      uniforms.uFinPhase.value = lerp(pose0.finPhase, pose.finPhase, a) % TAU;
      uniforms.uFinFlutter.value = lerp(pose0.finFlutter, pose.finFlutter, a);
      const speedFold = fins.enabled
        ? smoothstep(PHYSICS_FOLD_FROM, 3.2, flowSpeed) * PHYSICS_SPEED_FOLD
        : smoothstep(1.2, 3.2, flowSpeed);
      const fold = Math.max(speedFold, SLUMP_FOLD * sleepy);
      uniforms.uFold.value = lerp(REST_FOLD, 1, fold);
      const pallor = lerp(pose0.pallor, pose.pallor, a);
      uniforms.uPallor.value = pallor;
      uniforms.uFinGlow.value = FIN_GLOW * fins.glow;

      const fast = smoothstep(RIPPLE_CALM_SPEED, RIPPLE_FAST_SPEED, flowSpeed);
      const ripple = fins.enabled
        ? fins.ripple *
          RIPPLE_AMPLITUDE *
          (1 + FLUTTER_TAIL * clamp(spine.tailAmplitude, 0, 1)) *
          lerp(1, RIPPLE_SWIMMING, smoothstep(RIPPLE_SWIM_FROM, RIPPLE_SWIM_TO, flowSpeed)) *
          lerp(1, RIPPLE_ASLEEP, sleepy)
        : 0;
      const flutter = Math.min(1 + FLUTTER_PER_SPEED * flowSpeed, FLUTTER_MAX);
      const rippleRate = lerp(1, RIPPLE_ASLEEP_RATE, sleepy) * stepSec;
      for (let i = 0; i < phases.length; i++) {
        // The slow drifts keep their pace; the ripple and the sway quicken in a current.
        const quicken = i < 3 ? flutter : 1;
        phases[i] =
          ((phases[i] as number) + TAU * (rates[i] as number) * quicken * rippleRate) % TAU;
      }
      const ph = phases as [number, number, number, number, number, number];
      uniforms.uFinRipple.value.set(ripple, ph[0], ph[1], ph[2]);
      uniforms.uFinDrift.value.set(ph[3], ph[4], ph[5]);
      // Spread fins breathe; streaming at speed or lying asleep they hold still.
      uniforms.uFinBreath.value = fins.enabled
        ? fins.ripple * BREATH * (1 - fast) * lerp(1, RIPPLE_ASLEEP, sleepy)
        : 0;
    },
    dispose() {
      for (const material of materials) material.dispose();
      model.dispose();
    },
  };
}
