import type { ActiveCueSnapshot, CueSnapshot, Quat, Snapshot, Vec3 } from './snapshot.ts';

/** The only surface a host (viewer, headless) receives. Suits React's useSyncExternalStore. */
export interface ViewerPort {
  /** Same object until the next change. */
  getSnapshot(): Snapshot;
  /** Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Advance runtime time by dt seconds (one tick). */
  advance(dt: number): void;
  /** Seam 1: report an instance's pose (§17.1). */
  setAnchorPose(id: string, position: Vec3, rotation?: Quat): void;
  /** Seam 2: raw input value, e.g. setRawInput('Key.W', 1). */
  setRawInput(input: string, value: number): void;
  /** The cues triggered since the last call (or since load), in processing order; presentation only (§12). */
  drainCues(): CueSnapshot[];
  /** The looping cues that are on, per instance in instance order, tags in ordinal order (§12.4 `GetActiveCues`). */
  activeCues(): ActiveCueSnapshot[];
}
