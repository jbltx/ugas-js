import type { PlaytestHost } from './playtest.ts';
import type { World } from './world.ts';

/**
 * Physics-free host: no gravity, no collisions. Positions follow the move intent directly.
 * advance(seconds) runs ceil(seconds / step) equal sub-steps, so long and short advances agree.
 */
export function createHeadlessHost(world: World, options?: { step?: number }): PlaytestHost {
  const step = options?.step ?? 1 / 60;
  if (!(step > 0)) throw new Error(`createHeadlessHost: step must be positive, got ${step}`);
  return {
    set(input, value, player) {
      world.setRawInput(input, value, player);
    },
    advance(seconds) {
      if (!(seconds >= 0)) throw new Error(`advance: seconds must be a non-negative number, got ${seconds}`);
      if (seconds === 0) return;
      const n = Math.max(1, Math.ceil(seconds / step - 1e-9));
      const dt = seconds / n;
      for (let i = 0; i < n; i++) {
        world.advance(dt);
        for (const inst of world.getSnapshot().instances) {
          if (!inst.position || !inst.intent) continue;
          const [px, py, pz] = inst.position;
          const [vx, vy, vz] = inst.intent.velocity;
          world.setAnchorPose(inst.id, [px + vx * dt, py + vy * dt, pz + vz * dt]);
        }
      }
    },
    snapshot() {
      return world.getSnapshot();
    },
    drainCues() {
      return world.drainCues();
    },
  };
}
