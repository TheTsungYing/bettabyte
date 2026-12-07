import { describe, expect, it } from 'vitest';
import { DEFAULT_TANK_BOUNDS } from '../sim/world';
import { createArtTuning } from './art-tuning';
import { CAUSTIC_GLSL, createCaustics } from './caustics';
import { createLightShafts, SHAFT_FRAGMENT, SHAFT_GLSL } from './light-shafts';
import { createLighting, lightingFor } from './lighting';
import { glslFloat, LOOP_SEC, loopDrift, loopTime, loopWave } from './loop-time';
import { createParticles, layoutSpecks, MAX_SPECKS, SPECK_VERTEX, sinkLaps } from './particles';
import { SURFACE_FRAGMENT } from './tank';

const TAU = Math.PI * 2;

/** The rates each shader multiplies its time by, read from the GLSL it actually compiles. */
function timeRates(glsl: string, time: string): { waves: number[]; drifts: number[] } {
  const num = '-?\\d+(?:\\.\\d+)?(?:e-?\\d+)?';
  const waves = [...glsl.matchAll(new RegExp(`\\b${time} \\* (${num})`, 'g'))].map((m) =>
    Number(m[1]),
  );
  const drifts = [
    ...glsl.matchAll(new RegExp(`vec2\\( (${num}), (${num}) \\) \\* ${time}\\b`, 'g')),
  ].flatMap((m) => [Number(m[1]), Number(m[2])]);
  return { waves, drifts };
}

function expectWhole(value: number): void {
  expect(Math.abs(value - Math.round(value))).toBeLessThan(1e-9);
}

describe('loop time', () => {
  it('rounds a wave to whole cycles per loop, changing it by under 1%', () => {
    for (const rate of [
      0.07, 0.11, 0.13, 0.17, 0.19, 0.21, 0.37, 0.41, 0.43, 0.45, 0.5, 0.53, 0.61,
    ]) {
      const looped = loopWave(rate);
      expectWhole((looped * LOOP_SEC) / TAU);
      expect(Math.abs(looped / rate - 1)).toBeLessThan(0.01);
    }
  });

  it('rounds a drift to whole units per loop, changing it by 3% at most', () => {
    for (const rate of [0.004, 0.006, 0.008, 0.009, 0.011, 0.013]) {
      const looped = loopDrift(rate);
      expectWhole(looped * LOOP_SEC);
      expect(Math.abs(looped / rate - 1)).toBeLessThan(0.03);
    }
  });

  it('wraps time into one loop', () => {
    expect(loopTime(0)).toBe(0);
    expect(loopTime(LOOP_SEC - 0.5)).toBeCloseTo(LOOP_SEC - 0.5, 9);
    expect(loopTime(LOOP_SEC + 0.5)).toBeCloseTo(0.5, 9);
    expect(loopTime(-0.5)).toBeCloseTo(LOOP_SEC - 0.5, 9);
    expect(loopTime(30 * 86_400 + 12.25)).toBeCloseTo(12.25, 6);
  });

  it('writes GLSL floats with a decimal point and every digit', () => {
    expect(glslFloat(3600)).toBe('3600.0');
    expect(Number(glslFloat(loopWave(0.61)))).toBe(loopWave(0.61));
  });

  it('gives every time term in the light shaders whole cycles per loop', () => {
    const shaders = [
      { glsl: CAUSTIC_GLSL, time: 't' },
      { glsl: SURFACE_FRAGMENT, time: 't' },
      { glsl: SHAFT_GLSL, time: 'uShaftTime' },
      { glsl: SHAFT_FRAGMENT, time: 'uShaftTime' },
      { glsl: SPECK_VERTEX, time: 't' },
    ];
    let terms = 0;
    for (const { glsl, time } of shaders) {
      const { waves, drifts } = timeRates(glsl, time);
      for (const rate of waves) expectWhole((rate * LOOP_SEC) / TAU);
      for (const rate of drifts) expectWhole(rate * LOOP_SEC);
      terms += waves.length + drifts.length;
    }
    // Caustics: 6 waves, 4 drifts; water surface: 2 and 4; shaft code: 3, plus 3 + 1 in the
    // ribbons; specks: 4.
    expect(terms).toBe(27);
  });

  it('keeps the shader time terms continuous across the wrap', () => {
    const { waves, drifts } = timeRates(CAUSTIC_GLSL, 't');
    const step = 1 / 60;
    for (const t of [LOOP_SEC - step / 2, 5 * LOOP_SEC - step / 2]) {
      const before = loopTime(t);
      const after = loopTime(t + step);
      expect(after).toBeLessThan(before); // the uniform did wrap
      for (const rate of waves) {
        expect(Math.abs(Math.sin(rate * after) - Math.sin(rate * before))).toBeLessThan(
          Math.abs(rate) * step + 1e-9,
        );
      }
      for (const rate of drifts) {
        // A texture offset: only the fraction matters.
        const jump = Math.abs(rate * after - rate * before) % 1;
        expect(Math.min(jump, 1 - jump)).toBeLessThan(Math.abs(rate) * step + 1e-9);
      }
    }
  });

  it('brings every speck back to where it started after one loop', () => {
    const bounds = DEFAULT_TANK_BOUNDS;
    const span = 2 * bounds.halfHeight;
    const { positions, laps } = layoutSpecks(bounds, MAX_SPECKS);
    const yAt = (i: number, t: number) => {
      const sink = ((laps[i] as number) * span) / LOOP_SEC;
      const a = (positions[i * 3 + 1] as number) + bounds.halfHeight - t * sink;
      return -bounds.halfHeight + (((a % span) + span) % span);
    };
    for (let i = 0; i < MAX_SPECKS; i++) {
      expectWhole(laps[i] as number);
      expect(laps[i]).toBeGreaterThanOrEqual(1);
      expect(yAt(i, LOOP_SEC)).toBeCloseTo(yAt(i, 0), 9);
    }
    // Still between the slowest and fastest sink speeds the specks were tuned with.
    expect(sinkLaps(0, span)).toBe(4);
    expect(sinkLaps(1, span)).toBe(24);
  });
});

describe('light uniforms across the wrap', () => {
  const lighting = lightingFor(1, 0, createLighting());

  it('moves the caustics smoothly across the wrap and when the speed slider moves', () => {
    const caustics = createCaustics(DEFAULT_TANK_BOUNDS.halfHeight);
    const art = createArtTuning();
    const step = 1 / 60;
    let t = LOOP_SEC - 1;
    caustics.update(t, lighting, art);
    let previous = caustics.uniforms.uCausticTime.value;
    let wrapped = false;
    for (let frame = 0; frame < 120; frame++) {
      if (frame === 30) art.caustics.speed = 2.5;
      if (frame === 90) art.caustics.speed = 0.4;
      t += step;
      caustics.update(t, lighting, art);
      const now = caustics.uniforms.uCausticTime.value;
      expect(now).toBeGreaterThanOrEqual(0);
      expect(now).toBeLessThan(LOOP_SEC);
      // Either one frame's worth at the current speed, or that across the wrap.
      const advance = loopTime(now - previous);
      expect(advance).toBeCloseTo(step * art.caustics.speed, 6);
      if (now < previous) wrapped = true;
      previous = now;
    }
    expect(wrapped).toBe(true);
    caustics.dispose();
  });

  it('wraps the shaft and speck clocks at the loop', () => {
    const shafts = createLightShafts(DEFAULT_TANK_BOUNDS, -DEFAULT_TANK_BOUNDS.halfHeight);
    const particles = createParticles(DEFAULT_TANK_BOUNDS, shafts.uniforms);
    const art = createArtTuning();
    for (const t of [LOOP_SEC - 0.01, LOOP_SEC + 0.01, 3 * 86_400 + 7]) {
      shafts.update(t, lighting, art);
      particles.update(t, lighting, art, 1);
      expect(shafts.uniforms.uShaftTime.value).toBeCloseTo(loopTime(t), 9);
      expect(particles.points.material).toBeDefined();
    }
    const uTime = (
      particles.points.material as unknown as { uniforms: { uTime: { value: number } } }
    ).uniforms.uTime.value;
    expect(uTime).toBeCloseTo(loopTime(3 * 86_400 + 7), 9);
    shafts.dispose();
    particles.dispose();
  });
});
