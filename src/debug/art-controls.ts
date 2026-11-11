import { type ArtTuning, resetArtTuning } from '../render/art-tuning';

/** One row of the art panel: an on/off box, or a slider over one number. */
export type ArtControlSpec =
  | {
      kind: 'toggle';
      label: string;
      read(art: ArtTuning): boolean;
      write(art: ArtTuning, on: boolean): void;
    }
  | {
      kind: 'slider';
      label: string;
      min: number;
      max: number;
      step: number;
      read(art: ArtTuning): number;
      write(art: ArtTuning, value: number): void;
    };

type Group = {
  [K in keyof ArtTuning]: ArtTuning[K] extends { enabled: boolean } ? K : never;
}[keyof ArtTuning];
type NumberKey<K extends keyof ArtTuning> = {
  [P in keyof ArtTuning[K]]: ArtTuning[K][P] extends number ? P : never;
}[keyof ArtTuning[K]];

function toggle(label: string, group: Group): ArtControlSpec {
  return {
    kind: 'toggle',
    label,
    read: (art) => art[group].enabled,
    write: (art, on) => {
      art[group].enabled = on;
    },
  };
}

function slider<K extends keyof ArtTuning>(
  label: string,
  group: K,
  key: NumberKey<K>,
  min: number,
  max: number,
  step: number,
): ArtControlSpec {
  return {
    kind: 'slider',
    label,
    min,
    max,
    step,
    read: (art) => art[group][key] as number,
    write: (art, value) => {
      (art[group] as Record<NumberKey<K>, number>)[key] = value;
    },
  };
}

export const ART_CONTROLS: readonly ArtControlSpec[] = [
  toggle('fins', 'fins'),
  slider('ripple', 'fins', 'ripple', 0, 3, 0.05),
  slider('lag s', 'fins', 'lagSec', 0, 0.6, 0.01),
  slider('spring Hz', 'fins', 'springHz', 0.5, 4, 0.05),
  slider('damping', 'fins', 'springDamping', 0.1, 1, 0.01),
  slider('glow', 'fins', 'glow', 0, 3, 0.05),
  toggle('caustics', 'caustics'),
  slider('strength', 'caustics', 'strength', 0, 3, 0.05),
  slider('scale', 'caustics', 'scale', 1, 10, 0.1),
  slider('speed', 'caustics', 'speed', 0, 3, 0.05),
  slider('sand grain', 'sand', 'grain', 0, 3, 0.05),
  toggle('shafts', 'shafts'),
  slider('strength', 'shafts', 'strength', 0, 3, 0.05),
  toggle('particles', 'particles'),
  slider('brightness', 'particles', 'brightness', 0, 3, 0.05),
  slider('count', 'particles', 'count', 0, 400, 10),
  toggle('plants', 'plants'),
  slider('sway', 'plants', 'sway', 0, 4, 0.05),
];

export interface ArtControls {
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * The `?debug` art panel: switches and strengths for each phase 5 effect, so an effect's
 * frame time can be compared on and off and its look tuned live. Nothing here is saved.
 */
export function createArtControls(
  art: ArtTuning,
  parent: HTMLElement = document.body,
): ArtControls {
  const panel = document.createElement('div');
  panel.style.cssText = [
    'position:fixed',
    'right:8px',
    'bottom:8px',
    'z-index:11',
    'padding:6px 8px',
    'font:12px/1.4 ui-monospace,Consolas,monospace',
    'color:#cfe8ff',
    'background:rgba(0,0,0,0.55)',
    'border-radius:4px',
    'display:none',
    'grid-template-columns:auto 140px 3.5em',
    'gap:2px 8px',
    'align-items:center',
  ].join(';');

  const updaters: (() => void)[] = [];
  for (const [index, spec] of ART_CONTROLS.entries()) {
    const label = document.createElement('label');
    label.textContent = spec.label;
    const input = document.createElement('input');
    input.id = `bettabyte-art-${index}`;
    label.htmlFor = input.id;
    const value = document.createElement('span');
    if (spec.kind === 'toggle') {
      // Group headings: the switch for everything listed under it.
      label.style.fontWeight = 'bold';
      input.type = 'checkbox';
      input.style.justifySelf = 'start';
      const sync = () => {
        input.checked = spec.read(art);
      };
      input.addEventListener('change', () => spec.write(art, input.checked));
      updaters.push(sync);
      sync();
    } else {
      input.type = 'range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      const sync = () => {
        const current = spec.read(art);
        input.value = String(current);
        value.textContent = current.toFixed(2);
      };
      input.addEventListener('input', () => {
        spec.write(art, Number(input.value));
        sync();
      });
      updaters.push(sync);
      sync();
    }
    panel.append(label, input, value);
  }

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = 'reset art';
  reset.style.cssText = 'grid-column:1 / -1;justify-self:start;font:inherit';
  reset.addEventListener('click', () => {
    resetArtTuning(art);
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
