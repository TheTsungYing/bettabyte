import * as THREE from 'three';
import { clamp, lerp, smoothstep, TAU } from '../../sim/math';
import type { WorldView } from '../../sim/world';
import { hermite, lerpAngle } from '../interpolate';
import { DEFAULT_FISH_APPEARANCE, type FishAppearance } from './appearance';
import { applyFishDeform, createFishUniforms } from './deform';
import { buildBodyGeometry, buildEyeGeometry, buildFinGeometry } from './geometry';

/** Spine curvature (1/BL) per rad/s of turn rate, and its ceiling. */
const BEND_GAIN = 0.35;
const BEND_MAX = 0.8;
/** Bank into turns: roll (rad) per rad/s of turn rate per BL/s, and its ceiling. */
const BANK_GAIN = 0.12;
const BANK_MAX = 0.3;
/** Gentle bob (BL, Hz) that fades in as the fish slows to a hover. */
const BOB_AMPLITUDE = 0.02;
const BOB_HZ = 0.35;

export interface FishView {
  readonly group: THREE.Group;
  /** Poses the fish between the previous and latest sim tick. */
  update(world: WorldView, alpha: number, timeSec: number): void;
  dispose(): void;
}

export function createFishView(appearance: FishAppearance = DEFAULT_FISH_APPEARANCE): FishView {
  const uniforms = createFishUniforms();

  const bodyMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    metalness: 0.6,
    roughness: 0.42,
    iridescence: 0.7,
    iridescenceIOR: 1.5,
    iridescenceThicknessRange: [250, 450],
    envMapIntensity: 1.2,
    clearcoat: 0.2,
    clearcoatRoughness: 0.35,
  });
  const finMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    transparent: true,
    side: THREE.DoubleSide,
    // Fins overlap each other; without depth writes overlapping fins blend instead of cutting.
    depthWrite: false,
    metalness: 0.05,
    roughness: 0.5,
    iridescence: 0.6,
    iridescenceIOR: 1.4,
    iridescenceThicknessRange: [200, 600],
  });
  const eyeMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.1,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
  });
  for (const material of [bodyMaterial, finMaterial, eyeMaterial]) {
    applyFishDeform(material, uniforms, appearance);
  }

  const body = new THREE.Mesh(buildBodyGeometry(appearance), bodyMaterial);
  const eyes = new THREE.Mesh(buildEyeGeometry(appearance), eyeMaterial);
  const fins = new THREE.Mesh(buildFinGeometry(appearance), finMaterial);
  fins.renderOrder = 1;
  const group = new THREE.Group();
  group.add(body, eyes, fins);
  // Body-relative yaw, then pitch, then roll about the body axis.
  group.rotation.order = 'YZX';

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
      const yawRate = lerp(k0.yawRate, k.yawRate, a);
      const bob =
        BOB_AMPLITUDE * bl * (1 - smoothstep(0.1, 0.6, speed)) * Math.sin(TAU * BOB_HZ * timeSec);

      group.position.set(
        hermite(k0.position.x, k0.velocity.x, k.position.x, k.velocity.x, dt, a),
        hermite(k0.position.y, k0.velocity.y, k.position.y, k.velocity.y, dt, a) + bob,
        hermite(k0.position.z, k0.velocity.z, k.position.z, k.velocity.z, dt, a),
      );
      const roll = -clamp(BANK_GAIN * yawRate * Math.min(speed + 0.3, 3), -BANK_MAX, BANK_MAX);
      group.rotation.set(roll, lerpAngle(k0.yaw, k.yaw, a), lerp(k0.pitch, k.pitch, a));
      group.scale.setScalar(bl);

      // Phases are unwrapped in the sim; wrap here so float32 sin() keeps its precision.
      uniforms.uTailPhase.value = lerp(pose0.tailPhase, pose.tailPhase, a) % TAU;
      uniforms.uTailAmp.value = lerp(pose0.tailAmplitude, pose.tailAmplitude, a);
      uniforms.uFinPhase.value = lerp(pose0.finPhase, pose.finPhase, a) % TAU;
      uniforms.uFinFlutter.value = lerp(pose0.finFlutter, pose.finFlutter, a);
      uniforms.uBend.value = clamp(BEND_GAIN * yawRate, -BEND_MAX, BEND_MAX);
      uniforms.uFold.value = smoothstep(1.2, 3.2, speed);
    },
    dispose() {
      for (const mesh of [body, eyes, fins]) mesh.geometry.dispose();
      for (const material of [bodyMaterial, finMaterial, eyeMaterial]) material.dispose();
    },
  };
}
