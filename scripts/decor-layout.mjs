// Writes the decor the wallpaper would build (src/render/decor-layout.ts) as JSON, so review
// renders in Blender (scripts/blender/review_decor.py) show the plant exactly as laid out at run
// time, seen from the wallpaper's camera. Dev only; never bundled.
//
//   node scripts/decor-layout.mjs [model.glb] [out.json]
//
// Defaults: assets/decor/decor.glb, and <temp>/bettabyte-review/decor-layout.json.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer, createServerModuleRunner } from 'vite';

const modelPath = process.argv[2] ?? 'assets/decor/decor.glb';
const outPath = process.argv[3] ?? join(tmpdir(), 'bettabyte-review', 'decor-layout.json');

/** The glTF JSON chunk of a .glb. */
function gltfJson(path) {
  const glb = readFileSync(path);
  const length = glb.readUInt32LE(12);
  return JSON.parse(glb.subarray(20, 20 + length).toString('utf8'));
}

const server = await createServer({
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
});
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });
try {
  const { readDecorParts } = await runner.import('/src/render/decor-model.ts');
  const { layoutDecor, stemGeometry } = await runner.import('/src/render/decor-layout.ts');
  const { createDecor } = await runner.import('/src/sim/decor.ts');
  const { DEFAULT_FISH_TUNING } = await runner.import('/src/sim/tuning.ts');
  const { DEFAULT_TANK_BOUNDS } = await runner.import('/src/sim/world.ts');
  const { createFloor } = await runner.import('/src/render/tank.ts');
  const { frameTank } = await runner.import('/src/render/renderer.ts');
  const THREE = await runner.import('three');

  const extras = {};
  for (const node of gltfJson(modelPath).nodes) extras[node.name] = node.extras ?? {};
  const parts = readDecorParts((name) => extras[name]);

  const bounds = DEFAULT_TANK_BOUNDS;
  const bl = DEFAULT_FISH_TUNING.bodyLength;
  const decor = createDecor(bounds, DEFAULT_FISH_TUNING);
  const floorAt = createFloor(bounds);
  const layout = layoutDecor(decor, bounds, bl, parts, floorAt);
  const stems = stemGeometry(layout.stems);

  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 30);
  frameTank(camera, bounds);

  // The sand under the plant and the hammock, sampled on a grid.
  const floor = { x: [-1.8, 1.8], z: [-0.9, 0.7], nx: 73, nz: 33, heights: [] };
  for (let j = 0; j < floor.nz; j++) {
    for (let i = 0; i < floor.nx; i++) {
      const x = floor.x[0] + ((floor.x[1] - floor.x[0]) * i) / (floor.nx - 1);
      const z = floor.z[0] + ((floor.z[1] - floor.z[0]) * j) / (floor.nz - 1);
      floor.heights.push(floorAt(x, z));
    }
  }

  const out = {
    // Three.js world space: +y up, the camera on +z looking toward -z. Matrices column-major.
    bodyLength: bl,
    bounds,
    camera: {
      matrix: camera.matrixWorld.elements,
      fovDeg: camera.fov,
      aspect: camera.aspect,
    },
    leaves: layout.leaves.map((leaf) => ({
      part: leaf.part,
      matrix: leaf.matrix.elements,
      sway: leaf.sway,
      tint: leaf.tint.toArray(),
    })),
    plant: layout.plant.elements,
    cup: layout.cup.elements,
    stems: {
      positions: Array.from(stems.getAttribute('position').array),
      uvs: Array.from(stems.getAttribute('uv').array),
      indices: Array.from(stems.getIndex().array),
    },
    perches: decor.perches.map((p) => ({ kind: p.kind, position: p.position, yaw: p.yaw })),
    obstacles: decor.obstacles,
    floor,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(out));
  console.log(`${outPath}: ${layout.leaves.length} leaves, ${layout.stems.length} stems`);
} finally {
  await runner.close();
  await server.close();
}
