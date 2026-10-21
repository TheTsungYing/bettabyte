import * as THREE from 'three';
import { clamp, lerp, smoothstep, TAU } from '../../sim/math';
import type { WorldView } from '../../sim/world';
import { hermite } from '../interpolate';
import { DEFAULT_FISH_APPEARANCE, type FishAppearance } from './appearance';
import { applyFishDeform, createFishUniforms } from './deform';
import { buildBodyGeometry, buildEyeGeometry, buildFinGeometry } from './geometry';
import { computeSpine, headingAt, type SpineParams } from './spine';
import { createBodyTextures, createFinTexture, type Pixels } from './textures';

/** Fin rims trail the body by this much time (s) and tail-wave phase (rad). */
const FIN_LAG_SEC = 0.12;
const FIN_PHASE_LAG = 1.2;
/** Bank into turns: roll (rad) per rad/s of turn rate per BL/s, and its ceiling. */
const BANK_GAIN = 0.08;
const BANK_MAX = 0.25;
/** Gentle bob (BL, Hz) that fades in as the fish slows to a hover. */
const BOB_AMPLITUDE = 0.02;
const BOB_HZ = 0.35;
/** Lying on a leaf or asleep: the body tilts this far (rad, about 15 degrees) onto one side. */
const SLUMP_ROLL = 0.26;
/** ...and the long fins sag this far toward folded. */
const SLUMP_FOLD = 0.35;

export interface FishView {
  readonly group: THREE.Group;
  /** Poses the fish between the previous and latest sim tick. */
  update(world: WorldView, alpha: number, timeSec: number): void;
  dispose(): void;
}

function toTexture(
  pixels: Pixels,
  isColor: boolean,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
): THREE.DataTexture {
  const texture = new THREE.DataTexture(pixels.data, pixels.width, pixels.height);
  texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = wrapS;
  texture.wrapT = wrapT;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function createFishView(appearance: FishAppearance = DEFAULT_FISH_APPEARANCE): FishView {
  const uniforms = createFishUniforms();

  const bodyTextures = createBodyTextures();
  const bodyColor = toTexture(
    bodyTextures.color,
    true,
    THREE.ClampToEdgeWrapping,
    THREE.RepeatWrapping,
  );
  const bodySurface = toTexture(
    bodyTextures.surface,
    false,
    THREE.ClampToEdgeWrapping,
    THREE.RepeatWrapping,
  );
  const bodyNormal = toTexture(
    bodyTextures.normal,
    false,
    THREE.ClampToEdgeWrapping,
    THREE.RepeatWrapping,
  );
  const finTexture = toTexture(
    createFinTexture(),
    true,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
  );
  const textures = [bodyColor, bodySurface, bodyNormal, finTexture];

  // Gloss, metal and iridescence come per scale from the surface map instead of being uniform,
  // which is what made the first version look like plastic.
  const bodyMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    map: bodyColor,
    normalMap: bodyNormal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 1,
    roughnessMap: bodySurface,
    metalness: 1,
    metalnessMap: bodySurface,
    iridescence: 1,
    iridescenceMap: bodySurface,
    iridescenceIOR: 1.6,
    iridescenceThicknessRange: [250, 600],
    clearcoat: 0.15,
    clearcoatRoughness: 0.4,
  });
  // Thin membrane: no metal, soft sheen at grazing angles, rays and see-through gaps from the map.
  const finMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    map: finTexture,
    transparent: true,
    side: THREE.DoubleSide,
    // Fins overlap each other; without depth writes overlapping fins blend instead of cutting.
    depthWrite: false,
    metalness: 0,
    roughness: 0.55,
    iridescence: 0.3,
    iridescenceIOR: 1.3,
    sheen: 0.5,
    sheenColor: new THREE.Color(0xff6a80),
    sheenRoughness: 0.6,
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
    pivot: appearance.pivot,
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
      const roll = -clamp(bank, -BANK_MAX, BANK_MAX) + SLUMP_ROLL * slump;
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
      uniforms.uFold.value = Math.max(smoothstep(1.2, 3.2, speed), SLUMP_FOLD * slump);
      uniforms.uPallor.value = lerp(pose0.pallor, pose.pallor, a);
    },
    dispose() {
      for (const mesh of [body, eyes, fins]) mesh.geometry.dispose();
      for (const material of [bodyMaterial, finMaterial, eyeMaterial]) material.dispose();
      for (const texture of textures) texture.dispose();
    },
  };
}
