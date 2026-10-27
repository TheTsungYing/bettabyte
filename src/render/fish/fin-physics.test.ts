import { describe, expect, it } from 'vitest';
import { TAU } from '../../sim/math';
import {
  createFinPhysics,
  type FinDrive,
  type FinPhysics,
  type FinRayRest,
  RAY_FREE_NODES,
  RAY_NODES,
  stepFinPhysics,
} from './fin-physics';

/** Straight rays from root to rim, in the model's frame, shaped like the betta's long fins. */
const RAYS: [number, number, number, number][] = [
  // root x, root y, rim x, rim y
  [-0.55, -0.05, -0.9, -0.5], // caudal, lower lobe
  [-0.3, 0.17, -0.5, 0.62], // dorsal
  [-0.24, -0.15, -0.5, -0.67], // anal
];
const CAUDAL = 0;
const DORSAL = 1;

function rig(): FinRayRest {
  const nodes = new Float32Array(RAYS.length * RAY_NODES * 3);
  const normals = new Float32Array(RAYS.length * 3);
  RAYS.forEach(([x0, y0, x1, y1], r) => {
    for (let j = 0; j < RAY_NODES; j++) {
      const t = j / (RAY_NODES - 1);
      nodes.set([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 0], (r * RAY_NODES + j) * 3);
    }
    normals.set([0, 0, 1], r * 3);
  });
  return { rays: RAYS.length, nodes, normals, flex: new Float32Array(RAYS.length).fill(1) };
}

const HZ = 1.5;
const DAMPING = 0.35;

function drive(vx = 0, spinY = 0, down = { x: 0, y: -1, z: 0 }): FinDrive {
  return {
    velocity: { x: vx, y: 0, z: 0 },
    spin: { x: 0, y: spinY, z: 0 },
    down,
    hz: HZ,
    damping: DAMPING,
    tailPhase: 0,
    tailAmplitude: 0,
    liveliness: 0,
    slack: 0,
    rootShift: new Float32Array(RAYS.length),
  };
}

/** A node's position; node RAY_FREE_NODES - 1 is the rim. */
function node(physics: FinPhysics, ray: number, j = RAY_FREE_NODES - 1) {
  const i = (ray * RAY_FREE_NODES + j) * 3;
  return {
    x: physics.position[i] as number,
    y: physics.position[i + 1] as number,
    z: physics.position[i + 2] as number,
  };
}

function rest(physics: FinPhysics, ray: number, j = RAY_FREE_NODES - 1) {
  const i = (ray * RAY_NODES + j + 1) * 3;
  return {
    x: physics.rest.nodes[i] as number,
    y: physics.rest.nodes[i + 1] as number,
    z: physics.rest.nodes[i + 2] as number,
  };
}

/** Runs `seconds` of frames; `speedAt(t)` is the sim's speed, held for each 10 Hz tick. */
function run(
  physics: FinPhysics,
  seconds: number,
  speedAt: (t: number) => number,
  frameSec = 1 / 60,
  spinAt: (t: number) => number = () => 0,
  onFrame?: (t: number) => void,
) {
  const d = drive();
  for (let t = frameSec; t <= seconds + 1e-9; t += frameSec) {
    const tick = Math.floor(t * 10) / 10;
    (d.velocity as { x: number }).x = speedAt(tick);
    (d.spin as { y: number }).y = spinAt(tick);
    stepFinPhysics(physics, d, frameSec);
    onFrame?.(t);
  }
}

/** A fresh rig, settled hovering. */
function hovering(): FinPhysics {
  const physics = createFinPhysics(rig());
  stepFinPhysics(physics, drive(), 1 / 60);
  return physics;
}

const segmentLengths = (physics: FinPhysics) => {
  const out: number[] = [];
  for (let r = 0; r < physics.rest.rays; r++) {
    let x = physics.rest.nodes[r * RAY_NODES * 3] as number;
    let y = physics.rest.nodes[r * RAY_NODES * 3 + 1] as number;
    let z = physics.rest.nodes[r * RAY_NODES * 3 + 2] as number;
    for (let j = 0; j < RAY_FREE_NODES; j++) {
      const p = node(physics, r, j);
      out.push(Math.hypot(p.x - x, p.y - y, p.z - z));
      ({ x, y, z } = p);
    }
  }
  return out;
};

describe('fin physics', () => {
  it('lets the fins sag a little at rest, and holds them there', () => {
    const physics = hovering();
    const settled = RAYS.map((_, r) => node(physics, r));
    for (let r = 0; r < RAYS.length; r++) {
      const sag = rest(physics, r).y - (settled[r]?.y as number);
      // A few hundredths of a BL on rays half a BL long: a droop, not a hang.
      expect(sag).toBeGreaterThan(0.01);
      expect(sag).toBeLessThan(0.08);
    }
    // The dorsal's rim leans back over; the caudal's lower lobe swings down and in.
    expect(node(physics, DORSAL).x).toBeLessThan(rest(physics, DORSAL).x);
    expect(node(physics, CAUDAL).x).toBeGreaterThan(rest(physics, CAUDAL).x);
    run(physics, 2, () => 0);
    for (let r = 0; r < RAYS.length; r++) {
      expect(node(physics, r).x).toBeCloseTo(settled[r]?.x as number, 4);
      expect(node(physics, r).y).toBeCloseTo(settled[r]?.y as number, 4);
    }
  });

  it('sags toward the low side when the fish rolls over', () => {
    const physics = createFinPhysics(rig());
    const roll = 0.26;
    stepFinPhysics(physics, drive(0, 0, { x: 0, y: -Math.cos(roll), z: Math.sin(roll) }), 1 / 60);
    for (let r = 0; r < RAYS.length; r++) expect(node(physics, r).z).toBeGreaterThan(0.005);
  });

  it('streams the fins back in the flow, the rims most, and further the faster', () => {
    const atRest = hovering();
    const cruise = createFinPhysics(rig());
    stepFinPhysics(cruise, drive(0.8), 1 / 60);
    const fast = createFinPhysics(rig());
    stepFinPhysics(fast, drive(3), 1 / 60);
    for (const ray of [CAUDAL, DORSAL]) {
      const still = node(atRest, ray).x;
      // A cruise already streams them well back; faster, they go further.
      expect(node(cruise, ray).x).toBeLessThan(still - 0.04);
      expect(node(fast, ray).x).toBeLessThan(node(cruise, ray).x - 0.01);
      const rimShift = node(atRest, ray).x - node(fast, ray).x;
      const midShift = node(atRest, ray, 0).x - node(fast, ray, 0).x;
      expect(rimShift).toBeGreaterThan(2 * midShift);
    }
    // Rays keep their length however hard they stream.
    const lengths = segmentLengths(createFinPhysics(rig()));
    segmentLengths(fast).forEach((l, i) => {
      expect(l).toBeCloseTo(lengths[i] as number, 4);
    });
  });

  it('carries the fins forward when the fish stops dead, then settles them back', () => {
    const physics = hovering();
    const still = node(physics, CAUDAL).x;
    // Burst to 3.2 BL/s at the sim's 13.6 BL/s², glide, then brake hard at 1.4 s.
    const speed = (t: number) =>
      t < 0.2 ? 0 : t < 1.4 ? Math.min(3.2, 13.6 * (t - 0.2)) : 3.2 * Math.exp(-(t - 1.4) / 0.37);
    let forward = Number.NEGATIVE_INFINITY;
    let back = Number.POSITIVE_INFINITY;
    run(physics, 6, speed, 1 / 60, undefined, (t) => {
      const x = node(physics, CAUDAL).x;
      if (t < 1.4) back = Math.min(back, x);
      else forward = Math.max(forward, x);
    });
    expect(back).toBeLessThan(still - 0.1);
    expect(forward).toBeGreaterThan(still + 0.02);
    expect(node(physics, CAUDAL).x).toBeCloseTo(still, 3);
  });

  it('swings the fins out of a turn', () => {
    // Turning left (positive spin) at 1 BL/s: the fins swing to the fish's right, +z.
    const physics = createFinPhysics(rig());
    stepFinPhysics(physics, drive(1), 1 / 60);
    run(
      physics,
      1.5,
      () => 1,
      1 / 60,
      () => 4.5,
    );
    for (let r = 0; r < RAYS.length; r++) {
      expect(node(physics, r).z).toBeGreaterThan(0.02);
      // Out, but held within an angle: never round the body, and the rim stays behind its root.
      expect(node(physics, r).z).toBeLessThan(0.25);
      expect(node(physics, r).x).toBeLessThan(rest(physics, r, -1).x);
    }
  });

  it('keeps most of the spread streaming at burst speed', () => {
    const fast = createFinPhysics(rig());
    stepFinPhysics(fast, drive(3.2), 1 / 60);
    run(fast, 1, () => 3.2);
    for (let r = 0; r < RAYS.length; r++) {
      const root = rest(fast, r, -1);
      const a = rest(fast, r);
      const b = node(fast, r);
      const turned = Math.abs(
        Math.atan2(b.y - root.y, b.x - root.x) - Math.atan2(a.y - root.y, a.x - root.x),
      );
      expect(turned).toBeLessThan(0.75);
    }
  });

  it('moves smoothly although the sim steps its velocity at 10 Hz', () => {
    /** Largest frame-to-frame second difference of the rim, at `fps`. */
    const worst = (fps: number) => {
      const physics = hovering();
      const xs: number[] = [];
      run(
        physics,
        3,
        // The sim's hardest start, 13.6 BL/s², stepped every tick.
        (t) => Math.min(Math.max(13.6 * (t - 0.5), 0), 2.5),
        1 / fps,
        undefined,
        () => {
          xs.push(node(physics, CAUDAL).x);
        },
      );
      let w = 0;
      for (let i = 2; i < xs.length; i++) {
        w = Math.max(
          w,
          Math.abs((xs[i] as number) - 2 * (xs[i - 1] as number) + (xs[i - 2] as number)),
        );
      }
      return w;
    };
    // A smooth curve's second difference shrinks with the square of the frame time, a kink's
    // only with the frame time: halving the frame time must cut it by nearly four.
    expect(worst(60) / worst(120)).toBeGreaterThan(3.2);
  });

  it('stays stable and close to the smooth result at 10 fps', () => {
    const speed = (t: number) => (t < 0.3 ? 0 : t < 1.5 ? 3 : 0);
    const spin = (t: number) => (t > 2 && t < 2.7 ? 4.5 : 0);
    const smooth = hovering();
    run(smooth, 4, speed, 1 / 60, spin);
    const coarse = hovering();
    const lengths = segmentLengths(coarse);
    run(coarse, 4, speed, 0.1, spin);
    expect(coarse.position.every(Number.isFinite)).toBe(true);
    segmentLengths(coarse).forEach((l, i) => {
      expect(l).toBeCloseTo(lengths[i] as number, 4);
    });
    for (let r = 0; r < RAYS.length; r++) {
      expect(Math.abs(node(coarse, r).x - node(smooth, r).x)).toBeLessThan(0.02);
      expect(Math.abs(node(coarse, r).y - node(smooth, r).y)).toBeLessThan(0.02);
    }
  });

  it('starts over settled after a long gap, whatever it was doing', () => {
    const physics = hovering();
    run(physics, 1, () => 3);
    // Paused for a while, then the fish is found cruising.
    stepFinPhysics(physics, drive(0.8), 5);
    const fresh = createFinPhysics(rig());
    stepFinPhysics(fresh, drive(0.8), 0);
    for (let i = 0; i < physics.position.length; i++) {
      expect(physics.position[i]).toBeCloseTo(fresh.position[i] as number, 5);
    }
    expect(physics.offsets.every(Number.isFinite)).toBe(true);
    // NaN gaps (a clock gone wrong) start over too.
    stepFinPhysics(physics, drive(0.8), Number.NaN);
    expect(physics.position.every(Number.isFinite)).toBe(true);
  });

  it('writes each node offset from rest for the shader, root excluded', () => {
    const physics = hovering();
    for (let r = 0; r < RAYS.length; r++) {
      for (let j = 0; j < RAY_FREE_NODES; j++) {
        const o = (r * RAY_FREE_NODES + j) * 4;
        expect(physics.offsets[o]).toBeCloseTo(node(physics, r, j).x - rest(physics, r, j).x, 6);
        expect(physics.offsets[o + 1]).toBeCloseTo(
          node(physics, r, j).y - rest(physics, r, j).y,
          6,
        );
      }
    }
  });
});

describe('fin physics, alive', () => {
  /** Rim positions of ray `ray` over `seconds` at 60 fps, from settled, with `setup` per frame. */
  function rimTrace(seconds: number, setup: (d: FinDrive, t: number) => void, ray = CAUDAL, j = 2) {
    const physics = createFinPhysics(rig());
    const d = drive();
    d.liveliness = 1;
    setup(d, 0);
    stepFinPhysics(physics, d, 1 / 60);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let t = 1 / 60; t <= seconds; t += 1 / 60) {
      setup(d, t);
      stepFinPhysics(physics, d, 1 / 60);
      const p = node(physics, ray, j);
      xs.push(p.x);
      ys.push(p.y);
    }
    return { xs, ys };
  }
  const span = (v: number[]) => Math.max(...v) - Math.min(...v);

  it('lets slow currents keep the rims moving at rest, gently and smoothly', () => {
    const { xs, ys } = rimTrace(12, () => {});
    const swing = Math.hypot(span(xs), span(ys));
    expect(swing).toBeGreaterThan(0.015);
    expect(swing).toBeLessThan(0.08);
    // Slow: the frame-to-frame change itself changes very little.
    for (let i = 2; i < xs.length; i++) {
      expect(
        Math.abs((xs[i] as number) - 2 * (xs[i - 1] as number) + (xs[i - 2] as number)),
      ).toBeLessThan(1e-4);
    }
  });

  it('flutters at the tail beat when swimming, the rim most', () => {
    const beat = (amplitude: number) => (d: FinDrive, t: number) => {
      (d.velocity as { x: number }).x = 0.8;
      d.tailPhase = (TAU * 2 * t) % TAU;
      d.tailAmplitude = amplitude;
    };
    const swing = (t: { xs: number[]; ys: number[] }) => Math.hypot(span(t.xs), span(t.ys));
    const calm = rimTrace(6, beat(0));
    const beating = rimTrace(6, beat(0.42));
    expect(swing(beating)).toBeGreaterThan(swing(calm) + 0.005);
    const mid = rimTrace(6, beat(0.42), CAUDAL, 0);
    expect(swing(beating)).toBeGreaterThan(2 * swing(mid));
  });

  it('lets a fast tail beat fade the flutter, so a burst adds no shiver', () => {
    const swing = (hz: number) => {
      const t = rimTrace(4, (d, time) => {
        (d.velocity as { x: number }).x = 1.5;
        d.tailPhase = (TAU * hz * time) % TAU;
        d.tailAmplitude = 1;
        d.liveliness = 1;
      });
      const late = (v: number[]) => v.slice(120);
      return Math.hypot(span(late(t.xs)), span(late(t.ys)));
    };
    expect(swing(5)).toBeLessThan(0.5 * swing(1.5));
  });
});

describe('fin physics, fin sizes', () => {
  it('swings a pliant fin further and settles it later than a stiff one', () => {
    /** How far the dorsal rim is carried forward after a stop, and when it is furthest. */
    const overshoot = (flex: number) => {
      const r = rig();
      r.flex.fill(flex);
      const physics = createFinPhysics(r);
      stepFinPhysics(physics, drive(), 1 / 60);
      const still = node(physics, DORSAL).x;
      let peak = 0;
      let at = 0;
      run(
        physics,
        4,
        (t) => (t < 0.2 ? 0 : t < 1.2 ? 2 : 0),
        1 / 60,
        undefined,
        (t) => {
          const d = node(physics, DORSAL).x - still;
          if (t > 1.2 && d > peak) {
            peak = d;
            at = t;
          }
        },
      );
      return { peak, at };
    };
    const pliant = overshoot(1.5);
    const stiff = overshoot(0.3);
    expect(pliant.peak).toBeGreaterThan(1.5 * stiff.peak);
    expect(pliant.at).toBeGreaterThan(stiff.at);
  });
});

describe('fin physics, rest and turns', () => {
  it('lets the fins go slack and hang lower as the fish falls asleep', () => {
    const awake = hovering();
    const asleep = createFinPhysics(rig());
    const d = drive();
    d.slack = 1;
    stepFinPhysics(asleep, d, 1 / 60);
    for (const ray of [CAUDAL, DORSAL]) {
      expect(node(asleep, ray).y).toBeLessThan(node(awake, ray).y - 0.005);
    }
  });

  it('drags the fins against the body carrying their roots sideways, then swings them back', () => {
    const physics = hovering();
    const d = drive();
    let out = 0;
    let back = 0;
    // The tail's root is carried 0.5 BL to the fish's left and straightens back, 0.5 s each.
    for (let t = 1 / 60; t <= 3; t += 1 / 60) {
      const shift = t < 0.5 ? -t : t < 1 ? -(1 - t) : 0;
      d.rootShift.fill(shift);
      stepFinPhysics(physics, d, 1 / 60);
      const z = node(physics, CAUDAL).z;
      if (t < 0.6) out = Math.max(out, z);
      else if (t < 1.4) back = Math.min(back, z);
    }
    expect(out).toBeGreaterThan(0.02);
    expect(back).toBeLessThan(-0.02);
    expect(Math.abs(node(physics, CAUDAL).z)).toBeLessThan(0.01);
  });
});
