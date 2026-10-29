import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { RAY_NODES } from './fin-physics';
import {
  buildFishModel,
  FIN_FLEX,
  FIN_ORDER,
  FIN_RAYS,
  FinKind,
  layOutFin,
  partRole,
  sampleFinRays,
} from './model';

describe('partRole', () => {
  it('maps the spec object names to deform kinds and sides', () => {
    expect(partRole('body')).toEqual({ kind: FinKind.body, side: 0 });
    expect(partRole('eye.L')).toEqual({ kind: FinKind.body, side: -1 });
    expect(partRole('fin.caudal')).toEqual({ kind: FinKind.median, side: 0 });
    expect(partRole('fin.dorsal')).toEqual({ kind: FinKind.median, side: 0 });
    expect(partRole('fin.anal')).toEqual({ kind: FinKind.median, side: 0 });
    expect(partRole('fin.pectoral.R')).toEqual({ kind: FinKind.pectoral, side: 1 });
    expect(partRole('fin.pelvic.L')).toEqual({ kind: FinKind.pelvic, side: -1 });
    expect(partRole('gill.R')).toEqual({ kind: FinKind.gillCover, side: 1 });
    expect(partRole('gill.membrane')).toEqual({ kind: FinKind.gillMembrane, side: 0 });
  });

  it('ignores objects that are not part of the fish', () => {
    expect(partRole('cam.side')).toBeNull();
    expect(partRole('fin')).toBeNull();
    expect(partRole('fin.caudal.L')).toBeNull();
  });
});

const BODY_MATERIAL = 'betta.body';
const FIN_MATERIAL = 'betta.fin';

/** A one-triangle stand-in for a glTF primitive; `x` tells the parts apart after merging. */
function primitive(x: number, material: THREE.Material, attributes: Record<string, number> = {}) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([x, 0, 0, x, 1, 0, x, 0, 1], 3),
  );
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  for (const [name, value] of Object.entries(attributes)) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute([0, value, value], 1));
  }
  geometry.setIndex([0, 1, 2]);
  return new THREE.Mesh(geometry, material);
}

/** A scene shaped like GLTFLoader's output for the BettaByte model. */
function fakeScene() {
  const map = () => new THREE.Texture();
  const body = new THREE.MeshStandardMaterial({ name: BODY_MATERIAL });
  body.map = map();
  body.roughnessMap = map();
  body.metalnessMap = body.roughnessMap;
  body.normalMap = map();
  const finRoot = new THREE.MeshStandardMaterial({ name: 'betta.fin.root', map: map() });
  const fin = new THREE.MeshStandardMaterial({ name: FIN_MATERIAL, map: map() });

  const scene = new THREE.Group();
  const add = (name: string, object: THREE.Object3D) => {
    object.userData.name = name;
    scene.add(object);
    return object;
  };
  // Two primitives: a group named for the node, meshes without a node name of their own.
  const bodyNode = add('body', new THREE.Group());
  bodyNode.add(primitive(0, body), primitive(-0.6, finRoot));
  add('eye.L', primitive(0.3, body));
  add('eye.R', primitive(0.3, body));
  add('gill.L', primitive(0.2, body, { _flare: 1 }));
  add('gill.R', primitive(0.2, body, { _flare: 1 }));
  add('gill.membrane', primitive(0.15, body, { _flare: 1 }));
  // Listed out of drawing order on purpose.
  for (const [i, name] of [...FIN_ORDER].reverse().entries()) {
    add(name, primitive(-1 - i, fin, { _fin: 1 }));
  }
  add('cam.side', new THREE.PerspectiveCamera());
  const pectoral = scene.children.find((o) => o.userData.name === 'fin.pectoral.R');
  pectoral?.position.set(0.06, -0.07, 0.084);
  return scene;
}

function column(geometry: THREE.BufferGeometry, name: string, component: number): number[] {
  const attribute = geometry.getAttribute(name);
  return Array.from({ length: attribute.count }, (_, i) => attribute.getComponent(i, component));
}

describe('buildFishModel', () => {
  it('merges the body parts, with the tail cap in its own material group', () => {
    const model = buildFishModel(fakeScene());
    // Body, gill covers, membrane, then the cap: 5 triangles of 3 vertices.
    expect(model.body.getAttribute('position').count).toBe(15);
    expect(model.body.groups).toEqual([
      { start: 0, count: 12, materialIndex: 0 },
      { start: 12, count: 3, materialIndex: 1 },
    ]);
    expect(column(model.body, 'aFin', 1)).toEqual([
      ...[0, 0, 0],
      ...[FinKind.gillCover, FinKind.gillCover, FinKind.gillCover],
      ...[FinKind.gillCover, FinKind.gillCover, FinKind.gillCover],
      ...[FinKind.gillMembrane, FinKind.gillMembrane, FinKind.gillMembrane],
      ...[0, 0, 0],
    ]);
    // `_flare` survives on the gill parts, zero elsewhere.
    expect(column(model.body, 'aFlare', 0).slice(3, 6)).toEqual([0, 1, 1]);
    expect(column(model.body, 'aFlare', 0).slice(0, 3)).toEqual([0, 0, 0]);
  });

  it('puts the fins in drawing order with their weights, kinds and sides', () => {
    const model = buildFishModel(fakeScene());
    const firstX = column(model.fins, 'position', 0).filter((_, i) => i % 3 === 0);
    // fakeScene added the fins in reverse, at x = -1, -2, ...: caudal last, at x = -7. (The
    // +z pectoral at -1 also moved with its node; see the next test.)
    expect(firstX.slice(0, 6)).toEqual([-7, -6, -5, -4, -3, -2]);
    expect(column(model.fins, 'aFin', 0).slice(0, 3)).toEqual([0, 1, 1]);
    const kinds = column(model.fins, 'aFin', 1).filter((_, i) => i % 3 === 0);
    expect(kinds).toEqual([1, 1, 1, 3, 3, 2, 2]);
    const sides = column(model.fins, 'aFin', 2).filter((_, i) => i % 3 === 0);
    expect(sides).toEqual([0, 0, 0, -1, 1, -1, 1]);
    // Position along the rim from the UV's s; each stand-in fin's uvs are (0, 0), (1, 0), (0, 1).
    expect(column(model.fins, 'aFin', 3).slice(0, 3)).toEqual([0, 1, 0]);
    expect(model.fins.getAttribute('aFinSlope').itemSize).toBe(3);
    expect(model.fins.getAttribute('aAlongSlope').itemSize).toBe(3);
    // The body has no membrane: nothing along a rim, no slopes.
    expect(column(model.body, 'aFin', 3).every((x) => x === 0)).toBe(true);
    expect(column(model.body, 'aFinSlope', 0).every((x) => x === 0)).toBe(true);
  });

  it('gives the long fins control rays, in drawing order, and the pectorals none', () => {
    const model = buildFishModel(fakeScene());
    const { rays, nodes, normals } = model.finRays;
    expect(rays).toBe(7 + 5 + 5 + 2 + 2);
    expect(nodes.length).toBe(rays * RAY_NODES * 3);
    expect(normals.length).toBe(rays * 3);
    // aFinRay = (first ray + along * (count - 1), last ray, count - 1); stand-in along is 0, 1, 0.
    const ray = (i: number) =>
      [0, 1, 2].map((c) => model.fins.getAttribute('aFinRay').getComponent(i, c));
    let first = 0;
    for (const [k, name] of FIN_ORDER.entries()) {
      const count = FIN_RAYS[name] ?? 0;
      if (count === 0) {
        expect(ray(k * 3)).toEqual([-1, -1, -1]);
        continue;
      }
      expect(ray(k * 3)).toEqual([first, first + count - 1, count - 1]);
      expect(ray(k * 3 + 1)).toEqual([first + count - 1, first + count - 1, count - 1]);
      // The stand-in caudal is a triangle at x = -7: its rays lie in it, normal +z.
      if (name === 'fin.caudal') {
        expect(nodes[0]).toBeCloseTo(-7);
        expect(normals[2]).toBeCloseTo(1);
      }
      first += count;
    }
    // Each fin's rays carry its pliancy: the tail most, the pelvics least.
    expect(model.finRays.flex[0]).toBe(Math.fround(FIN_FLEX['fin.caudal'] as number));
    expect(model.finRays.flex[rays - 1]).toBe(Math.fround(FIN_FLEX['fin.pelvic.R'] as number));
    // The body moves with no control rays.
    expect(column(model.body, 'aFinRay', 1).every((x) => x === -1)).toBe(true);
  });

  it('bakes node transforms into the vertices and reads the pectoral hinge', () => {
    const model = buildFishModel(fakeScene());
    expect(model.pectoralHinge.toArray()).toEqual([0.06, -0.07, 0.084]);
    // The +z pectoral is the last fin; its first vertex sat at (-1, 0, 0) in its node.
    const position = model.fins.getAttribute('position');
    const last = position.count - 3;
    expect(position.getX(last)).toBeCloseTo(-1 + 0.06);
    expect(position.getZ(last)).toBeCloseTo(0.084);
  });

  it('clamps the fin texture from root to rim', () => {
    const model = buildFishModel(fakeScene());
    expect(model.textures.fin.wrapT).toBe(THREE.ClampToEdgeWrapping);
  });

  it('names the missing part when the model is incomplete', () => {
    const scene = fakeScene();
    const dorsal = scene.children.find((o) => o.userData.name === 'fin.dorsal');
    if (dorsal) scene.remove(dorsal);
    expect(() => buildFishModel(scene)).toThrow(/fin\.dorsal/);
  });
});

/**
 * A fan of rays laid out as multi_fan_fin in build_betta.py does: `rays` rays of `steps`
 * segments, ray v from `ray(v)`, uv = (v * width, t) and `_fin` = t.
 */
function fan(
  ray: (v: number) => [THREE.Vector3, THREE.Vector3],
  rays: number,
  steps: number,
  width: number,
  start = 0,
) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const fin: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < rays; i++) {
    const v = i / (rays - 1);
    const [root, rim] = ray(v);
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const p = root.clone().lerp(rim, t);
      positions.push(p.x, p.y, p.z);
      uvs.push(v * width, t);
      fin.push(t);
    }
  }
  for (let i = 0; i < rays - 1; i++) {
    for (let j = 0; j < steps; j++) {
      const a = start + i * (steps + 1) + j;
      const b = start + (i + 1) * (steps + 1) + j;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  return { positions, uvs, fin, index };
}

/** Several fans as one fin, laid out; also returns which fan each vertex came from. */
function layOut(fans: ReturnType<typeof fan>[]) {
  const positions = fans.flatMap((f) => f.positions);
  const uvs = fans.flatMap((f) => f.uvs);
  const layout = layOutFin(
    new THREE.Float32BufferAttribute(positions, 3),
    new THREE.Float32BufferAttribute(uvs, 2),
    fans.flatMap((f) => f.fin),
    fans.flatMap((f) => f.index),
  );
  const fanOf = fans.flatMap((f, k) => f.fin.map(() => k));
  return { layout, positions, fanOf };
}

const STEPS = 6;
/** Index of the first (root) vertex of ray `i`. */
const rayStart = (i: number) => i * (STEPS + 1);

describe('layOutFin', () => {
  it('runs along a single fin from its first ray to its last, 0 to 1', () => {
    // A dorsal: roots along the back, rays up and back; s spans 1.5 texture tiles.
    const dorsal = fan(
      (v) => [new THREE.Vector3(-v * 0.8, 0.2, 0), new THREE.Vector3(-0.1 - v * 0.7, 0.6, 0)],
      9,
      STEPS,
      1.5,
    );
    const { layout } = layOut([dorsal]);
    for (let i = 0; i < 9; i++) {
      for (let j = 0; j <= STEPS; j++) expect(layout.along[rayStart(i) + j]).toBeCloseTo(i / 8);
    }
  });

  it('reads a double tail as one rim, top to bottom, meeting at the midline', () => {
    // Two lobes from the end of the peduncle, each from its outer edge (v = 0) to the midline.
    const lobe = (upper: boolean, start: number) =>
      fan(
        (v) => {
          const sign = upper ? 1 : -1;
          const angle = (Math.PI / 2) * (1 + v * 0.95);
          const root = new THREE.Vector3(0, sign * 0.06 * (1 - v), 0);
          const rim = new THREE.Vector3(Math.cos(angle), sign * Math.sin(angle), 0)
            .multiplyScalar(0.5)
            .add(root);
          return [root, rim];
        },
        11,
        STEPS,
        1.125,
        start,
      );
    // Lower lobe first, as the model need not list them top to bottom.
    const lower = lobe(false, 0);
    const upper = lobe(true, lower.fin.length);
    const { layout, positions, fanOf } = layOut([lower, upper]);

    const rimOf = (k: number) =>
      fanOf
        .map((f, i) => ({ f, i }))
        .filter(({ f, i }) => f === k && i % (STEPS + 1) === STEPS)
        .map(({ i }) => ({ y: positions[i * 3 + 1] as number, along: layout.along[i] as number }));
    const rim = [...rimOf(1), ...rimOf(0)].sort((a, b) => b.y - a.y);
    for (const { along } of rim) {
      expect(along).toBeGreaterThanOrEqual(0);
      expect(along).toBeLessThanOrEqual(1);
    }
    // Top to bottom, the rim's position only grows: no jump back at the midline.
    for (let i = 1; i < rim.length; i++) {
      expect(rim[i]?.along).toBeGreaterThanOrEqual((rim[i - 1]?.along ?? 0) - 1e-6);
    }
    expect(rim[0]?.along).toBeCloseTo(0);
    expect(rim[rim.length - 1]?.along).toBeCloseTo(1);
    // Both lobes' inner edges sit at the middle of the rim.
    for (const k of [0, 1]) {
      expect(rimOf(k).at(-1)?.along).toBeCloseTo(0.5);
    }
  });

  it('gives the slope of the fin weight: from root to rim, one over the ray length', () => {
    // Straight rays of length 0.5 going up: _fin rises by 2 per model unit along +y.
    const plate = fan(
      (v) => [new THREE.Vector3(-v, 0, 0), new THREE.Vector3(-v, 0.5, 0)],
      5,
      STEPS,
      1,
    );
    const { layout } = layOut([plate]);
    const mid = rayStart(2) + 3;
    expect(layout.finSlope[mid * 3]).toBeCloseTo(0);
    expect(layout.finSlope[mid * 3 + 1]).toBeCloseTo(2);
    expect(layout.finSlope[mid * 3 + 2]).toBeCloseTo(0);
    // along grows by 1 over the fin's width of 1, toward -x where the later rays are.
    expect(layout.alongSlope[mid * 3]).toBeCloseTo(-1);
    expect(layout.alongSlope[mid * 3 + 1]).toBeCloseTo(0);
  });
});

describe('sampleFinRays', () => {
  const sample = (fans: ReturnType<typeof fan>[], count: number) => {
    const { layout, positions } = layOut(fans);
    const normals = positions.map((_, i) => (i % 3 === 2 ? 1 : 0));
    return sampleFinRays(
      new THREE.Float32BufferAttribute(positions, 3),
      new THREE.Float32BufferAttribute(normals, 3),
      fans.flatMap((f) => f.fin),
      layout.along,
      count,
    );
  };

  it('puts each ray along the rim, its nodes evenly from root to rim', () => {
    // Straight rays from (-v, 0) up to (-v, 0.6): ray k of 3 sits at v = k / 2.
    const plate = fan(
      (v) => [new THREE.Vector3(-v, 0, 0), new THREE.Vector3(-v, 0.6, 0)],
      9,
      STEPS,
      1,
    );
    const { nodes, normals } = sample([plate], 3);
    for (let r = 0; r < 3; r++) {
      for (let j = 0; j < RAY_NODES; j++) {
        const o = (r * RAY_NODES + j) * 3;
        expect(nodes[o]).toBeCloseTo(-r / 2);
        expect(nodes[o + 1]).toBeCloseTo((0.6 * j) / (RAY_NODES - 1));
      }
      expect(Array.from(normals.slice(r * 3, r * 3 + 3))).toEqual([0, 0, 1]);
    }
  });

  it('puts the middle ray of a double tail where the lobes meet', () => {
    // Two lobes from a common root line, fanning up and down from the midline.
    const lobe = (sign: number, start: number) =>
      fan(
        (v) => {
          const root = new THREE.Vector3(0, sign * 0.05 * (1 - v), 0);
          const rim = new THREE.Vector3(-0.5, sign * 0.5 * (1 - v), 0);
          return [root, rim];
        },
        5,
        STEPS,
        1,
        start,
      );
    const upper = lobe(1, 0);
    const lower = lobe(-1, upper.fin.length);
    const { nodes } = sample([upper, lower], 3);
    const middle = RAY_NODES * 3;
    // Both inner edges lie on the midline: the middle ray runs straight back along it.
    expect(nodes[middle + 1]).toBeCloseTo(0);
    expect(nodes[middle + (RAY_NODES - 1) * 3]).toBeCloseTo(-0.5);
    expect(nodes[middle + (RAY_NODES - 1) * 3 + 1]).toBeCloseTo(0);
    // The outer rays are the top and bottom edges.
    expect(nodes[(RAY_NODES - 1) * 3 + 1]).toBeCloseTo(0.5);
    expect(nodes[(2 * RAY_NODES + RAY_NODES - 1) * 3 + 1]).toBeCloseTo(-0.5);
  });
});
