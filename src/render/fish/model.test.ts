import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildFishModel, FIN_ORDER, FinKind, partRole } from './model';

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
