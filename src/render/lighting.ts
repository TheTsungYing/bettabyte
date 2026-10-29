import { clamp, lerp, smoothstep } from '../sim/math';

/** Where the key light over the tank sits; caustics and light shafts follow its direction. */
export const TOP_LIGHT = { x: 0.8, y: 6, z: 2.5 } as const;

/** An sRGB colour as 0-1 components (what ends up on screen). */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * Everything the tank's look takes from the time of day. Colours are sRGB; the tank hands
 * them to three in the right colour space (fog and the raw backdrop shader both write them
 * straight to the screen, see docs/pitfalls/threejs.md).
 */
export interface Lighting {
  hemiIntensity: number;
  hemiSky: Rgb;
  hemiGround: Rgb;
  topIntensity: number;
  top: Rgb;
  rimIntensity: number;
  rim: Rgb;
  environment: number;
  waterTop: Rgb;
  /** The horizon of the backdrop, and the fog: they must match exactly. */
  water: Rgb;
  waterDeep: Rgb;
  glow: Rgb;
  /** The strip of air above the water. */
  air: Rgb;
  /** Underside of the water surface. */
  surface: Rgb;
  /** Multiplier on the fish's shadow. */
  shadow: number;
  /** Caustics on the sand, plants and fish: strength (1 = full day) and colour. */
  caustic: number;
  causticColor: Rgb;
  /** Light shafts from the surface; none at night. */
  shaft: number;
  shaftColor: Rgb;
  /** How brightly the drifting specks catch the light. */
  particles: number;
}

function rgb(hex: number): Rgb {
  return { r: ((hex >> 16) & 255) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255 };
}

export function createLighting(): Lighting {
  return {
    hemiIntensity: 0,
    hemiSky: rgb(0),
    hemiGround: rgb(0),
    topIntensity: 0,
    top: rgb(0),
    rimIntensity: 0,
    rim: rgb(0),
    environment: 0,
    waterTop: rgb(0),
    water: rgb(0),
    waterDeep: rgb(0),
    glow: rgb(0),
    air: rgb(0),
    surface: rgb(0),
    shadow: 0,
    caustic: 0,
    causticColor: rgb(0),
    shaft: 0,
    shaftColor: rgb(0),
    particles: 0,
  };
}

/** Day is the look the earlier phases were tuned with; night is moonlight, about a quarter as bright. */
const DAY = {
  hemiIntensity: 0.9,
  hemiSky: rgb(0xcfefff),
  hemiGround: rgb(0x3a3020),
  topIntensity: 2.4,
  top: rgb(0xfff4e6),
  rimIntensity: 0.7,
  rim: rgb(0x7fd0ff),
  environment: 1,
  waterTop: rgb(0x1f5560),
  water: rgb(0x0b2a30),
  waterDeep: rgb(0x05141a),
  glow: { r: 0.05, g: 0.07, b: 0.07 },
  air: rgb(0x13222a),
  surface: rgb(0x5f9aa3),
  shadow: 1,
  caustic: 1,
  causticColor: rgb(0xfff1d8),
  shaft: 1,
  shaftColor: rgb(0xf4fbf6),
  particles: 1,
};

const NIGHT = {
  hemiIntensity: 0.35,
  hemiSky: rgb(0x9db8ff),
  hemiGround: rgb(0x101828),
  topIntensity: 0.7,
  top: rgb(0xb4c8ff),
  rimIntensity: 0.4,
  rim: rgb(0x6f9dff),
  environment: 0.45,
  waterTop: rgb(0x0f2338),
  water: rgb(0x071624),
  waterDeep: rgb(0x020912),
  glow: { r: 0.012, g: 0.018, b: 0.035 },
  air: rgb(0x05080e),
  surface: rgb(0x23405e),
  shadow: 0.35,
  // Moonlight still ripples faintly on the floor; it is too weak to show beams.
  caustic: 0.2,
  causticColor: rgb(0x9db8ff),
  shaft: 0,
  shaftColor: rgb(0x9db8ff),
  particles: 0.4,
};

/**
 * Halfway through lights-on or lights-off the light warms, like a sunrise or sunset. The water
 * takes an amber tint rather than a grey one: a grey-olive mix only read as "darker day".
 */
const WARM_TOP = rgb(0xffa860);
const WARM_WATER = rgb(0x4a3418);
const WARM_TOP_MIX = 0.75;
const WARM_WATER_MIX = 0.35;
/**
 * The underside of the surface catches the golden light most: it is what reads as dusk. The gold
 * is scaled to the surface's own brightness, so the top of the screen (desktop icons) gets no
 * brighter.
 */
const WARM_SURFACE = rgb(0xb8783c);
const WARM_SURFACE_MIX = 0.7;
const warmSurface: Rgb = { r: 0, g: 0, b: 0 };
/** Light pooling under the surface at dusk, added to the day's glow. */
const WARM_GLOW = { r: 0.06, g: 0.035, b: 0.005 };
/** Caustics and shafts turn golden at dawn and dusk. */
const WARM_LIGHT = rgb(0xffb45c);
const WARM_LIGHT_MIX = 0.9;

function mix(out: Rgb, a: Rgb, b: Rgb, t: number): Rgb {
  out.r = lerp(a.r, b.r, t);
  out.g = lerp(a.g, b.g, t);
  out.b = lerp(a.b, b.b, t);
  return out;
}

/** The tank's look for a light `level` (0 night, 1 day) and `warmth` (0-1). */
export function lightingFor(level: number, warmth: number, out: Lighting): Lighting {
  const t = clamp(level, 0, 1);
  const w = clamp(warmth, 0, 1);
  out.hemiIntensity = lerp(NIGHT.hemiIntensity, DAY.hemiIntensity, t);
  mix(out.hemiSky, NIGHT.hemiSky, DAY.hemiSky, t);
  mix(out.hemiGround, NIGHT.hemiGround, DAY.hemiGround, t);
  out.topIntensity = lerp(NIGHT.topIntensity, DAY.topIntensity, t);
  mix(out.top, NIGHT.top, DAY.top, t);
  mix(out.top, out.top, WARM_TOP, w * WARM_TOP_MIX);
  out.rimIntensity = lerp(NIGHT.rimIntensity, DAY.rimIntensity, t);
  mix(out.rim, NIGHT.rim, DAY.rim, t);
  out.environment = lerp(NIGHT.environment, DAY.environment, t);
  mix(out.waterTop, NIGHT.waterTop, DAY.waterTop, t);
  mix(out.waterTop, out.waterTop, WARM_WATER, w * WARM_WATER_MIX);
  mix(out.water, NIGHT.water, DAY.water, t);
  mix(out.water, out.water, WARM_WATER, w * WARM_WATER_MIX * 0.5);
  mix(out.waterDeep, NIGHT.waterDeep, DAY.waterDeep, t);
  mix(out.glow, NIGHT.glow, DAY.glow, t);
  out.glow.r += WARM_GLOW.r * w;
  out.glow.g += WARM_GLOW.g * w;
  out.glow.b += WARM_GLOW.b * w;
  mix(out.air, NIGHT.air, DAY.air, t);
  mix(out.surface, NIGHT.surface, DAY.surface, t);
  const gold = luminance(out.surface) / luminance(WARM_SURFACE);
  warmSurface.r = WARM_SURFACE.r * gold;
  warmSurface.g = WARM_SURFACE.g * gold;
  warmSurface.b = WARM_SURFACE.b * gold;
  mix(out.surface, out.surface, warmSurface, w * WARM_SURFACE_MIX);
  out.shadow = lerp(NIGHT.shadow, DAY.shadow, t);
  out.caustic = lerp(NIGHT.caustic, DAY.caustic, t);
  mix(out.causticColor, NIGHT.causticColor, DAY.causticColor, t);
  mix(out.causticColor, out.causticColor, WARM_LIGHT, w * WARM_LIGHT_MIX);
  // Beams need strong light: gone before the room is dark, but still golden at mid-dusk.
  out.shaft = lerp(NIGHT.shaft, DAY.shaft, smoothstep(0.15, 0.85, t));
  mix(out.shaftColor, NIGHT.shaftColor, DAY.shaftColor, t);
  mix(out.shaftColor, out.shaftColor, WARM_LIGHT, w * WARM_LIGHT_MIX);
  out.particles = lerp(NIGHT.particles, DAY.particles, t);
  return out;
}

/** Relative luminance of an sRGB colour (rough, for tests and the debug panel). */
export function luminance(c: Rgb): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}
