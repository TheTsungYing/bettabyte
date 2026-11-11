import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Decor } from '../sim/decor';
import { TAU } from '../sim/math';
import type { TankBounds } from '../sim/world';
import type { ArtTuning } from './art-tuning';
import { createContactShadow } from './contact-shadow';
import { type LeafPlacement, layoutDecor, placeRhizome, stemGeometry } from './decor-layout';
import type { DecorModel } from './decor-model';
import { releaseGeometryAfterUpload } from './geometry-release';
import { replaceOnce } from './shader';

/** The owner's sway (Q8): a leaf tip moves about 3% of the leaf's length. */
const SWAY_SHARE = 0.03;
/** The side-to-side wobble, relative to the bob across the blade. */
const WOBBLE_SHARE = 0.35;
/** Sway periods (s): two for the bob, one for the wobble; slow and never in step. */
const SWAY_PERIODS = [5.2, 3.9, 6.1] as const;
/** Glossy leaves; petioles a little less; the corky rhizome less again; old wood dull. */
const LEAF_ROUGHNESS = 0.35;
const STEM_ROUGHNESS = 0.5;
const RHIZOME_ROUGHNESS = 0.75;
const WOOD_ROUGHNESS = 0.85;
/** Old wood from dark crevices (`_bark` 0) to worn ridges (1), linear RGB, as the reviews saw it. */
const BARK_DARK = [0.035, 0.019, 0.01] as const;
const BARK_LIGHT = [0.18, 0.098, 0.055] as const;
/**
 * Light through a leaf from behind: its share, and how much yellower than the leaf it is. Only
 * blades let light through: anything rougher than halfway to a petiole's roughness is solid.
 */
const LEAF_GLOW = 0.5;
const LEAF_GLOW_TINT = [0.9, 1.15, 0.45] as const;
const GLOW_ROUGHNESS = (LEAF_ROUGHNESS + STEM_ROUGHNESS) / 2;
/**
 * Share of the environment map's reflection the plant keeps: its cyan sky, several times brighter
 * than the water around it, glazes a leaf like porcelain.
 */
const PLANT_ENV_SPECULAR = 0.15;
/**
 * Share of the glint a light from behind the plant (the cyan rim light) leaves on it: at full
 * strength it turns a slanted leaf pale blue, like glass. Its diffuse and the leaf glow stay.
 */
const PLANT_RIM_GLINT = 0.2;
/** Clear plastic suction cup. */
const CUP_COLOR = 0xc8d4d0;

export interface DecorView {
  readonly group: THREE.Group;
  /**
   * Leaves, wood, rhizome and stems: one mesh, one material. Later effects can add their own shader
   * code after the sway's: wrap `onBeforeCompile` (call the previous one first) and extend
   * `customProgramCacheKey`. The mesh is in world space, so after `#include <begin_vertex>`
   * `transformed` is the swaying world position.
   */
  readonly plantMaterial: THREE.MeshStandardMaterial;
  /** Advances the sway; `timeSec` is the render clock. */
  update(timeSec: number): void;
  dispose(): void;
}

export interface DecorViewOptions {
  readonly bodyLength: number;
  /** Height of the sand at (x, z), where the driftwood stands. */
  readonly floorAt: (x: number, z: number) => number;
  /** Live look settings; `plants` drives the sway. */
  readonly art: ArtTuning;
  /** The renderer's texture anisotropy limit. */
  readonly maxAnisotropy?: number;
}

export interface PlantUniforms {
  /** Sway phases (rad) of the two bobs and the wobble, wrapped on the CPU for float precision. */
  uPlantClock: { value: THREE.Vector3 };
  /** Multiplier on the sway: the art panel's `plants.sway`, 0 when the sway is off. */
  uPlantSway: { value: number };
  uLeafGlow: { value: number };
}

export function createPlantUniforms(): PlantUniforms {
  return {
    uPlantClock: { value: new THREE.Vector3() },
    uPlantSway: { value: 1 },
    uLeafGlow: { value: LEAF_GLOW },
  };
}

/** Sets the sway phases for render time `timeSec`. */
export function setPlantClock(uniforms: PlantUniforms, timeSec: number): void {
  const [a, b, c] = SWAY_PERIODS;
  uniforms.uPlantClock.value.set(
    ((timeSec % a) / a) * TAU,
    ((timeSec % b) / b) * TAU,
    ((timeSec % c) / c) * TAU,
  );
}

/**
 * Sway in the vertex shader. Per vertex: aSway = (weight, phase, roughness), the weight being
 * `_sway²` (0 at the leaf's base, 1 at its tip); aSwayN and aSwayS = how far the full sway moves
 * it across the blade and sideways (world units). The roughness rides along to the fragment
 * shader: one material serves glossy leaves and dull wood.
 */
export function injectPlantSway(vertexShader: string): string {
  const source = replaceOnce(
    vertexShader,
    '#include <common>',
    /* glsl */ `#include <common>
uniform vec3 uPlantClock;
uniform float uPlantSway;
attribute vec3 aSway;
attribute vec3 aSwayN;
attribute vec3 aSwayS;
varying float vPlantRoughness;`,
  );
  return replaceOnce(
    source,
    '#include <begin_vertex>',
    /* glsl */ `#include <begin_vertex>
vPlantRoughness = aSway.z;
{
  float plantBob = 0.65 * sin( uPlantClock.x + aSway.y ) + 0.35 * sin( uPlantClock.y + 1.7 * aSway.y );
  float plantWobble = sin( uPlantClock.z + 2.3 * aSway.y );
  transformed += uPlantSway * aSway.x * ( aSwayN * plantBob + aSwayS * plantWobble );
}`,
  );
}

/**
 * Light shining through a leaf from behind: each directional light also lights the side facing
 * away from it, a little and yellower. Cheap stand-in for transmission (docs/decor-model-spec.md).
 * Also dims the environment map's reflection (PLANT_ENV_SPECULAR) and the glint of lights from
 * behind (PLANT_RIM_GLINT).
 */
export function injectLeafBacklight(fragmentShader: string): string {
  const [r, g, b] = LEAF_GLOW_TINT;
  let source = replaceOnce(
    fragmentShader,
    '#include <common>',
    '#include <common>\nuniform float uLeafGlow;\nvarying float vPlantRoughness;',
  );
  source = replaceOnce(
    source,
    '#include <roughnessmap_fragment>',
    '#include <roughnessmap_fragment>\nroughnessFactor = vPlantRoughness;',
  );
  source = replaceOnce(
    source,
    '#include <lights_physical_pars_fragment>',
    // Wraps three's own RE_Direct_Physical: same parameters as in r186, so check them when three
    // is upgraded (a mismatch fails the compile and the whole plant disappears).
    /* glsl */ `#include <lights_physical_pars_fragment>
void RE_Direct_Plant( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 before = reflectedLight.directSpecular;
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  // View space: a light behind the plant lies toward -z.
  float behind = smoothstep( 0.0, 0.5, - directLight.direction.z );
  reflectedLight.directSpecular = mix( reflectedLight.directSpecular, before, ${(1 - PLANT_RIM_GLINT).toFixed(2)} * behind );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Plant`,
  );
  source = replaceOnce(
    source,
    '#include <lights_fragment_maps>',
    `#include <lights_fragment_maps>\n#if defined( RE_IndirectSpecular )\nradiance *= ${PLANT_ENV_SPECULAR.toFixed(2)};\n#endif`,
  );
  return replaceOnce(
    source,
    '#include <lights_fragment_begin>',
    /* glsl */ `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
{
  // A Lambert lobe like directDiffuse's own (1/pi), on the blades only.
  vec3 leafGlow = uLeafGlow * RECIPROCAL_PI * diffuseColor.rgb * vec3( ${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)} )
    * ( 1.0 - step( ${GLOW_ROUGHNESS.toFixed(3)}, vPlantRoughness ) );
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    reflectedLight.directDiffuse += leafGlow * directionalLights[ i ].color * saturate( - dot( geometryNormal, directionalLights[ i ].direction ) );
  }
  #pragma unroll_loop_end
}
#endif`,
  );
}

/** Makes `material` sway and glow from behind like a leaf. */
export function applyPlantShader(material: THREE.Material, uniforms: PlantUniforms): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = injectPlantSway(shader.vertexShader);
    shader.fragmentShader = injectLeafBacklight(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => 'bettabyte-plant';
}

const normal = new THREE.Vector3();
const side = new THREE.Vector3();

/** A leaf part placed in the world, with its tint and sway attributes. */
function placedLeaf(source: THREE.BufferGeometry, leaf: LeafPlacement): THREE.BufferGeometry {
  const geometry = source.clone();
  geometry.applyMatrix4(leaf.matrix);
  const count = geometry.getAttribute('position').count;
  const weights = source.getAttribute('_sway');
  const amplitude = SWAY_SHARE * leaf.length * leaf.sway;
  // Across the blade and sideways: the blade frame's y and z axes.
  normal.setFromMatrixColumn(leaf.matrix, 1).normalize().multiplyScalar(amplitude);
  side
    .setFromMatrixColumn(leaf.matrix, 2)
    .normalize()
    .multiplyScalar(amplitude * WOBBLE_SHARE);
  const sway = new Float32Array(count * 3);
  const across = new Float32Array(count * 3);
  const sideways = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const w = weights ? weights.getX(i) : 0;
    sway[i * 3] = w * w;
    sway[i * 3 + 1] = leaf.phase;
    sway[i * 3 + 2] = w > 0 ? LEAF_ROUGHNESS : STEM_ROUGHNESS;
    normal.toArray(across, i * 3);
    side.toArray(sideways, i * 3);
    leaf.tint.toArray(color, i * 3);
  }
  geometry.deleteAttribute('_sway');
  geometry.setAttribute('aSway', new THREE.BufferAttribute(sway, 3));
  geometry.setAttribute('aSwayN', new THREE.BufferAttribute(across, 3));
  geometry.setAttribute('aSwayS', new THREE.BufferAttribute(sideways, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geometry;
}

/** Still parts (wood, rhizome, stems): the same attributes, swaying nowhere, untinted. */
function still(geometry: THREE.BufferGeometry, roughness: number): THREE.BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const sway = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) sway[i * 3 + 2] = roughness;
  geometry.deleteAttribute('_sway');
  geometry.setAttribute('aSway', new THREE.BufferAttribute(sway, 3));
  geometry.setAttribute('aSwayN', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aSwayS', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  return geometry;
}

/** The driftwood in the world, coloured by its `_bark`: its uvs only point at white. */
function wood(source: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const geometry = still(source.clone().applyMatrix4(matrix), WOOD_ROUGHNESS);
  const bark = source.getAttribute('_bark');
  const color = geometry.getAttribute('color');
  if (bark) {
    for (let i = 0; i < color.count; i++) {
      const t = bark.getX(i);
      color.setXYZ(
        i,
        BARK_DARK[0] + (BARK_LIGHT[0] - BARK_DARK[0]) * t,
        BARK_DARK[1] + (BARK_LIGHT[1] - BARK_DARK[1]) * t,
        BARK_DARK[2] + (BARK_LIGHT[2] - BARK_DARK[2]) * t,
      );
    }
  }
  geometry.deleteAttribute('_bark');
  return geometry;
}

/** Every leaf, the driftwood, the rhizome and the stems as one geometry in world space. */
export function buildPlantGeometry(
  model: DecorModel,
  decor: Decor,
  bounds: TankBounds,
  options: Pick<DecorViewOptions, 'bodyLength' | 'floorAt'>,
): { plant: THREE.BufferGeometry; cup: THREE.BufferGeometry } {
  const layout = layoutDecor(decor, bounds, options.bodyLength, model.parts, options.floorAt);
  const pieces = layout.leaves.map((leaf) => placedLeaf(model.geometries[leaf.part], leaf));
  pieces.push(wood(model.geometries.driftwood, layout.plant));
  pieces.push(still(placeRhizome(model.geometries.rhizome, layout), RHIZOME_ROUGHNESS));
  pieces.push(still(stemGeometry(layout.stems), STEM_ROUGHNESS));
  const plant = mergeGeometries(pieces);
  if (!plant) throw new Error('BettaByte: could not merge the plant');
  for (const piece of pieces) piece.dispose();
  const cup = model.geometries.cup.clone().applyMatrix4(layout.cup);
  return { plant, cup };
}

/**
 * The plant on its driftwood and the hammock leaf: parts of the decor model placed from the sim's
 * layout, so the fish lies exactly on the leaves it perches on. One mesh for every leaf, the
 * wood, the rhizome and the stems; one for the suction cup; one for the shade where they meet
 * the sand.
 */
export function createDecorView(
  decor: Decor,
  bounds: TankBounds,
  model: DecorModel,
  options: DecorViewOptions,
): DecorView {
  const { plant: plantGeometry, cup: cupGeometry } = buildPlantGeometry(
    model,
    decor,
    bounds,
    options,
  );
  const { color, normal: normalMap } = model.textures;
  // Leaves are often seen at a slant; their veins would blur without anisotropy.
  color.anisotropy = Math.min(4, options.maxAnisotropy ?? 1);
  normalMap.anisotropy = color.anisotropy;

  const uniforms = createPlantUniforms();
  const plantMaterial = new THREE.MeshStandardMaterial({
    map: color,
    normalMap,
    roughness: LEAF_ROUGHNESS,
    metalness: 0,
    // Tangent-space normals with no tangents: GLTFLoader flips their y for such models, and a
    // material made here must too, or every vein stands up instead of sinking in.
    normalScale: new THREE.Vector2(1, -1),
    // Per-leaf tint: young leaves paler, the rest a little different from each other.
    vertexColors: true,
  });
  applyPlantShader(plantMaterial, uniforms);
  releaseGeometryAfterUpload(plantGeometry);
  releaseGeometryAfterUpload(cupGeometry);
  const plant = new THREE.Mesh(plantGeometry, plantMaterial);

  const cupMaterial = new THREE.MeshStandardMaterial({
    color: CUP_COLOR,
    roughness: 0.3,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const cup = new THREE.Mesh(cupGeometry, cupMaterial);

  const contact = createContactShadow(
    plantGeometry.getAttribute('position').array,
    options.floorAt,
  );

  const group = new THREE.Group();
  group.add(plant, cup);
  if (contact) group.add(contact);
  const { plants } = options.art;
  return {
    group,
    plantMaterial,
    update(timeSec) {
      setPlantClock(uniforms, timeSec);
      uniforms.uPlantSway.value = plants.enabled ? plants.sway : 0;
    },
    dispose() {
      plantGeometry.dispose();
      cupGeometry.dispose();
      plantMaterial.dispose();
      cupMaterial.dispose();
      if (contact) {
        contact.geometry.dispose();
        contact.material.alphaMap?.dispose();
        contact.material.dispose();
      }
      model.dispose();
    },
  };
}
