export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Axis = 'x' | 'y' | 'z';

export const AXES: readonly Axis[] = ['x', 'y', 'z'];

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function setVec3(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function copyVec3(out: Vec3, from: Readonly<Vec3>): Vec3 {
  return setVec3(out, from.x, from.y, from.z);
}

export function lengthVec3(v: Readonly<Vec3>): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function distanceVec3(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Normalizes in place; leaves a zero vector untouched and returns its original length. */
export function normalizeVec3(v: Vec3): number {
  const length = lengthVec3(v);
  if (length > 0) {
    v.x /= length;
    v.y /= length;
    v.z /= length;
  }
  return length;
}
