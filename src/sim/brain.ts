import {
  type BehaviorContext,
  type BehaviorName,
  type BehaviorOutput,
  type BehaviorState,
  minSecFor,
  SCORED_BEHAVIORS,
  type ScoredBehavior,
  scoreBehavior,
  shrinkStartle,
  startBehavior,
  stepBehavior,
} from './behaviors';
import { addStartleFear, fearScale, type Mind } from './mind';

/** Even news cannot interrupt a behavior younger than this (s), or noticing could flicker. */
const SENSED_MIN_SEC = 0.5;

/** Why the fish changed what it was doing. */
export type DecisionReason = 'done' | 'better' | 'sensed' | 'startle';

export interface DecisionEntry {
  timeSec: number;
  from: BehaviorName;
  to: BehaviorName;
  reason: DecisionReason;
  /** Score of the new behavior when it was chosen (1 for a startle). */
  score: number;
}

export const DECISION_LOG_LENGTH = 5;

export interface BrainState {
  /** Latest score of every scored behavior, recomputed each tick. */
  scores: Record<ScoredBehavior, number>;
  /** Chance of each behavior being picked if the fish chose right now (current one boosted). */
  chances: Record<ScoredBehavior, number>;
  sinceReview: number;
  sinceStartle: number;
  /** A startle began this tick: 1 for a full one, FLINCH_SIZE for a flinch, 0 for none. */
  startled: number;
  /** Newest first. */
  log: DecisionEntry[];
}

function perBehavior(value: number): Record<ScoredBehavior, number> {
  const out = {} as Record<ScoredBehavior, number>;
  for (const name of SCORED_BEHAVIORS) out[name] = value;
  return out;
}

export function createBrain(): BrainState {
  return {
    scores: perBehavior(0),
    chances: perBehavior(0),
    sinceReview: 0,
    sinceStartle: 1e9,
    startled: 0,
    log: [],
  };
}

/** Context plus the parts of the fish the brain changes. */
export interface BrainContext extends BehaviorContext {
  readonly mind: Mind;
}

const weights = perBehavior(0);

/**
 * Softmax over scores with temperature; `boosted` gets the inertia bonus and `excluded` (if
 * any) is left out, as is anything scoring zero (a behavior that makes no sense right now, such
 * as watching a pointer nobody sees). Writes probabilities into `out`.
 */
function softmax(
  scores: Readonly<Record<ScoredBehavior, number>>,
  boosted: BehaviorName,
  excluded: BehaviorName | null,
  inertia: number,
  temperature: number,
  out: Record<ScoredBehavior, number>,
): void {
  const t = Math.max(temperature, 1e-3);
  let best = Number.NEGATIVE_INFINITY;
  for (const name of SCORED_BEHAVIORS) {
    const s =
      name === excluded || !(scores[name] > 0)
        ? Number.NEGATIVE_INFINITY
        : scores[name] * (name === boosted ? inertia : 1);
    weights[name] = s;
    if (s > best) best = s;
  }
  let sum = 0;
  for (const name of SCORED_BEHAVIORS) {
    const w = weights[name] === Number.NEGATIVE_INFINITY ? 0 : Math.exp((weights[name] - best) / t);
    weights[name] = w;
    sum += w;
  }
  for (const name of SCORED_BEHAVIORS) out[name] = sum > 0 ? weights[name] / sum : 0;
}

const picks = perBehavior(0);
const contenders = perBehavior(0);

function sample(
  probabilities: Readonly<Record<ScoredBehavior, number>>,
  roll: number,
): ScoredBehavior {
  let remaining = roll;
  for (const name of SCORED_BEHAVIORS) {
    remaining -= probabilities[name];
    if (remaining < 0) return name;
  }
  // Rounding left a sliver (or nothing scored at all); take the likeliest.
  let best: ScoredBehavior = 'hover';
  for (const name of SCORED_BEHAVIORS) if (probabilities[name] > probabilities[best]) best = name;
  return best;
}

function record(
  brain: BrainState,
  timeSec: number,
  from: BehaviorName,
  to: BehaviorName,
  reason: DecisionReason,
  score: number,
): void {
  // Reuse the oldest entry once the log is full: decisions are rare, but allocation-free is free.
  const entry =
    brain.log.length >= DECISION_LOG_LENGTH
      ? (brain.log.pop() as DecisionEntry)
      : { timeSec: 0, from, to, reason, score };
  entry.timeSec = timeSec;
  entry.from = from;
  entry.to = to;
  entry.reason = reason;
  entry.score = score;
  brain.log.unshift(entry);
}

function switchTo(
  brain: BrainState,
  state: BehaviorState,
  next: BehaviorName,
  reason: DecisionReason,
  ctx: BrainContext,
): void {
  const from = state.name;
  startBehavior(state, next, ctx);
  const score = state.name === 'startle' ? 1 : brain.scores[state.name as ScoredBehavior];
  record(brain, ctx.timeSec, from, state.name, reason, score);
}

/** Look-arounds and dashes twice in a row read as nervous twitching. */
function noRepeat(name: BehaviorName): BehaviorName | null {
  return name === 'look' || name === 'dash' ? name : null;
}

/** A flinch: how big it is next to a full startle (the jump, the fear it adds, the trust it costs). */
export const FLINCH_SIZE = 0.35;

/** How strongly `stimulus` hits, after sensitivity, fear and boldness. */
function strengthOf(stimulus: number, ctx: BrainContext): number {
  const { mind, mindTuning: mt, temperament } = ctx;
  return stimulus * mt.startleSensitivity * (1 + mind.fear) * fearScale(temperament);
}

/** How strongly this tick's stimulus hits, after sensitivity, fear and boldness. */
export function startleStrength(ctx: BrainContext): number {
  return strengthOf(ctx.perception.stimulus, ctx);
}

/**
 * Scores every behavior, decides whether to keep the current one, and runs it. The startle
 * reflex goes first and ignores minimum durations; otherwise a behavior is replaced when it
 * finishes, or when something clearly better turns up (checked every `decisionInterval`, and at
 * once when what the fish senses changes).
 */
export function stepBrain(
  brain: BrainState,
  state: BehaviorState,
  ctx: BrainContext,
  dtSec: number,
  out: BehaviorOutput,
): void {
  const mt = ctx.mindTuning;
  brain.sinceReview += dtSec;
  brain.sinceStartle += dtSec;

  for (const name of SCORED_BEHAVIORS) brain.scores[name] = scoreBehavior(name, ctx);
  softmax(brain.scores, state.name, null, mt.inertia, mt.temperature, brain.chances);

  const ready = state.name !== 'startle' && brain.sinceStartle >= mt.startleRefractory;
  const startled = ready && startleStrength(ctx) >= mt.startleThreshold;
  // A tap the fish is getting used to only makes it flinch; one it is used to, only look.
  const flinched =
    ready && !startled && strengthOf(ctx.perception.tapAlarm, ctx) >= mt.flinchThreshold;
  brain.startled = startled ? 1 : flinched ? FLINCH_SIZE : 0;

  if (startled || flinched) {
    brain.sinceStartle = 0;
    addStartleFear(ctx.mind, ctx.temperament, mt, brain.startled);
    switchTo(brain, state, 'startle', 'startle', ctx);
    if (flinched) shrinkStartle(state, ctx);
  } else if (state.done) {
    softmax(brain.scores, state.name, noRepeat(state.name), 1, mt.temperature, picks);
    switchTo(brain, state, sample(picks, ctx.rng()), 'done', ctx);
  } else if (state.name !== 'startle') {
    // Noticing or losing the pointer, or pellets landing, is reconsidered at once.
    const news = ctx.perception.senseChanged || ctx.perception.splashNews;
    const sensed = news && state.elapsed >= SENSED_MIN_SEC;
    const due = state.elapsed >= minSecFor(state.name) && brain.sinceReview >= mt.decisionInterval;
    if (sensed || due) {
      brain.sinceReview = 0;
      ctx.perception.splashNews = false;
      const current = brain.scores[state.name as ScoredBehavior] * mt.inertia;
      let rival = 0;
      for (const name of SCORED_BEHAVIORS) {
        if (name !== state.name && brain.scores[name] > rival) rival = brain.scores[name];
      }
      const bar = current + mt.switchMargin;
      if (rival > bar) {
        // Only what actually beats the current behavior is in the draw: a frightened fish that
        // decides to stop watching should not, by a long-shot roll, settle on hovering instead.
        for (const name of SCORED_BEHAVIORS) {
          contenders[name] = brain.scores[name] > bar ? brain.scores[name] : 0;
        }
        softmax(contenders, state.name, null, 1, mt.temperature, picks);
        const next = sample(picks, ctx.rng());
        if (next !== state.name) switchTo(brain, state, next, sensed ? 'sensed' : 'better', ctx);
      }
    }
  }

  stepBehavior(state, ctx, dtSec, out);
}
