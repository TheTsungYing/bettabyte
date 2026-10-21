/**
 * The time of day the sim runs on: the system's local time, read here because the sim never
 * touches the system clock (ADR 0005). In `?debug` it can be shifted to any hour or sped up to
 * watch the light change.
 */
export interface ClockReading {
  /** Local time: seconds since 1970 shifted by the time zone (mod 86400 = time of day). */
  clockSec: number;
  /** Minutes east of UTC. */
  utcOffsetMin: number;
}

export interface WallClock {
  read(): Readonly<ClockReading>;
  /** Advances one sim step of `dtSec` and returns the time for it. */
  tick(dtSec: number): Readonly<ClockReading>;
  /** Sim steps per real step: 1, or more while fast-forwarding (debug). */
  readonly speed: number;
  /** Hours added to the real time (debug). */
  readonly offsetHours: number;
  setSpeed(speed: number): void;
  setOffsetHours(hours: number): void;
}

/** The time-zone offset changes rarely (daylight saving); re-read it this often. */
const ZONE_CHECK_MS = 60_000;

export function createWallClock(now: () => number = Date.now): WallClock {
  const reading: ClockReading = { clockSec: 0, utcOffsetMin: 0 };
  let zoneCheckedAt = Number.NEGATIVE_INFINITY;
  let speed = 1;
  let offsetHours = 0;
  let virtual: number | null = null;

  const real = () => {
    const ms = now();
    if (ms - zoneCheckedAt >= ZONE_CHECK_MS || ms < zoneCheckedAt) {
      reading.utcOffsetMin = -new Date(ms).getTimezoneOffset();
      zoneCheckedAt = ms;
    }
    return ms / 1000 + reading.utcOffsetMin * 60 + offsetHours * 3600;
  };

  return {
    read() {
      reading.clockSec = virtual ?? real();
      return reading;
    },
    tick(dtSec) {
      if (speed === 1) {
        virtual = null;
        reading.clockSec = real();
      } else {
        // Fast-forwarding runs ahead of the wall clock; the sim catches up when it stops.
        virtual = (virtual ?? real()) + dtSec;
        reading.clockSec = virtual;
      }
      return reading;
    },
    get speed() {
      return speed;
    },
    get offsetHours() {
      return offsetHours;
    },
    setSpeed(value) {
      speed = Math.max(1, Math.round(value));
    },
    setOffsetHours(hours) {
      offsetHours = hours;
      virtual = null;
    },
  };
}
