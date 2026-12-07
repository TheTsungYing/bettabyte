/**
 * The light on the water (caustics, light shafts, drifting specks) repeats exactly every
 * LOOP_SEC of render time. Their shaders take time wrapped into one loop, so the numbers stay
 * small however long the wallpaper runs, and every rate they use completes a whole number of
 * cycles per loop, so the wrap itself is invisible.
 */
export const LOOP_SEC = 3600;

const TAU = Math.PI * 2;

/**
 * The angular rate (rad/s) closest to `radPerSec` that completes a whole number of cycles per
 * loop; at least one. For `sin( t * rate )` in a shader.
 */
export function loopWave(radPerSec: number): number {
  const cycles = Math.max(1, Math.round((Math.abs(radPerSec) * LOOP_SEC) / TAU));
  return (Math.sign(radPerSec) * cycles * TAU) / LOOP_SEC;
}

/**
 * The speed (units/s) closest to `unitsPerSec` that moves a whole number of units per loop. For
 * sliding a pattern that repeats every unit, such as a texture with repeat wrapping.
 */
export function loopDrift(unitsPerSec: number): number {
  return Math.round(unitsPerSec * LOOP_SEC) / LOOP_SEC;
}

/** `timeSec` wrapped into [0, LOOP_SEC). */
export function loopTime(timeSec: number): number {
  const t = timeSec % LOOP_SEC;
  return t < 0 ? t + LOOP_SEC : t;
}

/**
 * A GLSL float literal with all the digits of `value`, so the loop closes as exactly as float
 * precision allows (a short literal would leave a visible step at the wrap).
 */
export function glslFloat(value: number): string {
  const text = String(value);
  return /[.e]/.test(text) ? text : `${text}.0`;
}

/** `loopWave` as a GLSL literal. */
export function glslWave(radPerSec: number): string {
  return glslFloat(loopWave(radPerSec));
}

/** `loopDrift` as a GLSL literal. */
export function glslDrift(unitsPerSec: number): string {
  return glslFloat(loopDrift(unitsPerSec));
}
