import type { Memory } from '../sim/memory';
import type { Temperament } from '../sim/temperament';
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
  /** The fish's own temperament, which the trait sliders reset to. */
  readonly born: Readonly<Temperament>;
  /** Learned state; the trust slider writes into it (and so into the next save). */
  readonly memory: Memory;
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

function trait(label: string, key: keyof Temperament): SliderSpec {
  return {
    label,
    min: 0,
    max: 1,
    step: 0.05,
    read: (world) => world.temperament[key],
    write: (world, value) => {
      world.temperament[key] = value;
    },
    reset: (world) => {
      world.temperament[key] = world.born[key];
    },
  };
}

/** Trust when the panel was built, per fish: what the trust slider resets to. */
const trustAtStart = new WeakMap<Memory, number>();

export const SLIDERS: readonly SliderSpec[] = [
  mindSlider('temperature', 'temperature', 0.02, 0.4, 0.01),
  mindSlider('startle', 'startleSensitivity', 0, 3, 0.05),
  mindSlider('interest', 'curiosityGain', 0, 2, 0.05),
  mindSlider('watch BL', 'watchDistance', 0.8, 3, 0.05),
  {
    // Preview a shy (-1) or tame (+1) fish; resets to the learned value it had when shown.
    label: 'trust',
    min: -1,
    max: 1,
    step: 0.05,
    read: (world) => world.memory.trust,
    write: (world, value) => {
      world.memory.trust = value;
    },
    reset: (world) => {
      world.memory.trust = trustAtStart.get(world.memory) ?? 0;
    },
  },
  trait('bold', 'boldness'),
  trait('curious', 'curiosity'),
  trait('active', 'activity'),
  trait('appetite', 'appetite'),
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

/** Remembers the trust a fish has now, for the trust slider's reset. */
export function noteTrust(memory: Memory): void {
  trustAtStart.set(memory, memory.trust);
}

/**
 * A few sliders for tuning the fish live in `?debug`. Only the trust slider reaches the saved
 * memory; the rest return to the defaults on reload. `forget` wipes what the fish has learned.
 * Lively forwards left clicks, so they work on the wallpaper too, but they are meant for the
 * browser preview.
 */
export function createDebugControls(
  world: TunableWorld,
  forget: () => void,
  parent: HTMLElement = document.body,
): DebugControls {
  noteTrust(world.memory);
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

  const buttons = document.createElement('div');
  buttons.style.cssText = 'grid-column:1 / -1;display:flex;gap:8px';
  const button = (text: string, onClick: () => void) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.style.font = 'inherit';
    element.addEventListener('click', () => {
      onClick();
      for (const sync of updaters) sync();
    });
    buttons.append(element);
  };
  button('reset', () => {
    for (const spec of SLIDERS) spec.reset(world);
  });
  button('forget everything', () => {
    forget();
    noteTrust(world.memory);
  });
  panel.append(buttons);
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
