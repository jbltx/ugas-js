// The seam between the UGAS conformance corpora and this runtime.
// A pillar that lands fills in `core` or `behavior`; everything else stays UNSUPPORTED.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** One scenario of conformance/core (see its README). */
export interface CoreScenario {
  id: string;
  series: string;
  title: string;
  spec: string[];
  comment?: string;
  world?: { attributes: Json[]; effects: Json[]; owned_tags?: string[] };
  pack?: { name: string; controller: string; [key: string]: Json };
  timeline: { at: number; apply: string; id?: string; remove_at?: number; comment?: string }[];
  duration: number;
  expect: CoreExpectation[];
}

export type CoreExpectation =
  | { check: 'state'; at?: number; after?: string; before?: string;
      current?: Record<string, number>; base?: Record<string, number>;
      tags?: Record<string, number>; all_tags?: Record<string, number> }
  | { check: 'executions'; effect: string; count: number; until?: number }
  | { check: 'application'; id: string; outcome: Outcome }
  | { check: 'events'; effect: string; sequence: { event: string; at: number }[] }
  | { check: 'affordable'; at: number; cost: string; affordable: boolean };

export type Outcome = 'applied' | 'merged' | 'queued' | 'rejected';

/** One observation per `expect` entry, carrying the asserted keys. */
export interface CoreObservation {
  current?: Record<string, number>;
  base?: Record<string, number>;
  tags?: Record<string, number>;
  all_tags?: Record<string, number>;
  count?: number;
  outcome?: Outcome;
  sequence?: { event: string; at: number }[];
  affordable?: boolean;
}

/** One fixture of conformance/behavior (see its README). */
export interface BehaviorFixture {
  version: number;
  id: string;
  description: string;
  model: 'async' | 'prediction' | 'rng';
  initial?: Record<string, Json>;
  steps: { op: string; args?: Record<string, Json>; expect?: Record<string, Json>; error?: string }[];
}

/** The model's observation after one step, plus `error` (null on success). */
export type BehaviorObservation = { error: string | null; [field: string]: Json };

export const UNSUPPORTED = Symbol('unsupported');

export interface ConformanceAdapter {
  core(scenario: CoreScenario): CoreObservation[] | typeof UNSUPPORTED;
  behavior(fixture: BehaviorFixture): BehaviorObservation[] | typeof UNSUPPORTED;
}

/** Milestone 1: no UGAS pillar is implemented yet. */
export const adapter: ConformanceAdapter = {
  core: () => UNSUPPORTED,
  behavior: () => UNSUPPORTED,
};
