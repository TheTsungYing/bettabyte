import * as THREE from 'three';
import { clamp, smoothstep } from '../sim/math';
import type { WorldView } from '../sim/world';
import type { Tank } from './tank';

const PELLET_RADIUS = 0.009;
const PELLET_COLOR = 0x8a3a1c;
/** Settled pellets shrink away over their last this-many seconds. */
const DISSOLVE_SEC = 20;
const SETTLED_LIFE_SEC = 300;

/** Tap rings on the glass: how many at once, how long, how big. */
const TAP_RINGS = 3;
const TAP_SEC = 0.5;
const TAP_RADIUS = 0.09;
/** Bubbles from the gills: how many at once, rise speed (sim units/s). */
const BUBBLES = 3;
const BUBBLE_RISE = 0.18;
const BUBBLE_RADIUS = 0.006;

export interface Effects {
  readonly group: THREE.Group;
  /** Starts effects for new sim events and moves pellets, rings and bubbles. */
  update(world: WorldView, timeSec: number): void;
  dispose(): void;
}

interface Timed {
  mesh: THREE.Mesh;
  start: number;
  active: boolean;
}

const dummy = new THREE.Object3D();

/**
 * Short-lived things in the water: pellets, rings where the glass was tapped, bubbles from the
 * gills, and (through the tank) ripples on the surface. Everything is pooled.
 */
export function createEffects(tank: Tank): Effects {
  const group = new THREE.Group();

  const pelletGeometry = new THREE.SphereGeometry(PELLET_RADIUS, 8, 6);
  const pelletMaterial = new THREE.MeshStandardMaterial({ color: PELLET_COLOR, roughness: 0.8 });
  const pellets = new THREE.InstancedMesh(pelletGeometry, pelletMaterial, 15);
  pellets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pellets.frustumCulled = false;
  group.add(pellets);

  const ringGeometry = new THREE.PlaneGeometry(2, 2);
  const ringMaterials: THREE.ShaderMaterial[] = [];
  const rings: Timed[] = [];
  for (let i = 0; i < TAP_RINGS; i++) {
    const material = new THREE.ShaderMaterial({
      uniforms: { uAge: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uAge;
        varying vec2 vUv;
        void main() {
          float d = length( vUv );
          float edge = 0.3 + 0.65 * uAge;
          float ring = exp( -pow( ( d - edge ) / 0.07, 2.0 ) );
          float alpha = ring * 0.35 * ( 1.0 - uAge );
          gl_FragColor = vec4( vec3( 0.75, 0.9, 0.95 ), alpha );
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    ringMaterials.push(material);
    const mesh = new THREE.Mesh(ringGeometry, material);
    mesh.visible = false;
    mesh.renderOrder = 3;
    mesh.scale.setScalar(TAP_RADIUS);
    group.add(mesh);
    rings.push({ mesh, start: 0, active: false });
  }

  const bubbleGeometry = new THREE.SphereGeometry(BUBBLE_RADIUS, 10, 8);
  const bubbleMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xeaf6ff,
    roughness: 0.05,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const bubbles: (Timed & { x: number; y: number; z: number })[] = [];
  for (let i = 0; i < BUBBLES; i++) {
    const mesh = new THREE.Mesh(bubbleGeometry, bubbleMaterial);
    mesh.visible = false;
    group.add(mesh);
    bubbles.push({ mesh, start: 0, active: false, x: 0, y: 0, z: 0 });
  }

  let seen = 0;
  let nextRing = 0;
  let nextBubble = 0;

  function startEvents(world: WorldView, timeSec: number): void {
    const { events } = world;
    if (events.latest <= seen) return;
    // After a long gap (or on the first frame) only the newest few still matter.
    const from = Math.max(seen + 1, events.latest - events.events.length + 1);
    for (let seq = from; seq <= events.latest; seq++) {
      const event = events.events[seq % events.events.length];
      if (!event || event.seq !== seq) continue;
      // Events carry sim time; the render clock trails it by up to a tick, so start them now.
      switch (event.kind) {
        case 'gulp':
          tank.addRipple(event.x, event.z, timeSec, 1);
          break;
        case 'splash':
          tank.addRipple(event.x, event.z, timeSec, 0.7);
          break;
        case 'tap': {
          const ring = rings[nextRing] as Timed;
          nextRing = (nextRing + 1) % TAP_RINGS;
          ring.active = true;
          ring.start = timeSec;
          ring.mesh.position.set(event.x, event.y, event.z + 0.002);
          ring.mesh.visible = true;
          break;
        }
        case 'bubble': {
          const bubble = bubbles[nextBubble] as (typeof bubbles)[number];
          nextBubble = (nextBubble + 1) % BUBBLES;
          bubble.active = true;
          bubble.start = timeSec;
          bubble.x = event.x;
          bubble.y = event.y;
          bubble.z = event.z;
          bubble.mesh.visible = true;
          break;
        }
      }
    }
    seen = events.latest;
  }

  return {
    group,
    update(world, timeSec) {
      startEvents(world, timeSec);

      let i = 0;
      for (const pellet of world.food.pellets) {
        const p = pellet.position;
        let scale = 0;
        let y = p.y;
        if (pellet.stage !== 'free') {
          scale = 1;
          if (pellet.stage === 'settled') {
            y = Math.max(tank.floorAt(p.x, p.z) + PELLET_RADIUS * 0.6, p.y);
            scale = 1 - smoothstep(SETTLED_LIFE_SEC - DISSOLVE_SEC, SETTLED_LIFE_SEC, pellet.age);
          }
        }
        dummy.position.set(p.x, y, p.z);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        pellets.setMatrixAt(i++, dummy.matrix);
      }
      pellets.instanceMatrix.needsUpdate = true;

      for (let k = 0; k < TAP_RINGS; k++) {
        const ring = rings[k] as Timed;
        if (!ring.active) continue;
        const age = (timeSec - ring.start) / TAP_SEC;
        if (age >= 1 || age < 0) {
          ring.active = false;
          ring.mesh.visible = false;
          continue;
        }
        (ringMaterials[k] as THREE.ShaderMaterial).uniforms.uAge.value = age;
      }

      const surfaceY = world.decor.surfaceY;
      for (const bubble of bubbles) {
        if (!bubble.active) continue;
        const t = timeSec - bubble.start;
        const y = bubble.y + BUBBLE_RISE * t;
        if (y >= surfaceY || t < 0) {
          bubble.active = false;
          bubble.mesh.visible = false;
          if (t >= 0) tank.addRipple(bubble.x, bubble.z, timeSec, 0.35);
          continue;
        }
        // A bubble wobbles a little as it rises, and swells a touch near the top.
        const wobble = 0.004 * Math.sin(t * 9);
        bubble.mesh.position.set(bubble.x + wobble, y, bubble.z);
        bubble.mesh.scale.setScalar(1 + 0.3 * clamp((y - bubble.y) / 0.5, 0, 1));
      }
    },
    dispose() {
      pelletGeometry.dispose();
      pelletMaterial.dispose();
      pellets.dispose();
      ringGeometry.dispose();
      for (const material of ringMaterials) material.dispose();
      bubbleGeometry.dispose();
      bubbleMaterial.dispose();
    },
  };
}
