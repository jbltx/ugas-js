// The core conformance scenario format of the UGAS spec (conformance/core/README.md, "Scenario format").

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** One scenario of conformance/core or conformance/engine. */
export interface CoreScenario {
  id: string;
  series: string;
  title: string;
  spec: string[];
  comment?: string;
  world?: { attributes?: Json[]; effects: Json[]; owned_tags?: string[]; controllers?: InlineController[] };
  pack?: { name: string; controller?: string; controllers?: Json[]; [key: string]: Json | undefined };
  /** An `activate` entry (series E, ability activation) has no `apply`. */
  timeline: { at: number; apply?: string; activate?: string; id?: string; remove_at?: number; cancel_at?: number;
    comment?: string; source?: string; target?: string; controller?: string }[];
  duration: number;
  expect: CoreExpectation[];
}

/** A controller of an inline world with several controllers (engine part "Several controllers"). */
export interface InlineController { id: string; attributes: Json[]; owned_tags?: string[] }

/** `controller` names the observed controller when the world has several. */
export type CoreExpectation =
  | { check: 'state'; controller?: string; at?: number; after?: string; before?: string;
      current?: Record<string, number>; base?: Record<string, number>;
      tags?: Record<string, number>; all_tags?: Record<string, number> }
  | { check: 'executions'; controller?: string; effect: string; count: number; until?: number }
  | { check: 'application'; id: string; outcome: Outcome }
  | { check: 'events'; controller?: string; effect: string; sequence: { event: string; at: number }[] }
  | { check: 'affordable'; controller?: string; at: number; cost: string; affordable: boolean }
  | { check: 'activation'; id: string; outcome: ActivationOutcome }
  | { check: 'active'; controller?: string; at: number; ability: string; active: boolean };

export type ActivationOutcome = 'activated' | 'rejected';

export type Outcome = 'applied' | 'merged' | 'queued' | 'rejected';

/** One observation per `expect` entry, carrying the asserted keys (the spec's `--results` shape). */
export interface CoreObservation {
  current?: Record<string, number>;
  base?: Record<string, number>;
  tags?: Record<string, number>;
  all_tags?: Record<string, number>;
  count?: number;
  outcome?: Outcome | ActivationOutcome;
  active?: boolean;
  sequence?: { event: string; at: number }[];
  affordable?: boolean;
}

/** What the driver returns for a scenario that uses a part it does not run. */
export const UNSUPPORTED = Symbol('unsupported');

/**
 * Thrown by the driver for a scenario that names something absent from the data
 * (`scenario-missing`) or is inconsistent in itself (`scenario-invalid`).
 */
export class ScenarioError extends Error {
  readonly code: 'scenario-missing' | 'scenario-invalid';
  constructor(code: 'scenario-missing' | 'scenario-invalid', message: string) {
    super(message);
    this.code = code;
  }
}
