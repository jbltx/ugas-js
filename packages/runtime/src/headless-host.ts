import { advanceWorldSave } from './offline.ts';
import type { PlaytestHost } from './playtest.ts';
import type { World } from './world.ts';

/**
 * Physics-free host: no gravity, no collisions. Positions follow the move intent directly.
 * advance(seconds) runs ceil(seconds / step) equal sub-steps, so long and short advances agree.
 * load(data) loads a save into the world in place: the inputs the host holds and its binding remaps
 * are the host's, not part of a save, and stay; a held input stays off until released. Cues of the replaced world
 * not drained yet are kept for the next drain; the load itself emits none. load(data, { elapsed })
 * advances the save by `elapsed` seconds first (§14.5, `advanceWorldSave`): the executions missed
 * in the gap are discarded.
 */
export function createHeadlessHost(initial: World, options?: { step?: number }): PlaytestHost & Required<Pick<PlaytestHost, 'save' | 'load' | 'destroy' | 'unload'>> & { readonly world: World } {
  const step = options?.step ?? 1 / 60;
  if (!(step > 0)) throw new Error(`createHeadlessHost: step must be positive, got ${step}`);
  const world = initial;
  let earlier: ReturnType<World['drainCues']> = [];
  return {
    get world() {
      return world;
    },
    set(input, value, player) {
      world.setRawInput(input, value, player);
    },
    save() {
      return world.save();
    },
    load(data, options) {
      // Offline time (§14.5): advanced before anything changes; a refused save changes nothing.
      const doc = options === undefined ? data : advanceWorldSave(world.game, data, options.elapsed).save;
      // Loaded in place: the world keeps its remaps and raw input (an input held across the load
      // stays off until released, §11.9).
      earlier.push(...world.drainCues());
      world.load(doc);
    },
    destroy(id) {
      world.destroy(id);
    },
    unload() {
      world.unload();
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
      const out = [...earlier, ...world.drainCues()];
      earlier = [];
      return out;
    },
  };
}
