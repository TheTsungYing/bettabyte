import { DEFAULT_TEMPERAMENT, type Temperament } from '../sim/temperament';
import { DEFAULT_MIND_TUNING, type MindTuning } from '../sim/tuning';

/** The clock the time sliders shift and speed up (see platform/clock.ts). */
export interface DebugClock {
  readonly speed: number;
  readonly offsetHours: number;
  setSpeed(speed: number): void;
  setOffsetHours(hours: number): void;
}

/** The live tuning the sliders write into; the sim reads it every tick. */
export interface TunableWorld {
  readonly mindTuning: MindTuning;
  readonly temperament: Temperament;
  readonly clock: DebugClock;
}

/** Fast-forward choices: sim steps per real step. */
const SPEEDS = [1, 10, 60] as const;

export interface SliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  read(world: TunableWorld): number;
  write(world: TunableWorld, value: number): void;
  reset(world: TunableWorld): void;
}

function mindSlider(
  label: string,
  key: 'temperature' | 'startleSensitivity' | 'curiosityGain' | 'watchDistance',
  min: number,
  max: number,
  step: number,
): SliderSpec {
  return {
    label,
    min,
    max,
    step,
    read: (world) => world.mindTuning[key],
    write: (world, value) => {
      world.mindTuning[key] = value;
    },
    reset: (world) => {
      world.mindTuning[key] = DEFAULT_MIND_TUNING[key];
    },
  };
}

export const SLIDERS: readonly SliderSpec[] = [
  mindSlider('temperature', 'temperature', 0.02, 0.4, 0.01),
  mindSlider('startle', 'startleSensitivity', 0, 3, 0.05),
  mindSlider('curiosity', 'curiosityGain', 0, 2, 0.05),
  {
    label: 'boldness',
    min: 0,
    max: 1,
    step: 0.05,
    read: (world) => world.temperament.boldness,
    write: (world, value) => {
      world.temperament.boldness = value;
    },
    reset: (world) => {
      world.temperament.boldness = DEFAULT_TEMPERAMENT.boldness;
    },
  },
  mindSlider('watch BL', 'watchDistance', 0.8, 3, 0.05),
  {
    // Jump to another time of day; the sim catches up on the gap like after a long pause.
    label: 'hours +',
    min: -12,
    max: 12,
    step: 0.5,
    read: (world) => world.clock.offsetHours,
    write: (world, value) => world.clock.setOffsetHours(value),
    reset: (world) => world.clock.setOffsetHours(0),
  },
  {
    label: 'speed 1/10/60',
    min: 0,
    max: SPEEDS.length - 1,
    step: 1,
    read: (world) => Math.max(SPEEDS.indexOf(world.clock.speed as (typeof SPEEDS)[number]), 0),
    write: (world, value) => world.clock.setSpeed(SPEEDS[Math.round(value)] ?? 1),
    reset: (world) => world.clock.setSpeed(1),
  },
];

export interface DebugControls {
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * A few sliders for tuning the fish live in `?debug`. Nothing is saved: a reload restores the
 * defaults. Lively forwards left clicks, so they work on the wallpaper too, but they are meant
 * for the browser preview.
 */
export function createDebugControls(
  sim: Omit<TunableWorld, 'clock'>,
  clock: DebugClock,
  parent: HTMLElement = document.body,
): DebugControls {
  const world: TunableWorld = { mindTuning: sim.mindTuning, temperament: sim.temperament, clock };
  const panel = document.createElement('div');
  panel.style.cssText = [
    'position:fixed',
    'left:8px',
    'bottom:8px',
    'z-index:11',
    'padding:6px 8px',
    'font:12px/1.4 ui-monospace,Consolas,monospace',
    'color:#cfe8ff',
    'background:rgba(0,0,0,0.55)',
    'border-radius:4px',
    // Shown by setVisible; `hidden` would lose to an inline display.
    'display:none',
    'grid-template-columns:auto 140px 3.5em',
    'gap:2px 8px',
    'align-items:center',
  ].join(';');

  const updaters: (() => void)[] = [];
  for (const [index, spec] of SLIDERS.entries()) {
    const label = document.createElement('label');
    label.textContent = spec.label;
    const input = document.createElement('input');
    input.id = `bettabyte-slider-${index}`;
    label.htmlFor = input.id;
    input.type = 'range';
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    const value = document.createElement('span');
    const sync = () => {
      const current = spec.read(world);
      input.value = String(current);
      value.textContent = current.toFixed(2);
    };
    input.addEventListener('input', () => {
      spec.write(world, Number(input.value));
      sync();
    });
    panel.append(label, input, value);
    updaters.push(sync);
    sync();
  }

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = 'reset';
  reset.style.cssText = 'grid-column:1 / -1;justify-self:start;font:inherit';
  reset.addEventListener('click', () => {
    for (const spec of SLIDERS) spec.reset(world);
    for (const sync of updaters) sync();
  });
  panel.append(reset);
  parent.append(panel);

  return {
    setVisible(visible) {
      panel.style.display = visible ? 'grid' : 'none';
    },
    dispose() {
      panel.remove();
    },
  };
}
