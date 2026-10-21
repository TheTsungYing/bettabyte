import { clamp, smoothingFactor, smoothstep } from './math';

export const DAY_SEC = 86400;
const DAY_MIN = 1440;

/** How the tank light follows the clock: an aquarium light timer, or the sun over Taiwan. */
export type DayNightMode = 'timer' | 'sun';

/** The owner's light schedule; mutable so Lively settings can change it while running. */
export interface LightSchedule {
  mode: DayNightMode;
  /** Timer mode: hour (0-23, may be fractional) the light comes on and goes off. */
  lightsOnHour: number;
  lightsOffHour: number;
}

export const DEFAULT_LIGHT_SCHEDULE: Readonly<LightSchedule> = {
  mode: 'timer',
  lightsOnHour: 8,
  lightsOffHour: 22,
};

/** The sun mode has no way to learn where the owner is offline; Taiwan's latitude is assumed. */
export const SUN_LATITUDE_DEG = 23.5;
/** Each light change ramps over this many minutes either side of its moment. */
export const RAMP_MIN = 30;

/** Minutes after local midnight, [0, 1440). */
export function minuteOfDay(clockSec: number): number {
  return (((clockSec / 60) % DAY_MIN) + DAY_MIN) % DAY_MIN;
}

/** Day of the year (1-366) of a local clock (seconds since 1970 in local time). */
export function dayOfYear(clockSec: number): number {
  const date = new Date(Math.floor(clockSec / DAY_SEC) * DAY_SEC * 1000);
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.round((date.getTime() - start) / (DAY_SEC * 1000)) + 1;
}

/** Signed minutes from `moment` to `minute` on the 24-hour circle, in [-720, 720). */
export function circularMinutes(minute: number, moment: number): number {
  return ((((minute - moment + 720) % DAY_MIN) + DAY_MIN) % DAY_MIN) - 720;
}

export interface SunTimes {
  /** Local minutes after midnight; NaN during polar day or night (never at 23.5 deg). */
  sunrise: number;
  sunset: number;
}

/**
 * NOAA's low-precision sunrise and sunset (good to a minute or two at low latitudes). The
 * longitude is estimated from the time zone, so a place far from its zone's meridian is off by
 * a few minutes (Taipei, 121.5 E in a 120 E zone, by about 6).
 */
export function sunTimes(
  day: number,
  latitudeDeg: number,
  utcOffsetMin: number,
  out: SunTimes,
): SunTimes {
  const longitude = (utcOffsetMin / 60) * 15;
  const g = ((2 * Math.PI) / 365) * (day - 1);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);
  const lat = (latitudeDeg * Math.PI) / 180;
  const zenith = (90.833 * Math.PI) / 180;
  const cosHa =
    Math.cos(zenith) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl);
  if (Math.abs(cosHa) > 1) {
    out.sunrise = Number.NaN;
    out.sunset = Number.NaN;
    return out;
  }
  const haDeg = (Math.acos(cosHa) * 180) / Math.PI;
  out.sunrise = 720 - 4 * (longitude + haDeg) - eqTime + utcOffsetMin;
  out.sunset = 720 - 4 * (longitude - haDeg) - eqTime + utcOffsetMin;
  return out;
}

/** Moments (local minutes) the light comes on and goes off under a schedule. */
export interface LightMoments {
  on: number;
  off: number;
}

const sun: SunTimes = { sunrise: 0, sunset: 0 };

export function lightMoments(
  schedule: Readonly<LightSchedule>,
  clockSec: number,
  utcOffsetMin: number,
  out: LightMoments,
): LightMoments {
  if (schedule.mode === 'sun') {
    sunTimes(dayOfYear(clockSec), SUN_LATITUDE_DEG, utcOffsetMin, sun);
    if (Number.isFinite(sun.sunrise)) {
      out.on = sun.sunrise;
      out.off = sun.sunset;
      return out;
    }
  }
  out.on = clamp(schedule.lightsOnHour, 0, 24) * 60;
  out.off = clamp(schedule.lightsOffHour, 0, 24) * 60;
  return out;
}

/**
 * Light level the schedule asks for at `minute`: 1 by day, 0 by night, with a ramp of
 * RAMP_MIN either side of each moment. Equal moments mean the light never goes off.
 */
export function scheduledLevel(minute: number, moments: Readonly<LightMoments>): number {
  const dayLength = (((moments.off - moments.on) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  if (dayLength === 0) return 1;
  // Ramps overlap when the day or the night is shorter than a ramp; squeeze them to fit.
  const ramp = Math.min(RAMP_MIN, dayLength / 2, (DAY_MIN - dayLength) / 2);
  const fromOn = circularMinutes(minute, moments.on);
  const fromOff = circularMinutes(minute, moments.off);
  if (Math.abs(fromOn) < ramp) return smoothstep(-ramp, ramp, fromOn);
  if (Math.abs(fromOff) < ramp) return 1 - smoothstep(-ramp, ramp, fromOff);
  const sinceOn = (((minute - moments.on) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return sinceOn < dayLength ? 1 : 0;
}

/**
 * The fish's internal day, read off the light schedule: how sleepy it is and how lively.
 * Nothing here is stored; it is a function of the clock.
 */
export interface Circadian {
  /** 0 awake, 1 deep night. Rises through the hour before lights-off; falls around lights-on. */
  sleepiness: number;
  /** Multiplier on exploring and dashing: brisk after lights-on, lazy in the afternoon. */
  activity: number;
  /** 0-1, how much of the afternoon lull applies now; resting is likelier in it. */
  afternoon: number;
}

/** Sleepiness starts this many minutes before lights-off and peaks this long after. */
const DROWSY_BEFORE = 60;
const ASLEEP_AFTER = 20;
/** Waking spans the lights-on ramp. */
const WAKE_SPAN = RAMP_MIN;
/** Brisk for this long after lights-on (min). */
const MORNING_MIN = 90;
const MORNING_BOOST = 0.3;
const AFTERNOON_DIP = 0.25;

export function circadianAt(
  minute: number,
  moments: Readonly<LightMoments>,
  out: Circadian,
): Circadian {
  const dayLength = (((moments.off - moments.on) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  if (dayLength === 0) {
    out.sleepiness = 0;
    out.activity = 1;
    out.afternoon = 0;
    return out;
  }
  // Everything is measured from lights-on so long days and nights never wrap the wrong way.
  const sinceOn = (((minute - moments.on) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const isDay = sinceOn < dayLength;
  // Signed minutes to the nearer lights-on (negative before it) and from lights-off.
  const fromOn = isDay ? sinceOn : sinceOn - DAY_MIN;
  const fromOff = sinceOn - dayLength;
  const waking = 1 - smoothstep(-WAKE_SPAN, WAKE_SPAN, fromOn);
  const falling = smoothstep(-DROWSY_BEFORE, ASLEEP_AFTER, fromOff);
  // By day the fish is waking up or getting drowsy; by night it is asleep but for the edges.
  const sleepiness = isDay ? Math.max(waking, falling) : Math.min(falling, waking);
  out.sleepiness = clamp(sleepiness, 0, 1);

  const day = sinceOn < dayLength ? sinceOn / dayLength : -1;
  const morning = day >= 0 ? 1 - smoothstep(0, MORNING_MIN, sinceOn) : 0;
  // The middle-late part of the day, like 13:00-17:00 on an 08:00-22:00 timer.
  out.afternoon = day >= 0 ? smoothstep(0.3, 0.45, day) * (1 - smoothstep(0.6, 0.72, day)) : 0;
  out.activity =
    (1 + MORNING_BOOST * morning - AFTERNOON_DIP * out.afternoon) * (1 - 0.6 * out.sleepiness);
  return out;
}

/** What the light is doing now, as shown; eased so a schedule change does not snap. */
export interface Daylight {
  /** 0 = moonlight, 1 = full day. */
  level: number;
  /** 0-1, strongest halfway through a change of light. */
  warmth: number;
  /** Level the schedule asks for right now. */
  target: number;
  moments: LightMoments;
  circadian: Circadian;
}

export function createDaylight(): Daylight {
  return {
    level: 1,
    warmth: 0,
    target: 1,
    moments: { on: 0, off: 0 },
    circadian: { sleepiness: 0, activity: 1, afternoon: 0 },
  };
}

/** Time constant (s) of the eased level; the scheduled ramps are far slower, so only jumps show it. */
const LEVEL_TAU = 15;

/** Updates daylight for the clock; `snap` skips easing (start-up, or after a long pause). */
export function stepDaylight(
  daylight: Daylight,
  schedule: Readonly<LightSchedule>,
  clockSec: number,
  utcOffsetMin: number,
  dtSec: number,
  snap: boolean,
): void {
  lightMoments(schedule, clockSec, utcOffsetMin, daylight.moments);
  const minute = minuteOfDay(clockSec);
  daylight.target = scheduledLevel(minute, daylight.moments);
  daylight.level = snap
    ? daylight.target
    : daylight.level + (daylight.target - daylight.level) * smoothingFactor(1 / LEVEL_TAU, dtSec);
  daylight.warmth = 4 * daylight.level * (1 - daylight.level);
  circadianAt(minute, daylight.moments, daylight.circadian);
}
