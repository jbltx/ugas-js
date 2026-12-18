// The core conformance scenario format of the UGAS spec (conformance/core/README.md, "Scenario format").

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** One scenario of conformance/core or conformance/engine. */
export interface CoreScenario {
  id: string;
  series: string;
  title: string;
  spec: string[];
  comment?: string;
  /** `curves`: the curves a magnitude may name (§9.4.2); from the spec's main branch, not yet in the pinned format schema. */
  /**
   * `configurations` and `scene`: engine part "Scenes, regions and movement", from the spec's main
   * branch. `scene` is a `scene` entity written inline; its placements are the controllers.
   */
  world?: { attributes?: Json[]; effects: Json[]; owned_tags?: string[]; controllers?: InlineController[]; curves?: Json[];
    configurations?: InlineConfiguration[]; scene?: { [key: string]: Json } };
  /** `scene`: a scene entity's `Name` in the pack, or a scene written inline (spec main). */
  pack?: { name: string; controller?: string; controllers?: Json[]; scene?: string | { [key: string]: Json }; [key: string]: Json | undefined };
  /**
   * An `activate` entry (series E, ability activation) has no `apply`. A `move` entry sets a
   * controller's anchor `to`, an `evaluate: "regions"` entry is one region evaluation (spec main).
   */
  timeline: { at: number; apply?: string; activate?: string; id?: string; remove_at?: number; cancel_at?: number;
    comment?: string; source?: string; target?: string; controller?: string;
    move?: string; to?: [number, number, number]; evaluate?: 'regions';
    /** With `apply`: the application's `Level` (§9.9), 1 when absent; from the spec's main branch. */
    level?: number }[];
  duration: number;
  expect: CoreExpectation[];
}

/** A controller of an inline world with several controllers (engine part "Several controllers"). */
export interface InlineController { id: string; attributes: Json[]; owned_tags?: string[] }

/** A controller configuration of an inline scene world, in the format's own keys (spec main). */
export interface InlineConfiguration { name: string; attributes: Json[]; owned_tags?: string[]; active_effects?: string[]; team?: string }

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
  | { check: 'active'; controller?: string; at: number; ability: string; active: boolean }
  /** Whether the scene was loaded; the corpus only asserts `false`, a refused scene (§18.2, spec main). */
  | { check: 'scene'; loaded: boolean };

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
  loaded?: boolean;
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
