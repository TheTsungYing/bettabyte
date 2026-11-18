import type { BehaviorName } from './behaviors';
import { gapToGroup, OBSTACLE_PLANT } from './decor';
import { NEST_GONE } from './nest';
import type { PointerStimulus } from './perception';
import { scriptedPointer } from './testing';
import { type Vec3, vec3 } from './vec3';
import { createWorld, DEFAULT_CLOCK_SEC, type SimInput, stepWorld, type World } from './world';

/*
 * Fast-forward tests of the acceptance criterion: a scripted owner looks after the fish for a
 * week and we compare day 1 with day 7. The computer is on 09:00-23:00; the night in between is
 * skipped with a jump of the clock, which the sim catches up on like a real switch-off.
 */

export type OwnerStyle = 'gentle' | 'rough';

export interface DayReport {
  day: number;
  /** At the end of the day. */
  trust: number;
  /** Mean distance (BL) while settled watching or begging during the gentle 19:30 visit. */
  visitDistance: number;
  /** Startles during that visit. */
  visitStartles: number;
  /** Begging dances started during the day. */
  begs: number;
  /** Share of 20:45-21:00 spent up by the surface (waiting for dinner). */
  waitingShare: number;
  /** Nest size at 20:00. */
  nestAt8pm: number;
  /** Share of waking time spent near the plant or its driftwood. */
  nearPlantShare: number;
}

const DT = 0.1;
const HOUR = 3600;
const DAY = 24 * HOUR;
const MIDNIGHT = DEFAULT_CLOCK_SEC - 10 * HOUR;
const ON_HOUR = 9;
const OFF_HOUR = 23;

/** Minutes of the day when the owner drops by. */
const VISITS = [10 * 60, 14 * 60] as const;
const PROBE_VISIT = 19 * 60 + 30;
const VISIT_MIN = 3;
const DINNER = 21 * 60;
/** Where dinner goes in: top left, so place memory has somewhere to learn. */
const DINNER_X = -0.6;

const NO_POINTER: SimInput = { pointer: null, pointerTravel: 0 };

interface Day {
  report: DayReport;
  visitDistances: number[];
  waitingTicks: number;
  waitingUp: number;
  awakeTicks: number;
  nearPlantTicks: number;
}

/** A hand on the glass near (x, y), drifting slowly in a small circle: gentle, and present. */
function gentle(pointer: ReturnType<typeof scriptedPointer>, at: Vec3, t: number): PointerStimulus {
  return pointer.moveTo(at.x + 0.06 * Math.cos(t * 3), at.y + 0.06 * Math.sin(t * 3));
}

/** Swiping fast back and forth across the fish: rough. */
function swipe(pointer: ReturnType<typeof scriptedPointer>, at: Vec3, t: number): PointerStimulus {
  return pointer.moveTo(at.x + 0.6 * Math.sin(t * Math.PI * 4), at.y);
}

function clampToGlass(world: World, x: number, y: number, out: Vec3): Vec3 {
  out.x = Math.max(-world.bounds.halfWidth * 0.85, Math.min(world.bounds.halfWidth * 0.85, x));
  out.y = Math.max(-world.bounds.halfHeight * 0.85, Math.min(world.bounds.halfHeight * 0.85, y));
  return out;
}

export function liveWeek(seed: number, style: OwnerStyle, days = 7): DayReport[] {
  const world = createWorld(seed, { clockSec: MIDNIGHT + ON_HOUR * HOUR });
  const pointer = scriptedPointer(world.bounds);
  const anchor = vec3();
  const bl = world.tuning.bodyLength;
  const reports: DayReport[] = [];
  let visitStart = -1;

  for (let day = 0; day < days; day++) {
    const dayStart = MIDNIGHT + day * DAY;
    // Dinner wanders a few minutes either side of nine.
    const dinner = DINNER + ((day * 7) % 9) - 4;
    const d: Day = {
      report: {
        day: day + 1,
        trust: 0,
        visitDistance: 0,
        visitStartles: 0,
        begs: 0,
        waitingShare: 0,
        nestAt8pm: 0,
        nearPlantShare: 0,
      },
      visitDistances: [],
      waitingTicks: 0,
      waitingUp: 0,
      awakeTicks: 0,
      nearPlantTicks: 0,
    };
    let previous: BehaviorName = world.fish.behavior.name;
    const ticks = ((OFF_HOUR - ON_HOUR) * HOUR) / DT;
    for (let i = 0; i < ticks; i++) {
      const clockSec = dayStart + ON_HOUR * HOUR + i * DT;
      const minute = (clockSec - dayStart) / 60;
      const fish = world.fish;
      const inVisit = (start: number) => minute >= start && minute < start + VISIT_MIN;
      const probe = inVisit(PROBE_VISIT);
      const visit = VISITS.some(inVisit);
      const afterDinner = minute >= dinner && minute < dinner + VISIT_MIN;
      const t = i * DT;

      let input: SimInput = NO_POINTER;
      if (probe || visit || afterDinner) {
        if (visitStart < 0) {
          visitStart = t;
          const p = fish.body.position;
          if (afterDinner) clampToGlass(world, DINNER_X, world.bounds.halfHeight * 0.6, anchor);
          // The evening visit measures how close the fish comes, so the hand goes to the same
          // open spot every day: in front of a fish lying on the hammock, up in a corner, the
          // glass and surface alone would hold it back.
          else if (probe) clampToGlass(world, 0, 0, anchor);
          else clampToGlass(world, p.x, p.y, anchor);
        }
        const roughNow = style === 'rough' && !probe && (t - visitStart) % 40 < 20;
        input = roughNow ? swipe(pointer, anchor, t) : gentle(pointer, anchor, t);
        if (style === 'rough' && afterDinner && t - visitStart >= 30 && t - visitStart < 45) {
          // A run of taps right beside the fish, every three seconds.
          if (Math.abs(((t - visitStart) % 3) - 0) < DT / 2) {
            const p = fish.body.position;
            input = { ...input, clicks: [vec3(p.x + 0.05, p.y, world.bounds.halfDepth)] };
          }
        }
      } else {
        visitStart = -1;
        input = NO_POINTER;
        pointer.leave();
      }
      // Dinner is two pinches, half a minute apart.
      if (Math.abs(minute - dinner) < DT / 120 || Math.abs(minute - dinner - 0.5) < DT / 120) {
        input = { ...input, clicks: [vec3(DINNER_X, world.bounds.halfHeight + 0.05, 0)] };
      }
      stepWorld(world, DT, { ...input, clockSec });

      const name = fish.behavior.name;
      if (name === 'beg' && previous !== 'beg') d.report.begs++;
      previous = name;
      if (probe) {
        // Once it has settled in front of the owner, not while it is still on its way.
        const settled =
          (name === 'watch' && fish.behavior.elapsed > 8) ||
          (name === 'beg' && fish.behavior.stage > 0);
        if (settled) d.visitDistances.push(fish.perception.distance);
        if (fish.brain.startled > 0) d.report.visitStartles++;
      }
      if (minute >= DINNER - 15 && minute < DINNER - 1) {
        d.waitingTicks++;
        if (fish.body.position.y > world.bounds.halfHeight * 0.4) d.waitingUp++;
      }
      if (Math.abs(minute - 20 * 60) < DT / 120) d.report.nestAt8pm = world.nest.size;
      if (name !== 'sleep') {
        d.awakeTicks++;
        // Near the plant or its driftwood (about 3 BL from the old plant's centre).
        const near = gapToGroup(world.decor, OBSTACLE_PLANT, fish.body.position) < 2.3 * bl;
        if (near) d.nearPlantTicks++;
      }
    }
    const r = d.report;
    r.trust = world.fish.memory.trust;
    r.visitDistance =
      d.visitDistances.length > 0
        ? d.visitDistances.reduce((a, b) => a + b, 0) / d.visitDistances.length
        : Number.NaN;
    r.waitingShare = d.waitingTicks > 0 ? d.waitingUp / d.waitingTicks : 0;
    r.nearPlantShare = d.awakeTicks > 0 ? d.nearPlantTicks / d.awakeTicks : 0;
    reports.push(r);
  }
  return reports;
}

/** Days (of those given) that had a nest at 20:00. */
export function nestDays(reports: readonly DayReport[]): number {
  return reports.filter((r) => r.nestAt8pm > NEST_GONE).length;
}
