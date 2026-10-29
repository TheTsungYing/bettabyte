import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import modelData from '../../assets/decor/decor.glb?inline';
import { createDecor, OBSTACLE_DRIFTWOOD, OBSTACLE_PLANT, obstacleRadius } from '../sim/decor';
import { DEFAULT_FISH_TUNING } from '../sim/tuning';
import { DEFAULT_TANK_BOUNDS } from '../sim/world';
import {
  BUD_LEAF_RUNS,
  type DecorParts,
  FILL_LEAVES,
  HAMMOCK_SHIFT,
  HAMMOCK_SWAY,
  layoutDecor,
  leafBase,
  PERCH_FANS,
  PERCH_PITCHES,
  PERCH_ROLLS,
  PERCH_SWAY,
  placeRhizome,
  type Stem,
  stemGeometry,
} from './decor-layout';
import { readDecorParts } from './decor-model';
import { createFloor } from './tank';

const bounds = DEFAULT_TANK_BOUNDS;
const bl = DEFAULT_FISH_TUNING.bodyLength;
const decor = createDecor(bounds, DEFAULT_FISH_TUNING);
const floorY = -bounds.halfHeight - 0.05;

/** The model the wallpaper ships with: the checks below are on the real wood and leaves. */
const glb = Uint8Array.from(atob(modelData.slice(modelData.indexOf(',') + 1)), (c) =>
  c.charCodeAt(0),
);
const glbView = new DataView(glb.buffer);
const jsonLength = glbView.getUint32(12, true);
const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as {
  nodes: { name: string; mesh: number; extras?: Record<string, unknown> }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number }[];
  bufferViews: { byteOffset?: number }[];
};
/** The binary chunk follows the JSON chunk and its own 8-byte header. */
const binStart = 20 + jsonLength + 8;

function shippedParts(): DecorParts {
  return readDecorParts((name) => gltf.nodes.find((n) => n.name === name)?.extras);
}

/** A part's triangles (9 numbers each), carried by `matrix`. */
function partTriangles(name: string, matrix: THREE.Matrix4): Float32Array {
  const node = gltf.nodes.find((n) => n.name === name);
  const primitive = node && gltf.meshes[node.mesh]?.primitives[0];
  if (!primitive) throw new Error(`no mesh ${name}`);
  const read = (index: number) => {
    const accessor = gltf.accessors[index];
    if (!accessor) throw new Error(`no accessor ${index}`);
    const view = gltf.bufferViews[accessor.bufferView];
    return { accessor, offset: binStart + (view?.byteOffset ?? 0) + (accessor.byteOffset ?? 0) };
  };
  const position = read(primitive.attributes.POSITION as number);
  const index = read(primitive.indices);
  const vertex = new THREE.Vector3();
  const triangles = new Float32Array(index.accessor.count * 3);
  for (let i = 0; i < index.accessor.count; i++) {
    const v =
      index.accessor.componentType === 5125
        ? glbView.getUint32(index.offset + 4 * i, true)
        : glbView.getUint16(index.offset + 2 * i, true);
    const at = position.offset + 12 * v;
    vertex
      .set(
        glbView.getFloat32(at, true),
        glbView.getFloat32(at + 4, true),
        glbView.getFloat32(at + 8, true),
      )
      .applyMatrix4(matrix);
    triangles.set([vertex.x, vertex.y, vertex.z], 3 * i);
  }
  return triangles;
}

/** A stem's tube as the wallpaper draws it, as triangles. */
function stemTriangles(stem: Stem): Float32Array {
  const geometry = stemGeometry([stem]);
  const positions = geometry.getAttribute('position');
  const indices = geometry.getIndex();
  if (!indices) throw new Error('unindexed stem');
  const triangles = new Float32Array(indices.count * 3);
  for (let i = 0; i < indices.count; i++) {
    const v = indices.getX(i);
    triangles.set([positions.getX(v), positions.getY(v), positions.getZ(v)], 3 * i);
  }
  return triangles;
}

const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
const others = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
const edgeEnd = new THREE.Vector3();
const ray = new THREE.Ray();
const crossing = new THREE.Vector3();

/** True when an edge of triangle `a` (in `as`) passes through triangle `b` (in `bs`). */
function edgeThrough(as: Float32Array, a: number, bs: Float32Array, b: number): boolean {
  for (let k = 0; k < 3; k++) {
    corners[k].fromArray(as, 9 * a + 3 * k);
    others[k].fromArray(bs, 9 * b + 3 * k);
  }
  for (let k = 0; k < 3; k++) {
    const start = corners[k];
    edgeEnd.copy(corners[(k + 1) % 3] as THREE.Vector3).sub(start);
    const length = edgeEnd.length();
    ray.set(start, edgeEnd.normalize());
    const hit = ray.intersectTriangle(others[0], others[1], others[2], false, crossing);
    if (hit && hit.distanceTo(start) <= length) return true;
  }
  return false;
}

/** Bounding box of each triangle. */
function boxes(triangles: Float32Array): THREE.Box3[] {
  const result: THREE.Box3[] = [];
  for (let t = 0; t < triangles.length / 9; t++) {
    const box = new THREE.Box3();
    for (let k = 0; k < 3; k++) box.expandByPoint(corners[0].fromArray(triangles, 9 * t + 3 * k));
    result.push(box);
  }
  return result;
}

/** True when any triangles of `a` and `b` cut through each other. */
function cuts(a: Float32Array, b: Float32Array): boolean {
  const boxesA = boxes(a);
  const boxesB = boxes(b);
  const all = new THREE.Box3();
  for (const box of boxesB) all.union(box);
  return boxesA.some(
    (boxA, i) =>
      boxA.intersectsBox(all) &&
      boxesB.some(
        (boxB, j) =>
          boxA.intersectsBox(boxB) && (edgeThrough(a, i, b, j) || edgeThrough(b, j, a, i)),
      ),
  );
}

const parts = shippedParts();

const layout = layoutDecor(decor, bounds, bl, parts, () => floorY);
const simLeaves = [...decor.plant.leaves, decor.hammock.leaf];
/** Layout order: the sim's plant leaves, the picture's own leaves, the hammock leaf last. */
const placed = [
  ...layout.leaves.slice(0, decor.plant.leaves.length),
  layout.leaves[layout.leaves.length - 1],
];
const fills = layout.leaves.slice(decor.plant.leaves.length, -1);
const perchLeaves = decor.perches.filter((p) => p.kind === 'plant').length;

const at = (matrix: THREE.Matrix4, x: number, y = 0, z = 0) =>
  new THREE.Vector3(x, y, z).applyMatrix4(matrix);

describe('layoutDecor', () => {
  it('puts every blade on its sim leaf: base at leafBase, tip at the other end', () => {
    expect(placed).toHaveLength(simLeaves.length);
    simLeaves.forEach((leaf, i) => {
      const placement = placed[i];
      if (!placement) throw new Error('missing placement');
      expect(at(placement.matrix, 0).distanceTo(at(placement.matrix, 1))).toBeCloseTo(
        leaf.length,
        9,
      );
      const half = parts.leaves[placement.part].width / 2;
      expect(
        at(placement.matrix, 0.5, 0, half).distanceTo(at(placement.matrix, 0.5, 0, -half)),
      ).toBeCloseTo(leaf.width, 9);
      if (i < perchLeaves) return;
      const hammock = i >= decor.plant.leaves.length;
      const toward = hammock ? decor.hammock.mount : decor.plant.base;
      const base = leafBase(leaf, toward, new THREE.Vector3());
      const tip = new THREE.Vector3(leaf.center.x, leaf.center.y, leaf.center.z)
        .multiplyScalar(2)
        .sub(base);
      // The hammock leaf lies HAMMOCK_SHIFT further along its midrib, away from the glass.
      if (hammock) {
        const along = tip
          .clone()
          .sub(base)
          .normalize()
          .multiplyScalar(HAMMOCK_SHIFT * bl);
        base.add(along);
        tip.add(along);
      }
      expect(at(placement.matrix, 0).distanceTo(base)).toBeLessThan(1e-9);
      expect(at(placement.matrix, 1).distanceTo(tip)).toBeLessThan(1e-9);
    });
  });

  it('lays each perch leaf about level under its spot, turned a little toward the viewer', () => {
    const spots = decor.perches.filter((p) => p.kind === 'plant');
    expect(spots).toHaveLength(perchLeaves);
    spots.forEach((spot, i) => {
      const placement = layout.leaves[i];
      const leaf = decor.plant.leaves[i];
      if (!placement || !leaf) throw new Error('missing placement');
      // Centred under the spot: the drop along its tilted normal shifts it by PERCH_DROPS times
      // the sine of its roll, under 0.025 BL.
      const middle = at(placement.matrix, 0.5);
      expect(Math.hypot(middle.x - spot.position.x, middle.z - spot.position.z) / bl).toBeLessThan(
        0.025,
      );
      // Its part twists its tip's upper side toward the viewer the way it points along the tank.
      expect(placement.part === 'leaf.perch').toBe(
        at(placement.matrix, 1).x > at(placement.matrix, 0).x,
      );
      // Turned about its middle by its own PERCH_FANS; the tip-down pitch, about an axis tilted
      // with the blade's roll, swings it by about the pitch times the sine of the roll more.
      const midrib = new THREE.Vector3().setFromMatrixColumn(placement.matrix, 0).normalize();
      const sim = new THREE.Vector3(leaf.center.x, leaf.center.y, leaf.center.z)
        .sub(leafBase(leaf, decor.plant.base, new THREE.Vector3()))
        .normalize();
      const flat = (v: THREE.Vector3) => v.clone().setY(0).normalize();
      const swing = Math.abs(PERCH_PITCHES[i] ?? 0) * Math.sin(PERCH_ROLLS[i] ?? 0);
      expect(Math.abs(flat(midrib).angleTo(flat(sim)) - (PERCH_FANS[i] ?? 0))).toBeLessThan(
        swing + 0.005,
      );
      // Its midrib climbs as the sim's leaf does, less its own PERCH_PITCHES (tip down).
      expect(Math.asin(midrib.y) - (Math.asin(sim.y) - (PERCH_PITCHES[i] ?? 0))).toBeCloseTo(0, 2);
      // Tilted about its midrib by its own PERCH_ROLLS, never past 0.33 rad.
      const up = new THREE.Vector3().setFromMatrixColumn(placement.matrix, 1).normalize();
      const level = new THREE.Vector3(0, 1, 0).addScaledVector(midrib, -midrib.y).normalize();
      expect(up.angleTo(level)).toBeCloseTo(PERCH_ROLLS[i] ?? 0, 2);
      expect(up.angleTo(level)).toBeLessThan(0.33);
      expect(placement.sway).toBe(PERCH_SWAY);
    });
    const hammock = layout.leaves[layout.leaves.length - 1];
    expect(hammock?.sway).toBe(HAMMOCK_SWAY);
    // The hammock leaf tilts about its midrib too, its near edge up, but no further.
    if (!hammock) throw new Error('missing hammock');
    const up = new THREE.Vector3().setFromMatrixColumn(hammock.matrix, 1).normalize();
    const midrib = new THREE.Vector3().setFromMatrixColumn(hammock.matrix, 0).normalize();
    const level = new THREE.Vector3(0, 1, 0).addScaledVector(midrib, -midrib.y).normalize();
    expect(up.angleTo(level)).toBeLessThan(0.21);
    expect(up.z).toBeLessThan(0);
  });

  it('holds the fish up: the blade lies under its body, never above its belly', () => {
    // A fish lies LEAF_CLEARANCE (0.22 BL) over its blade, slumped 0.26 rad onto its side with
    // its back toward the viewer (src/render/fish/fish-view.ts), and bobs BOB lower. At each
    // station (assets/fish/betta.glb: BL from its centre toward its head, BL to the side away from
    // the side it leans to) its belly hangs this far (BL) under its centre: the lowest point at
    // -0.3, -0.15, 0, 0.15 and 0.3, then across its deepest part, where the belly is broad and
    // nearly flat and a twisted blade can rise under one side of it. Straight down from there,
    // the blade's surface must be there, below the belly.
    const STATIONS: readonly (readonly [number, number, number])[] = [
      [-0.3, 0.024, 0.146],
      [-0.15, 0.025, 0.171],
      [0, 0.026, 0.18],
      [0.15, 0.021, 0.161],
      [0.3, 0.013, 0.111],
      [0.06, 0.04, 0.173],
      [0.06, 0.025, 0.176],
      [0.06, 0.01, 0.175],
      [0.06, 0, 0.175],
      [0.06, -0.02, 0.161],
    ];
    const BOB = 0.02;
    /** Room left even then (BL): the turned perch leaves, twisted, keep about 0.003 under the middle. */
    const ROOM = 0.0025;
    const ray = new THREE.Ray();
    const hit = new THREE.Vector3();
    const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
    const beds = [
      ...decor.perches
        .filter((p) => p.kind === 'plant')
        .map((spot, i) => ({ spot, placement: layout.leaves[i] })),
      {
        spot: decor.perches.find((p) => p.kind === 'hammock'),
        placement: layout.leaves[layout.leaves.length - 1],
      },
    ];
    for (const { spot, placement } of beds) {
      if (!spot || !placement) throw new Error('missing perch');
      const blade = partTriangles(placement.part, placement.matrix);
      const heading = new THREE.Vector3(Math.cos(spot.yaw), 0, -Math.sin(spot.yaw));
      // Where its back leans: model +z after the yaw, signed as fish-view.ts signs the slump.
      const lean = THREE.MathUtils.clamp(4 * Math.cos(spot.yaw), -1, 1);
      const leans = new THREE.Vector3(Math.sin(spot.yaw), 0, Math.cos(spot.yaw)).multiplyScalar(
        lean,
      );
      const depths: number[] = [];
      for (const [along, side] of STATIONS) {
        ray.set(
          new THREE.Vector3(spot.position.x, spot.position.y, spot.position.z)
            .addScaledVector(heading, along * bl)
            .addScaledVector(leans, -side * bl),
          new THREE.Vector3(0, -1, 0),
        );
        let depth = Number.POSITIVE_INFINITY;
        for (let t = 0; t < blade.length / 9; t++) {
          for (let k = 0; k < 3; k++) corners[k].fromArray(blade, 9 * t + 3 * k);
          if (ray.intersectTriangle(corners[0], corners[1], corners[2], false, hit)) {
            depth = Math.min(depth, hit.distanceTo(ray.origin) / bl);
          }
        }
        depths.push(depth);
      }
      depths.forEach((depth, k) => {
        expect(depth).toBeGreaterThan((STATIONS[k]?.[2] as number) + BOB + ROOM);
      });
      // Under its middle it rests on the blade, not floating over it.
      expect(depths[2]).toBeLessThan(0.25);
    }
  });

  it('grows the picture-only leaves inside the plant or its driftwood, so the fish never meets them', () => {
    const plant = decor.obstacles[OBSTACLE_PLANT];
    const wood = decor.obstacles[OBSTACLE_DRIFTWOOD];
    if (!plant || !wood) throw new Error('no plant obstacle');
    const obstacleRadiusOf = (p: THREE.Vector3) =>
      Math.min(obstacleRadius(plant, p), obstacleRadius(wood, p));
    // The picture's own leaves, then a young leaf at some of the rhizome's growing tips.
    expect(fills.length).toBeGreaterThanOrEqual(FILL_LEAVES.length);
    expect(fills.length).toBeLessThanOrEqual(FILL_LEAVES.length + BUD_LEAF_RUNS.length);
    expect(decor.plant.leaves.length + fills.length).toBeGreaterThanOrEqual(12);
    for (const fill of fills) {
      const half = parts.leaves[fill.part].width / 2;
      for (const [x, z] of [
        [0, 0],
        [1, 0],
        [0.25, half],
        [0.25, -half],
        [0.5, half],
        [0.5, -half],
        [0.75, half],
        [0.75, -half],
      ] as const) {
        for (const y of [-0.03, 0.03]) {
          const p = at(fill.matrix, x, y, z);
          expect(obstacleRadiusOf(p)).toBeLessThan(0.95);
        }
      }
    }
  });

  it('joins every leaf to the rhizome or the cup with a stem ending in its petiole stub', () => {
    expect(layout.stems).toHaveLength(layout.leaves.length);
    layout.leaves.forEach((leaf, i) => {
      const stem = layout.stems[i];
      if (!stem) throw new Error('missing stem');
      const part = parts.leaves[leaf.part];
      const stubEnd = at(leaf.matrix, part.petioleEnd.x, part.petioleEnd.y, part.petioleEnd.z);
      // The stem slides a little way into the stub.
      expect(stem.points[3].distanceTo(stubEnd)).toBeLessThan(part.petioleRadius * leaf.length);
    });
    // Petioles start on the rhizome's leaf scars, one leaf to a scar, on its skin.
    const scars = parts.rhizome.scars.flat().map((s) => at(layout.plant, s.at.x, s.at.y, s.at.z));
    const segments = layout.rhizome.flatMap((path) =>
      path.slice(1).map((p, i) => new THREE.Line3(path[i] as THREE.Vector3, p)),
    );
    const closest = new THREE.Vector3();
    const used = new Set<number>();
    for (const stem of layout.stems.slice(0, -1)) {
      const scar = scars.findIndex((s) => s.distanceTo(stem.points[0]) < 1e-9);
      expect(scar).toBeGreaterThanOrEqual(0);
      expect(used.has(scar)).toBe(false);
      used.add(scar);
      const nearest = Math.min(
        ...segments.map((s) =>
          s.closestPointToPoint(stem.points[0], true, closest).distanceTo(stem.points[0]),
        ),
      );
      expect(nearest).toBeLessThan(parts.rhizome.radius * bl);
    }
    const anchor = new THREE.Vector3(
      parts.cupStemAnchor.x,
      parts.cupStemAnchor.y,
      parts.cupStemAnchor.z,
    ).applyMatrix4(layout.cup);
    expect(layout.stems[layout.stems.length - 1]?.points[0].distanceTo(anchor)).toBeLessThan(1e-9);
  });

  it('stands the driftwood on the sand, inside its obstacle wherever a fish can swim', () => {
    const obstacle = decor.obstacles[OBSTACLE_DRIFTWOOD];
    if (!obstacle) throw new Error('no driftwood obstacle');
    const origin = at(layout.plant, 0);
    expect(origin.x).toBe(decor.plant.base.x);
    expect(origin.y).toBe(floorY);
    // A fish's belly never comes lower than this above the sand (body lengths).
    const swimFloor = 0.15;
    parts.wood.spines.forEach((spine, i) => {
      spine.forEach((p, j) => {
        if (p.y < swimFloor) return;
        const radius = (parts.wood.radii[i]?.[j] ?? 0) * bl;
        const centre = at(layout.plant, p.x, p.y, p.z);
        // The wood's surface around its middle; the pieces stand rather than lie.
        for (const [dx, dz] of [
          [radius, 0],
          [-radius, 0],
          [0, radius],
          [0, -radius],
        ] as const) {
          const surface = centre.clone().add(new THREE.Vector3(dx, 0, dz));
          expect(obstacleRadius(obstacle, surface)).toBeLessThan(1);
        }
      });
    });
  });

  it('keeps the picture-only leaves clear of the driftwood', () => {
    const wood = parts.wood.spines.flatMap((spine, i) =>
      spine.map((p, j) => ({
        centre: at(layout.plant, p.x, p.y, p.z),
        radius: (parts.wood.radii[i]?.[j] ?? 0) * bl,
      })),
    );
    for (const fill of fills) {
      const half = parts.leaves[fill.part].width / 2;
      for (const [x, z] of [
        [0.3, 0],
        [0.6, 0],
        [1, 0],
        [0.5, half],
        [0.5, -half],
      ] as const) {
        const p = at(fill.matrix, x, 0, z);
        for (const { centre, radius } of wood) expect(p.distanceTo(centre)).toBeGreaterThan(radius);
      }
    }
  });

  it('grows a petiole from the newest leaf scar of every run, so no growing tip is bare', () => {
    const starts = layout.stems.map((stem) => stem.points[0]);
    for (const run of parts.rhizome.scars) {
      const newest = run.reduce((a, s) => (s.along > a.along ? s : a));
      const at0 = at(layout.plant, newest.at.x, newest.at.y, newest.at.z);
      expect(Math.min(...starts.map((p) => p.distanceTo(at0)))).toBeLessThan(1e-9);
    }
  });

  it('lays the run that creeps off the wood onto the sand on the sand, wherever the sand lies', () => {
    for (const floor of [() => floorY, createFloor(bounds)]) {
      const placed = layoutDecor(decor, bounds, bl, parts, floor);
      let resting = 0;
      placed.rhizome.forEach((path, r) => {
        path.forEach((p, k) => {
          const weight = parts.rhizome.sand[r]?.[k] ?? 0;
          const model = parts.rhizome.paths[r]?.[k];
          if (!model) throw new Error('missing rhizome point');
          // On the wood it stays where the model has it...
          if (weight === 0) {
            expect(p.distanceTo(at(placed.plant, model.x, model.y, model.z))).toBeLessThan(1e-9);
          }
          // ...and on the sand it lies as high above the sand under it as the model has it above
          // its own flat sand.
          if (weight === 1) {
            resting++;
            expect(Math.abs(p.y - floor(p.x, p.z) - model.y * bl)).toBeLessThan(1e-9);
          }
        });
      });
      expect(resting).toBeGreaterThan(0);
      // The rhizome's own vertices settle the same way.
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([0.3, 0.02, 0.44, 0, 0.5, 0], 3),
      );
      geometry.setAttribute('_sand', new THREE.Float32BufferAttribute([1, 0], 1));
      const settled = placeRhizome(geometry, placed).getAttribute('position');
      expect(settled.getY(0) - floor(settled.getX(0), settled.getZ(0))).toBeCloseTo(0.02 * bl, 5);
      expect(settled.getY(1)).toBeCloseTo(at(placed.plant, 0, 0.5, 0).y, 5);
    }
  });

  it('keeps petioles out of the rhizome once they have left it', () => {
    // Past the first 2.5 rhizome radii of a petiole (its sheath, which clasps the rhizome), its
    // tube stays outside the rhizome's (middle line plus radius), within this much (BL).
    const TOLERANCE = 0.004;
    for (const floor of [() => floorY, createFloor(bounds)]) {
      const placed = layoutDecor(decor, bounds, bl, parts, floor);
      // Where it lies on the sand, settled onto it.
      const segments = placed.rhizome.flatMap((path) =>
        path.slice(1).map((p, i) => new THREE.Line3(path[i] as THREE.Vector3, p)),
      );
      const radius = parts.rhizome.radius * bl;
      const closest = new THREE.Vector3();
      placed.stems.slice(0, -1).forEach((stem) => {
        const [a, b, c, d] = stem.points;
        const point = (t: number) =>
          a
            .clone()
            .multiplyScalar((1 - t) ** 3)
            .addScaledVector(b, 3 * (1 - t) ** 2 * t)
            .addScaledVector(c, 3 * (1 - t) * t * t)
            .addScaledVector(d, t ** 3);
        let arc = 0;
        let deepest = 0;
        let previous = point(0);
        for (let k = 1; k <= 120; k++) {
          const t = k / 120;
          const p = point(t);
          arc += p.distanceTo(previous);
          previous = p;
          if (arc < 2.5 * radius) continue;
          const narrow = stem.sheath ? 1 - THREE.MathUtils.smoothstep(t, 0, stem.sheath) : 1 - t;
          const tube = stem.radiusEnd + (stem.radiusStart - stem.radiusEnd) * narrow;
          const nearest = Math.min(
            ...segments.map((g) => g.closestPointToPoint(p, true, closest).distanceTo(p)),
          );
          deepest = Math.max(deepest, radius + tube - nearest);
        }
        expect(deepest / bl).toBeLessThan(TOLERANCE);
      });
    }
  });

  it("keeps the young leaves' petioles out of the rhizome past their sheath", () => {
    const segments = layout.rhizome.flatMap((path) =>
      path.slice(1).map((p, i) => new THREE.Line3(path[i] as THREE.Vector3, p)),
    );
    const closest = new THREE.Vector3();
    const point = new THREE.Vector3();
    const young = layout.leaves.slice(decor.plant.leaves.length + FILL_LEAVES.length, -1);
    young.forEach((_, j) => {
      const stem = layout.stems[decor.plant.leaves.length + FILL_LEAVES.length + j];
      if (!stem) throw new Error('missing stem');
      const [a, b, c, d] = stem.points;
      for (const t of [0.25, 0.4, 0.55, 0.7, 0.85]) {
        point
          .copy(a)
          .multiplyScalar((1 - t) ** 3)
          .addScaledVector(b, 3 * (1 - t) ** 2 * t)
          .addScaledVector(c, 3 * (1 - t) * t * t)
          .addScaledVector(d, t ** 3);
        const nearest = Math.min(
          ...segments.map((g) => g.closestPointToPoint(point, true, closest).distanceTo(point)),
        );
        expect(nearest).toBeGreaterThan(parts.rhizome.radius * bl);
      }
    });
  });

  it('starts every petiole inside the rhizome, so no sheath shows a rim outside it', () => {
    const segments = layout.rhizome.flatMap((path) =>
      path.slice(1).map((p, i) => new THREE.Line3(path[i] as THREE.Vector3, p)),
    );
    const petioles = layout.stems.slice(0, -1);
    const positions = stemGeometry(petioles).getAttribute('position');
    const perStem = positions.count / petioles.length;
    const vertex = new THREE.Vector3();
    const closest = new THREE.Vector3();
    petioles.forEach((_, s) => {
      // The first ring: one more vertex than the stem has sides.
      for (let k = 0; k < 9; k++) {
        vertex.fromBufferAttribute(positions, s * perStem + k);
        const nearest = Math.min(
          ...segments.map((g) => g.closestPointToPoint(vertex, true, closest).distanceTo(vertex)),
        );
        expect(nearest).toBeLessThan(parts.rhizome.radius * bl);
      }
    });
  });

  it('keeps petioles short: none past 1.15 body lengths, half within 0.6', () => {
    const spans = layout.stems
      .slice(0, -1)
      .map((stem) => stem.points[0].distanceTo(stem.points[3]) / bl)
      .sort((a, b) => a - b);
    expect(spans[spans.length - 1]).toBeLessThan(1.15);
    expect(spans[Math.floor(spans.length / 2)]).toBeLessThan(0.6);
    // ...and none, but the cup's stem, longer than its own blade: that reads as wire.
    layout.stems.slice(0, -1).forEach((stem, i) => {
      expect(stem.points[0].distanceTo(stem.points[3])).toBeLessThan(layout.leaves[i]?.length ?? 0);
    });
  });

  it('bends every petiole smoothly, one way, straight into its stub', () => {
    const degrees = (a: THREE.Vector3, b: THREE.Vector3) => (a.angleTo(b) * 180) / Math.PI;
    const turns: number[] = [];
    layout.stems.forEach((stem, i) => {
      const leaf = layout.leaves[i];
      if (!leaf) throw new Error('missing leaf');
      // Ring centres of the drawn tube: rings of STEM_SIDES + 1 vertices, then the cap's apex.
      const positions = stemGeometry([stem]).getAttribute('position');
      const rings: THREE.Vector3[] = [];
      for (let r = 0; r < (positions.count - 1) / 9; r++) {
        const centre = new THREE.Vector3();
        for (let k = 0; k < 8; k++) {
          centre.add(new THREE.Vector3().fromBufferAttribute(positions, 9 * r + k));
        }
        rings.push(centre.divideScalar(8));
      }
      const steps = rings.slice(1).map((p, r) => p.clone().sub(rings[r] as THREE.Vector3));
      let total = 0;
      for (let r = 1; r < steps.length; r++) {
        const turn = degrees(steps[r - 1] as THREE.Vector3, steps[r] as THREE.Vector3);
        // No joint of the drawn tube is a corner.
        expect(turn).toBeLessThan(20);
        total += turn;
      }
      turns.push(total);
      // Never curled like a fish hook: the arc it bends along is at least 0.15 BL round.
      const span = stem.points[0].distanceTo(stem.points[3]);
      expect(span / (2 * Math.sin((total * Math.PI) / 360)) / bl).toBeGreaterThan(0.15);
      // Nor anywhere along it: its tightest stretch bends no tighter either (the cup's short
      // stem excepted, which hangs straight down into a stub that leaves the hammock leaf upward).
      if (i < layout.stems.length - 1) {
        const [a, b, c, d] = stem.points;
        const at = (t: number) =>
          a
            .clone()
            .multiplyScalar((1 - t) ** 3)
            .addScaledVector(b, 3 * (1 - t) ** 2 * t)
            .addScaledVector(c, 3 * (1 - t) * t * t)
            .addScaledVector(d, t ** 3);
        for (let k = 1; k < 60; k++) {
          const p0 = at((k - 1) / 60);
          const p1 = at(k / 60);
          const p2 = at((k + 1) / 60);
          const bent = p1.clone().sub(p0).angleTo(p2.clone().sub(p1));
          if (bent > 1e-6) expect(p0.distanceTo(p2) / 2 / bent / bl).toBeGreaterThan(0.15);
        }
      }
      // It runs into its stub the way the stub points, so the joint shows no angle.
      const part = parts.leaves[leaf.part];
      const heading = new THREE.Vector3(
        -part.petioleEnd.x,
        -part.petioleEnd.y,
        -part.petioleEnd.z,
      ).transformDirection(leaf.matrix);
      expect(degrees(steps[steps.length - 1] as THREE.Vector3, heading)).toBeLessThan(10);
    });
    // Gently: never round a hook, and most hardly bend at all.
    expect(Math.max(...turns)).toBeLessThan(100);
    // Every petiole but the hammock's cup stem stays under 65 degrees, bar one: decorative[1]'s
    // leaf, whose only scars that keep it clear of decorative[0] and the growing tips lie off to
    // its side (85 degrees).
    const petioles = turns.slice(0, -1).sort((a, b) => a - b);
    expect(petioles[petioles.length - 2]).toBeLessThan(65);
    expect([...turns].sort((a, b) => a - b)[Math.floor(turns.length / 2)]).toBeLessThan(50);
    // The perch leaves' petioles come up from behind and below into their plain stubs.
    for (let i = 0; i < decor.perches.filter((p) => p.kind === 'plant').length; i++) {
      expect(turns[i]).toBeLessThan(50);
    }
  });

  // Exact triangle tests on both floors: seconds, more under a full parallel run.
  it('keeps every blade clear of every other blade, of other petioles and of the wood', () => {
    for (const floor of [() => floorY, createFloor(bounds)]) {
      const placed = layoutDecor(decor, bounds, bl, parts, floor);
      const blades = placed.leaves.map((leaf) => partTriangles(leaf.part, leaf.matrix));
      const wood = partTriangles('driftwood', placed.plant);
      const clashes: string[] = [];
      blades.forEach((blade, i) => {
        for (let j = i + 1; j < blades.length; j++) {
          if (cuts(blade, blades[j] as Float32Array)) clashes.push(`leaf ${i} x leaf ${j}`);
        }
        if (cuts(blade, wood)) clashes.push(`leaf ${i} x wood`);
      });
      placed.stems.forEach((stem, i) => {
        const tube = stemTriangles(stem);
        blades.forEach((blade, j) => {
          // A petiole runs into its own leaf's stub.
          if (j !== i && cuts(tube, blade)) clashes.push(`petiole ${i} x leaf ${j}`);
        });
      });
      expect(clashes).toEqual([]);
    }
  }, 30_000);

  it('puts the cup on the right glass', () => {
    expect(at(layout.cup, 0).x).toBe(bounds.halfWidth);
    expect(at(layout.cup, 0).y).toBe(decor.hammock.mount.y);
  });

  it('gives the same layout every time', () => {
    const again = layoutDecor(decor, bounds, bl, parts, () => floorY);
    again.leaves.forEach((leaf, i) => {
      expect(leaf.matrix.equals(layout.leaves[i]?.matrix as THREE.Matrix4)).toBe(true);
      expect(leaf.phase).toBe(layout.leaves[i]?.phase);
    });
  });
});

describe('stemGeometry', () => {
  it('builds closed-around tubes with unit normals and atlas UVs', () => {
    const geometry = stemGeometry(layout.stems);
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const uvs = geometry.getAttribute('uv');
    // Rings of STEM_SIDES + 1 (the seam twice), and the apex of the cone closing the start.
    expect(positions.count).toBe(layout.stems.length * (15 * 9 + 1));
    expect(normals.count).toBe(positions.count);
    for (let i = 0; i < normals.count; i++) {
      expect(Math.hypot(normals.getX(i), normals.getY(i), normals.getZ(i))).toBeCloseTo(1, 5);
      expect(uvs.getY(i)).toBeGreaterThanOrEqual(0.92);
    }
    expect(geometry.getIndex()?.count).toBe(layout.stems.length * (14 * 8 * 6 + 8 * 3));
  });
});
