import { parseScript, runScript, type CueSnapshot, type Snapshot } from '@ugas/runtime';

export interface UgasHook {
  snapshot(): Snapshot;
  set(input: string, value: number | readonly number[]): void;
  /** Resolves once round(seconds * 60) physics ticks have run. */
  advance(seconds: number): Promise<void>;
  /** The cues (§12) since the last call, in processing order; a `run` observation lists those since the previous one. */
  drainCues(): CueSnapshot[];
  run(script: unknown): Promise<Record<string, Snapshot>>;
}

declare global {
  interface Window {
    ugas?: UgasHook;
    ugasReady?: boolean;
  }
}

export function makeHook(base: Omit<UgasHook, 'run'>): UgasHook {
  return { ...base, run: (script) => runScript(parseScript(script), base) };
}
