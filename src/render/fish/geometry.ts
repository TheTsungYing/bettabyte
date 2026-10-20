import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../../sim/math';
import type { FishAppearance } from './appearance';
import { FIN_RAYS_PER_REPEAT } from './textures';

/** `aFin.y`: which part a vertex belongs to; the deform shader animates each kind differently. */
export const FinKind = {
  body: 0,
  /** Dorsal, anal and caudal: follow the body wave, trailing behind it. */
  median: 1,
  pectoral: 2,
  pelvic: 3,
} as const;

export interface Section {
  halfHeight: number;
  halfWidth: number;
  centerY: number;
}

/** Model-space x of body coordinate u (head toward +x). */
export function xOfU(u: number, a: FishAppearance): number {
  return a.pivot - u;
}

function taper(u: number, deepestAt: number, peduncle: number): number {
  if (u <= 0) return 0;
  // A blunt, rounded head rather than a pointed nose.
  if (u <= deepestAt) return Math.sqrt(1 - (1 - u / deepestAt) ** 2.2);
  const t = clamp((u - deepestAt) / (1 - deepestAt), 0, 1);
  return lerp(1, peduncle, t ** 1.2);
}

/** Cross-section of the body at u in [0, 1]. */
export function bodySection(u: number, a: FishAppearance, out: Section): Section {
  const b = a.body;
  out.halfHeight = b.halfHeight * taper(u, b.deepestAt, b.peduncleHeight);
  // The snout is blunter across than it is tall.
  out.halfWidth = b.halfWidth * taper(Math.min(u * 1.15, 1), b.deepestAt, b.peduncleWidth);
  // Upturned mouth, fuller belly.
  out.centerY = 0.018 * (1 - u) ** 2 - 0.012 * Math.sin(Math.PI * u);
  return out;
}

class MeshBuilder {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly fins: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  private readonly colorSize: 3 | 4;

  constructor(colorSize: 3 | 4) {
    this.colorSize = colorSize;
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  vertex(
    x: number,
    y: number,
    z: number,
    color: THREE.Color,
    alpha: number,
    fin: readonly number[],
    uvX = 0,
    uvY = 0,
  ): number {
    this.positions.push(x, y, z);
    this.uvs.push(uvX, uvY);
    this.colors.push(color.r, color.g, color.b);
    if (this.colorSize === 4) this.colors.push(alpha);
    this.fins.push(fin[0] ?? 0, fin[1] ?? 0, fin[2] ?? 0);
    return this.vertexCount - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /**
   * A (cols+1) x (rows+1) grid: s runs along the fin base, w from the base (0) to the rim (1).
   * `rays` sets how many fin rays the texture draws across it.
   */
  sheet(
    cols: number,
    rows: number,
    kind: number,
    side: number,
    rays: number,
    point: (s: number, w: number, out: THREE.Vector3) => void,
    paint: (s: number, w: number, out: THREE.Color) => number,
  ): void {
    const first = this.vertexCount;
    const p = new THREE.Vector3();
    const c = new THREE.Color();
    for (let j = 0; j <= rows; j++) {
      const w = j / rows;
      for (let i = 0; i <= cols; i++) {
        const s = i / cols;
        point(s, w, p);
        const alpha = paint(s, w, c);
        this.vertex(p.x, p.y, p.z, c, alpha, [w, kind, side], (s * rays) / FIN_RAYS_PER_REPEAT, w);
      }
    }
    const stride = cols + 1;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = first + j * stride + i;
        this.triangle(a, a + 1, a + stride);
        this.triangle(a + 1, a + stride + 1, a + stride);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, this.colorSize));
    geometry.setAttribute('aFin', new THREE.Float32BufferAttribute(this.fins, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    // The deform shader moves vertices well outside the rest pose; never cull the fish.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(-0.3, 0, 0), 2);
    return geometry;
  }
}

/** A flatter back and a rounder belly than a plain ellipse. */
const BACK_FULLNESS = 0.9;
const BELLY_FULLNESS = 1.1;
const BODY_RINGS = 56;
const BODY_SIDES = 28;
const BODY: readonly number[] = [0, FinKind.body, 0];

/** Spacing along the body: denser at the rounded head than along the flank. */
function ringU(i: number): number {
  const t = i / BODY_RINGS;
  return 0.5 * t + 0.5 * (1 - Math.cos((Math.PI / 2) * t));
}

/** Bulges on the rest surface: the eye sockets and the rim of the gill cover. */
function surfaceBulge(u: number, phi: number, a: FishAppearance): number {
  const eyeSide = Math.min(Math.abs(phi - EYE_PHI), Math.abs(phi - (Math.PI * 2 - EYE_PHI)));
  const socket = 0.14 * Math.exp(-(((u - a.eye.at) / 0.045) ** 2) - (eyeSide / 0.4) ** 2);
  const gill = 0.2 + 0.03 * Math.abs(Math.cos(phi));
  const cover =
    0.035 *
    smoothstep(gill - 0.07, gill - 0.005, u) *
    (1 - smoothstep(gill - 0.005, gill + 0.01, u));
  return 1 + socket + cover;
}

/** Angle around the body (from the top) where the eyes sit. */
const EYE_PHI = Math.acos(0.28);

export function buildBodyGeometry(a: FishAppearance): THREE.BufferGeometry {
  const builder = new MeshBuilder(3);
  const section: Section = { halfHeight: 0, halfWidth: 0, centerY: 0 };
  const head = new THREE.Color(a.colors.head);
  const back = new THREE.Color(a.colors.back);
  const flank = new THREE.Color(a.colors.flank);
  const belly = new THREE.Color(a.colors.belly);
  const color = new THREE.Color();

  bodySection(0, a, section);
  const tip = builder.vertex(xOfU(0, a), section.centerY, 0, head, 1, BODY, 0, 0.5);

  // One extra column per ring duplicates the first, so the texture can wrap without a smear.
  const columns = BODY_SIDES + 1;
  for (let i = 1; i <= BODY_RINGS; i++) {
    const u = ringU(i);
    bodySection(u, a, section);
    const mask = 0.8 * (1 - smoothstep(0.04, 0.34, u));
    for (let j = 0; j < columns; j++) {
      const phi = (j / BODY_SIDES) * Math.PI * 2;
      const up = Math.cos(phi);
      const bulge = surfaceBulge(u, phi, a);
      color.copy(flank);
      color.lerp(back, smoothstep(0.15, 0.95, up));
      color.lerp(belly, 0.6 * smoothstep(0.3, 1, -up));
      color.lerp(head, mask);
      builder.vertex(
        xOfU(u, a),
        section.centerY +
          section.halfHeight * up * (up > 0 ? BACK_FULLNESS : BELLY_FULLNESS) * bulge,
        section.halfWidth * Math.sin(phi) * bulge,
        color,
        1,
        BODY,
        u,
        j / BODY_SIDES,
      );
    }
  }

  const ring = (i: number, j: number) => 1 + (i - 1) * columns + j;
  // Counter-clockwise seen from outside: phi runs from the back (+y) toward the +z flank.
  for (let j = 0; j < BODY_SIDES; j++) builder.triangle(tip, ring(1, j), ring(1, j + 1));
  for (let i = 1; i < BODY_RINGS; i++) {
    for (let j = 0; j < BODY_SIDES; j++) {
      const a0 = ring(i, j);
      const a1 = ring(i, j + 1);
      const b0 = ring(i + 1, j);
      const b1 = ring(i + 1, j + 1);
      builder.triangle(a0, b0, a1);
      builder.triangle(a1, b0, b1);
    }
  }
  bodySection(1, a, section);
  const cap = builder.vertex(xOfU(1, a), section.centerY, 0, flank, 1, BODY, 1, 0.5);
  for (let j = 0; j < BODY_SIDES; j++) {
    builder.triangle(cap, ring(BODY_RINGS, j + 1), ring(BODY_RINGS, j));
  }
  const geometry = builder.build();
  weldSeamNormals(geometry, BODY_RINGS, columns);
  return geometry;
}

/** The duplicated seam columns got separate normals; average them so no crease shows. */
function weldSeamNormals(geometry: THREE.BufferGeometry, rings: number, columns: number): void {
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  for (let i = 1; i <= rings; i++) {
    const first = 1 + (i - 1) * columns;
    const last = first + columns - 1;
    n.set(
      normal.getX(first) + normal.getX(last),
      normal.getY(first) + normal.getY(last),
      normal.getZ(first) + normal.getZ(last),
    ).normalize();
    normal.setXYZ(first, n.x, n.y, n.z);
    normal.setXYZ(last, n.x, n.y, n.z);
  }
  normal.needsUpdate = true;
}

/** Static waves along a fin's rim, uneven so they read as soft folds rather than a pattern. */
function ruffle(s: number, w: number, rays: number): number {
  return 0.03 * w ** 3 * Math.sin(s * rays * Math.PI + 0.9 * Math.sin(s * 5.3));
}

/**
 * Fin colouring: deepens to the edge colour near the rim, with faint ray stripes. `softEnds`
 * fades the first and last rays, so fins that overlap the tail do not draw hard lines across it.
 */
function finPainter(a: FishAppearance, softEnds = false) {
  const base = new THREE.Color(a.colors.finBase);
  const edge = new THREE.Color(a.colors.finEdge);
  const dusk = new THREE.Color(a.colors.finBase).lerp(new THREE.Color(0x000000), 0.6);
  return (s: number, w: number, out: THREE.Color): number => {
    // Blue darkens before the red rim starts, so the blend never passes through purple.
    out
      .copy(base)
      .lerp(dusk, smoothstep(0.55, 0.75, w))
      .lerp(edge, smoothstep(0.74, 0.88, w));
    const ends = softEnds ? smoothstep(0, 0.12, s) * (1 - smoothstep(0.75, 1, s)) : 1;
    return lerp(a.finAlphaBase, a.finAlphaEdge, w ** 1.4) * (w > 0.94 ? 0.7 : 1) * ends;
  };
}

export function buildFinGeometry(a: FishAppearance): THREE.BufferGeometry {
  const builder = new MeshBuilder(4);
  const section: Section = { halfHeight: 0, halfWidth: 0, centerY: 0 };
  const deg = Math.PI / 180;

  // Pectorals first and the caudal last: a fixed order that suits the usual side view, since
  // the fins do not write depth and are not sorted against each other.
  const pectoral = new THREE.Color(a.colors.pectoral);
  bodySection(a.pectoral.at, a, section);
  const pecBase = {
    x: xOfU(a.pectoral.at, a),
    y: section.centerY - section.halfHeight * 0.2,
    z: section.halfWidth * 0.95,
  };
  for (const side of [-1, 1]) {
    const outX = -Math.cos(30 * deg);
    const outZ = side * Math.sin(30 * deg);
    builder.sheet(
      10,
      6,
      FinKind.pectoral,
      side,
      6,
      (s, w, out) => {
        const angle = lerp(40, -40, s) * deg;
        const reach = a.pectoral.length * w * (0.75 + 0.25 * Math.cos(angle * 1.5));
        out.set(
          pecBase.x + reach * Math.cos(angle) * outX,
          pecBase.y + (s - 0.5) * 0.04 * (1 - w) + reach * Math.sin(angle),
          side * pecBase.z + reach * Math.cos(angle) * outZ,
        );
      },
      (_s, w, out) => {
        out.copy(pectoral);
        return lerp(0.34, 0.1, w);
      },
    );
  }

  const pelvicPaint = finPainter(a);
  bodySection(a.pelvic.at, a, section);
  for (const side of [-1, 1]) {
    const x0 = xOfU(a.pelvic.at, a);
    const y0 = section.centerY - section.halfHeight * BELLY_FULLNESS * 0.85;
    const z0 = side * section.halfWidth * 0.5;
    builder.sheet(
      2,
      12,
      FinKind.pelvic,
      side,
      2,
      (s, w, out) => {
        const length = a.pelvic.length * w;
        const width = a.pelvic.width * (1 - 0.75 * w);
        out.set(
          x0 - Math.sin(38 * deg) * length + (s - 0.5) * width,
          y0 - Math.cos(38 * deg) * length,
          z0 + side * 0.18 * length,
        );
      },
      pelvicPaint,
    );
  }

  const anal = a.anal;
  builder.sheet(
    48,
    14,
    FinKind.median,
    0,
    16,
    (s, w, out) => {
      const u = lerp(anal.from, anal.to, s);
      bodySection(Math.min(u, 1), a, section);
      const baseY = section.centerY - section.halfHeight * BELLY_FULLNESS * 0.95;
      const angle = lerp(15, 50, s) * deg;
      const length = lerp(anal.lengthFront, anal.lengthBack, s ** 0.7) * w;
      out.set(
        xOfU(u, a) - Math.sin(angle) * length,
        baseY - Math.cos(angle) * length,
        0.012 * w * w * Math.sin(Math.PI * s) + ruffle(s, w, 16),
      );
    },
    finPainter(a, true),
  );

  const dorsal = a.dorsal;
  builder.sheet(
    36,
    12,
    FinKind.median,
    0,
    12,
    (s, w, out) => {
      const u = lerp(dorsal.from, dorsal.to, s);
      bodySection(Math.min(u, 1), a, section);
      const baseY = section.centerY + section.halfHeight * BACK_FULLNESS * 0.95;
      const angle = lerp(25, 62, s) * deg;
      // Rounded top: the rays lengthen toward the back, then the rim curves over.
      const length =
        lerp(dorsal.lengthFront, dorsal.lengthBack, Math.sin((Math.PI / 2) * s) ** 1.3) * w;
      out.set(
        xOfU(u, a) - Math.sin(angle) * length,
        baseY + Math.cos(angle) * length,
        -0.01 * w * w * Math.sin(Math.PI * s) + ruffle(s, w, 12),
      );
    },
    finPainter(a, true),
  );

  const caudal = a.caudal;
  bodySection(1, a, section);
  // The fin's base wraps the end of the peduncle, so body and tail blend instead of butting.
  const peduncleX = xOfU(0.97, a);
  const peduncleY = section.centerY;
  const peduncleHalf = section.halfHeight * 1.05;
  builder.sheet(
    56,
    16,
    FinKind.median,
    0,
    22,
    (s, w, out) => {
      const angle = lerp(caudal.spreadUp, -caudal.spreadDown, s) * deg;
      // Scalloped rim where the rays end.
      const radius = caudal.radius * (1 + 0.012 * Math.cos(s * 22 * Math.PI * 2));
      const baseY = peduncleY + lerp(peduncleHalf, -peduncleHalf, s);
      const edgeX = peduncleX - radius * Math.cos(angle);
      const edgeY = peduncleY + radius * Math.sin(angle);
      out.set(
        lerp(peduncleX, edgeX, w),
        lerp(baseY, edgeY, w),
        0.015 * w * w * Math.sin(Math.PI * s) + ruffle(s, w, 22),
      );
    },
    finPainter(a),
  );

  return builder.build();
}

/** Where the pectoral fins hinge, for the flutter in the deform shader (z for the +z fin). */
export function pectoralHinge(a: FishAppearance): THREE.Vector3 {
  const section = bodySection(a.pectoral.at, a, { halfHeight: 0, halfWidth: 0, centerY: 0 });
  return new THREE.Vector3(
    xOfU(a.pectoral.at, a),
    section.centerY - section.halfHeight * 0.2,
    section.halfWidth * 0.95,
  );
}

const EYE_RINGS = 10;
const EYE_SIDES = 16;

export function buildEyeGeometry(a: FishAppearance): THREE.BufferGeometry {
  const builder = new MeshBuilder(3);
  const section = bodySection(a.eye.at, a, { halfHeight: 0, halfWidth: 0, centerY: 0 });
  const r = a.eye.radius;
  const pupil = new THREE.Color(a.colors.eye);
  const iris = new THREE.Color(a.colors.iris);
  const color = new THREE.Color();
  for (const side of [-1, 1]) {
    const cx = xOfU(a.eye.at, a);
    // Seated in the socket bulge (see surfaceBulge), slightly proud of the surface.
    const socket = surfaceBulge(a.eye.at, EYE_PHI, a);
    const cy = section.centerY + section.halfHeight * Math.cos(EYE_PHI) * BACK_FULLNESS * socket;
    const cz = side * (section.halfWidth * Math.sin(EYE_PHI) * socket - r * 0.4);
    const first = builder.vertexCount;
    // Rings around the outward axis (side * z): 0 = pupil centre, EYE_RINGS = facing inward.
    for (let i = 0; i <= EYE_RINGS; i++) {
      const theta = (i / EYE_RINGS) * Math.PI;
      const ringIris = smoothstep(0.35, 0.55, theta) * (1 - smoothstep(0.75, 1.0, theta));
      color.copy(pupil).lerp(iris, ringIris);
      for (let j = 0; j < EYE_SIDES; j++) {
        const phi = (j / EYE_SIDES) * Math.PI * 2;
        const across = Math.sin(theta) * r;
        builder.vertex(
          cx + across * Math.cos(phi),
          cy + across * Math.sin(phi),
          cz + side * Math.cos(theta) * r,
          color,
          1,
          BODY,
        );
      }
    }
    for (let i = 0; i < EYE_RINGS; i++) {
      for (let j = 0; j < EYE_SIDES; j++) {
        const a0 = first + i * EYE_SIDES + j;
        const a1 = first + i * EYE_SIDES + ((j + 1) % EYE_SIDES);
        const b0 = a0 + EYE_SIDES;
        const b1 = a1 + EYE_SIDES;
        if (side > 0) {
          builder.triangle(a0, b0, a1);
          builder.triangle(a1, b0, b1);
        } else {
          builder.triangle(a0, a1, b0);
          builder.triangle(a1, b1, b0);
        }
      }
    }
  }
  return builder.build();
}
