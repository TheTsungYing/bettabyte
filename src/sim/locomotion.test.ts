import { describe, expect, it } from 'vitest';
import {
  createKinematics,
  type Kinematics,
  type LocomotionCommand,
  speedOf,
  stepLocomotion,
  type TankBounds,
} from './locomotion';
import { DEFAULT_FISH_TUNING as T } from './tuning';

const DT = 0.1;
const BL = T.bodyLength;
const ROOMY: TankBounds = { halfWidth: 100, halfHeight: 100, halfDepth: 100 };

function command(overrides: Partial<LocomotionCommand> = {}): LocomotionCommand {
  return {
    desiredYaw: 0,
    desiredPitch: 0,
    thrust: 0,
    maxTurnRate: T.turnRateCruise,
    turnAccel: T.turnAccel,
    brake: 0,
    reverse: 0,
    ...overrides,
  };
}

function atRest(yaw = 0): Kinematics {
  return createKinematics({ x: 0, y: 0, z: 0 }, yaw);
}

describe('stepLocomotion', () => {
  it('turns smoothly toward the desired yaw within the rate and acceleration limits', () => {
    const k = atRest();
    const cmd = command({ desiredYaw: 2.5 });
    let overshoot = 0;
    for (let i = 0; i < 60; i++) {
      const rateBefore = k.yawRate;
      stepLocomotion(k, cmd, T, ROOMY, DT);
      expect(Math.abs(k.yawRate)).toBeLessThanOrEqual(cmd.maxTurnRate + 1e-9);
      expect(Math.abs(k.yawRate - rateBefore)).toBeLessThanOrEqual(T.turnAccel * DT + 1e-9);
      overshoot = Math.max(overshoot, k.yaw - 2.5);
    }
    expect(k.yaw).toBeCloseTo(2.5, 2);
    expect(overshoot).toBeLessThan(0.05);
  });

  it('turns the short way across +-PI', () => {
    const k = atRest(3);
    stepLocomotion(k, command({ desiredYaw: -3 }), T, ROOMY, DT);
    expect(k.yawRate).toBeGreaterThan(0);
  });

  it('clamps pitch even when asked to swim straight up', () => {
    const k = atRest();
    for (let i = 0; i < 100; i++) {
      stepLocomotion(k, command({ desiredPitch: Math.PI / 2, thrust: 0.3 }), T, ROOMY, DT);
      expect(Math.abs(k.pitch)).toBeLessThanOrEqual(T.maxPitch);
    }
    expect(k.pitch).toBeCloseTo(T.maxPitch);
  });

  it('reaches burst speed in a few tail beats and never exceeds maxSpeed', () => {
    const k = atRest();
    for (let i = 0; i < 4; i++) stepLocomotion(k, command({ thrust: 1 }), T, ROOMY, DT);
    expect(speedOf(k) / BL).toBeGreaterThan(3);
    for (let i = 0; i < 100; i++) {
      stepLocomotion(k, command({ thrust: 1 }), T, ROOMY, DT);
      expect(speedOf(k) / BL).toBeLessThanOrEqual(T.maxSpeed);
    }
  });

  it('glides: without thrust the speed only decays', () => {
    const k = atRest();
    k.velocity.x = 3.5 * BL;
    let last = speedOf(k);
    for (let i = 0; i < 50; i++) {
      stepLocomotion(k, command(), T, ROOMY, DT);
      expect(speedOf(k)).toBeLessThan(last);
      last = speedOf(k);
    }
    expect(last / BL).toBeLessThan(T.hoverSpeed);
  });

  it('sheds sideways velocity so the fish moves where it points', () => {
    const k = atRest();
    k.velocity.z = BL;
    for (let i = 0; i < 10; i++) stepLocomotion(k, command({ thrust: 0.1 }), T, ROOMY, DT);
    expect(Math.abs(k.velocity.z)).toBeLessThan(0.01 * BL);
    expect(k.velocity.x).toBeGreaterThan(0);
  });

  it('stops sooner while braking with the pectoral fins', () => {
    const coast = atRest();
    const brake = atRest();
    coast.velocity.x = BL;
    brake.velocity.x = BL;
    for (let i = 0; i < 10; i++) {
      stepLocomotion(coast, command(), T, ROOMY, DT);
      stepLocomotion(brake, command({ brake: T.hoverBrake }), T, ROOMY, DT);
    }
    expect(speedOf(brake)).toBeLessThan(speedOf(coast) * 0.25);
  });

  it('never leaves the tank, even when driven into a wall', () => {
    const bounds: TankBounds = { halfWidth: 1, halfHeight: 1, halfDepth: 1 };
    const k = atRest();
    for (let i = 0; i < 200; i++) stepLocomotion(k, command({ thrust: 1 }), T, bounds, DT);
    expect(k.position.x).toBeCloseTo(1 - T.skin * BL);
    expect(k.velocity.x).toBe(0);
  });
});
