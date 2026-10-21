import * as THREE from 'three';
import { cellCentre, noveltyOf, PLACE_CELLS, PLACE_COLUMNS, PLACE_ROWS } from '../sim/memory';
import type { TankBounds, WorldView } from '../sim/world';

/**
 * Debug-only overlays in the tank: the field of view with its blind spot, the lateral line's
 * reach, the pointer on the glass, the last known position and the behavior's target. Built
 * once; each frame only moves and recolours them.
 */
export interface DebugMarkers {
  readonly group: THREE.Group;
  update(world: WorldView, fish: THREE.Object3D, timeSec: number): void;
  dispose(): void;
}

const ARC_SEGMENTS = 48;
const RING_SEGMENTS = 64;
/** Fan radius in body lengths; only a guide, vision itself has no range limit. */
const FAN_RADIUS = 2;

const COLOR_VIEW = 0x6fd3ff;
const COLOR_BLIND = 0xff5a5a;
const COLOR_LATERAL = 0x9a8cff;
const COLOR_SEEN = 0x6dff8a;
const COLOR_FELT = 0xffc94d;
const COLOR_NONE = 0x8a94a6;
const COLOR_MEMORY = 0xff8ad8;
const COLOR_TARGET = 0xffd23f;
/** Place memory (warm) and corners the fish has not seen lately (cool), on the front glass. */
const COLOR_GOOD_PLACE = new THREE.Color(0xff9a3c);
const COLOR_NEW_PLACE = new THREE.Color(0x3c8cff);
const cellColor = new THREE.Color();
const cellDummy = new THREE.Object3D();

function lineMaterial(color: number, opacity = 0.8): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    fog: false,
  });
}

/** A horizontal wedge in the fish's local frame (forward = +x), from angle `from` to `to`. */
function wedge(from: number, to: number, radius: number): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [new THREE.Vector3()];
  for (let i = 0; i <= ARC_SEGMENTS; i++) {
    const a = from + ((to - from) * i) / ARC_SEGMENTS;
    // Positive angles turn toward -z, the same way yaw does.
    points.push(new THREE.Vector3(Math.cos(a) * radius, 0, -Math.sin(a) * radius));
  }
  points.push(new THREE.Vector3());
  return new THREE.BufferGeometry().setFromPoints(points);
}

function ring(radius: number): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= RING_SEGMENTS; i++) {
    const a = (i / RING_SEGMENTS) * Math.PI * 2;
    points.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

export function createDebugMarkers(): DebugMarkers {
  const group = new THREE.Group();
  group.visible = false;
  group.renderOrder = 10;

  const senses = new THREE.Group();
  let fov = 0;
  const viewMaterial = lineMaterial(COLOR_VIEW, 0.45);
  const blindMaterial = lineMaterial(COLOR_BLIND, 0.8);
  const lateralMaterial = lineMaterial(COLOR_LATERAL, 0.3);
  const view = new THREE.Line(new THREE.BufferGeometry(), viewMaterial);
  const blind = new THREE.Line(new THREE.BufferGeometry(), blindMaterial);
  // The field of view is a cone; the camera looks at the tank edge-on, so a horizontal fan alone
  // reads as a line. The same fan stood upright (rotated about the forward axis) shows it.
  const viewUpright = new THREE.Line(view.geometry, viewMaterial);
  const blindUpright = new THREE.Line(blind.geometry, blindMaterial);
  viewUpright.rotation.x = Math.PI / 2;
  blindUpright.rotation.x = Math.PI / 2;
  let lateralRange = 0;
  const lateral = new THREE.Line(new THREE.BufferGeometry(), lateralMaterial);
  senses.add(view, blind, viewUpright, blindUpright, lateral);

  const pointerMaterial = lineMaterial(COLOR_NONE, 1);
  const pointer = new THREE.Line(ring(1), pointerMaterial);
  // The ring lies flat on the glass, facing the camera.
  pointer.rotation.x = Math.PI / 2;

  const memoryMaterial = new THREE.MeshBasicMaterial({
    color: COLOR_MEMORY,
    wireframe: true,
    transparent: true,
    depthTest: false,
    fog: false,
  });
  const memory = new THREE.Mesh(new THREE.OctahedronGeometry(1), memoryMaterial);

  const targetMaterial = new THREE.MeshBasicMaterial({
    color: COLOR_TARGET,
    wireframe: true,
    fog: false,
  });
  const target = new THREE.Mesh(new THREE.OctahedronGeometry(1), targetMaterial);

  const placeMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const places = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), placeMaterial, PLACE_CELLS);
  places.frustumCulled = false;
  let placesFor: TankBounds | null = null;

  /** Lays the cells out on the front glass, once per tank. */
  function layoutPlaces(bounds: TankBounds): void {
    if (placesFor === bounds) return;
    placesFor = bounds;
    const w = ((2 * bounds.halfWidth) / PLACE_COLUMNS) * 0.94;
    const h = ((2 * bounds.halfHeight) / PLACE_ROWS) * 0.94;
    for (let cell = 0; cell < PLACE_CELLS; cell++) {
      const c = cellCentre(cell, bounds);
      cellDummy.position.set(c.x, c.y, bounds.halfDepth - 0.01);
      cellDummy.scale.set(w, h, 1);
      cellDummy.updateMatrix();
      places.setMatrixAt(cell, cellDummy.matrix);
    }
    places.instanceMatrix.needsUpdate = true;
  }

  group.add(senses, pointer, memory, target, places);

  function rebuild(fieldOfView: number, range: number, bl: number): void {
    if (fieldOfView !== fov) {
      fov = fieldOfView;
      const half = fov / 2;
      view.geometry.dispose();
      blind.geometry.dispose();
      view.geometry = wedge(-half, half, FAN_RADIUS);
      blind.geometry = wedge(half, Math.PI * 2 - half, FAN_RADIUS);
      viewUpright.geometry = view.geometry;
      blindUpright.geometry = blind.geometry;
    }
    if (range !== lateralRange) {
      lateralRange = range;
      lateral.geometry.dispose();
      lateral.geometry = ring(range);
    }
    senses.scale.setScalar(bl);
  }

  return {
    group,
    update(world, fish, timeSec) {
      if (!group.visible) return;
      const { perception: p, behavior } = world.fish;
      const bl = world.tuning.bodyLength;
      rebuild(world.mindTuning.fieldOfView, world.mindTuning.lateralRange, bl);
      senses.position.copy(fish.position);
      // Yaw and pitch (the cone points where the eyes do), not the swim roll.
      senses.rotation.set(0, fish.rotation.y, fish.rotation.z, 'YZX');
      lateralMaterial.opacity = 0.2 + 0.8 * p.lateral;

      pointer.visible = p.hasPointer;
      if (p.hasPointer) {
        pointer.position.set(p.pointer.x, p.pointer.y, p.pointer.z);
        pointer.scale.setScalar(bl * (p.present ? 0.25 : 0.15));
        pointerMaterial.color.setHex(
          p.sense === 'seen' ? COLOR_SEEN : p.sense === 'felt' ? COLOR_FELT : COLOR_NONE,
        );
      }

      memory.visible = p.lastKnownConfidence > 0;
      if (memory.visible) {
        memory.position.set(p.lastKnown.x, p.lastKnown.y, p.lastKnown.z);
        memory.scale.setScalar(bl * (0.08 + 0.17 * p.lastKnownConfidence));
        memoryMaterial.opacity = 0.3 + 0.7 * p.lastKnownConfidence;
        memory.rotation.y = -timeSec;
      }

      target.position.set(behavior.target.x, behavior.target.y, behavior.target.z);
      target.scale.setScalar(0.1 * bl);
      target.rotation.y = timeSec;

      layoutPlaces(world.bounds);
      const learned = world.fish.memory;
      for (let cell = 0; cell < PLACE_CELLS; cell++) {
        const good = Math.min((learned.place[cell] ?? 0) / 2, 1);
        const fresh = 0.5 * noveltyOf(learned, cell);
        cellColor.setRGB(
          COLOR_GOOD_PLACE.r * good + COLOR_NEW_PLACE.r * fresh,
          COLOR_GOOD_PLACE.g * good + COLOR_NEW_PLACE.g * fresh,
          COLOR_GOOD_PLACE.b * good + COLOR_NEW_PLACE.b * fresh,
        );
        places.setColorAt(cell, cellColor);
      }
      if (places.instanceColor) places.instanceColor.needsUpdate = true;
    },
    dispose() {
      for (const line of [view, blind, lateral, pointer]) line.geometry.dispose();
      memory.geometry.dispose();
      target.geometry.dispose();
      places.geometry.dispose();
      places.dispose();
      for (const material of [
        viewMaterial,
        blindMaterial,
        lateralMaterial,
        pointerMaterial,
        memoryMaterial,
        targetMaterial,
        placeMaterial,
      ]) {
        material.dispose();
      }
    },
  };
}
