import * as THREE from 'three';
import { clamp, lerp, smoothstep, TAU } from '../../sim/math';
import type { WorldView } from '../../sim/world';
import type { ArtTuning } from '../art-tuning';
import { hermite } from '../interpolate';
import { applyFishDeform, createFishUniforms, type FishDeformParams } from './deform';
import { FISH_PIVOT, type FishModel } from './model';
import { computeSpine, headingAt, type SpineParams } from './spine';

/** Fin rims trail the body by this much time (s) and tail-wave phase (rad). */
const FIN_LAG_SEC = 0.12;
const FIN_PHASE_LAG = 1.2;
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
const SLUMP_FOLD = 0.35;
/**
 * The model's fins are fully spread, kept for a future flaring display; swimming about they
 * are held a little closed, at about 85% of their full height.
 */
const REST_FOLD = 0.43;

export interface FishView {
  readonly group: THREE.Group;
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
  const uniforms = createFishUniforms();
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
  const deform: FishDeformParams = { pivot: FISH_PIVOT, pectoralHinge: model.pectoralHinge };
  for (const material of materials) applyFishDeform(material, uniforms, deform);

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

  return {
    group,
    update(world, alpha, timeSec) {
      const a = clamp(alpha, 0, 1);
      const { body: k, prevBody: k0, pose, prevPose: pose0 } = world.fish;
      const bl = world.tuning.bodyLength;
      const dt = world.dtSec > 0 ? world.dtSec : 0.1;

      const v0 = Math.hypot(k0.velocity.x, k0.velocity.y, k0.velocity.z);
      const v1 = Math.hypot(k.velocity.x, k.velocity.y, k.velocity.z);
      const speed = lerp(v0, v1, a) / bl;
      headingAt(world.fish.yawHistory, a, dt, heading);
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
      spine.extraLagSec = FIN_LAG_SEC;
      spine.phaseLag = FIN_PHASE_LAG;
      computeSpine(uniforms.uSpineFin.value, spine);

      // Phases are unwrapped in the sim; wrap here so float32 sin() keeps its precision.
      uniforms.uFinPhase.value = lerp(pose0.finPhase, pose.finPhase, a) % TAU;
      uniforms.uFinFlutter.value = lerp(pose0.finFlutter, pose.finFlutter, a);
      const fold = Math.max(smoothstep(1.2, 3.2, speed), SLUMP_FOLD * slump);
      uniforms.uFold.value = lerp(REST_FOLD, 1, fold);
      uniforms.uPallor.value = lerp(pose0.pallor, pose.pallor, a);
    },
    dispose() {
      for (const material of materials) material.dispose();
      model.dispose();
    },
  };
}
