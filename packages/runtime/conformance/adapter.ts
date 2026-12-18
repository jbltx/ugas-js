// The seam between the UGAS conformance corpora and this runtime.
// A pillar that lands fills in `core` or `behavior`; everything else stays UNSUPPORTED.
import type { AttributeDefinition } from '../src/gc/attributes.ts';
import { GameplayController, sameInstant, type ApplyResult } from '../src/gc/controller.ts';
import { tagAndParents } from '../src/gc/tags.ts';
import { packController } from './pack.ts';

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

interface Snapshot { current: Record<string, number>; base: Record<string, number>; tags: Map<string, number> }

function snapshot(gc: GameplayController): Snapshot {
  const current: Record<string, number> = {};
  const base: Record<string, number> = {};
  for (const n of gc.attributeNames) {
    current[n] = gc.currentValue(n);
    base[n] = gc.baseValue(n);
  }
  return { current, base, tags: gc.explicitTags() };
}

/** The scenario's controller: written inline (`world`) or built from a genre pack (`pack`). */
function controllerFor(s: CoreScenario): GameplayController {
  if (s.pack) return packController(s);
  const world = s.world!;
  return new GameplayController({
    attributes: world.attributes as unknown as AttributeDefinition[],
    effects: world.effects,
    ownedTags: world.owned_tags ?? [],
  });
}

/**
 * Runs one core scenario on a GameplayController. `step` is the host's update step:
 * the clock moves by `advance(step)` between the instants the scenario acts or observes at,
 * and `Infinity` jumps straight from one instant to the next.
 *
 * Expectations are read only for what to observe (which moment, names, effect, id),
 * never for a value.
 */
export function runCoreScenario(s: CoreScenario, step = Infinity): CoreObservation[] {
  const gc = controllerFor(s);
  const idIndex = new Map(s.timeline.flatMap((e, i) => (e.id ? [[e.id, i] as const] : [])));
  const indexOf = (id: string) => {
    const i = idIndex.get(id);
    if (i === undefined) throw new Error(`${s.id}: unknown timeline id ${JSON.stringify(id)}`);
    return i;
  };

  const times = [0, s.duration, ...s.timeline.flatMap((e) => (e.remove_at === undefined ? [e.at] : [e.at, e.remove_at]))];
  for (const e of s.expect) if ((e.check === 'state' || e.check === 'affordable') && e.at !== undefined) times.push(e.at);
  const instants = [...new Set(times)].sort((a, b) => a - b).filter((t, i, a) => i === 0 || !sameInstant(t, a[i - 1]!));

  const before = new Map<number, Snapshot>();
  const after = new Map<number, Snapshot>();
  const atState = new Map<number, Snapshot>();
  const affordable = new Map<number, boolean>();
  const results = new Map<number, ApplyResult>();
  const wantBefore = new Set<number>();
  const wantAfter = new Set<number>();
  for (const e of s.expect) if (e.check === 'state') {
    if (e.before !== undefined) wantBefore.add(indexOf(e.before));
    if (e.after !== undefined) wantAfter.add(indexOf(e.after));
  }

  for (const [k, t] of instants.entries()) {
    if (Number.isFinite(step))
      for (let next = gc.time + step; next < t && !sameInstant(next, t); next = gc.time + step) gc.advance(step);
    gc.advanceUntil(t);
    // §9.3 within one instant: applications, then explicit removals, then executions and expiries.
    s.timeline.forEach((e, i) => {
      if (!sameInstant(e.at, t)) return;
      if (wantBefore.has(i)) before.set(i, snapshot(gc));
      results.set(i, gc.applyEffect(e.apply));
      if (wantAfter.has(i)) after.set(i, snapshot(gc));
    });
    s.timeline.forEach((e, i) => {
      const handle = results.get(i)?.handle;
      if (e.remove_at !== undefined && sameInstant(e.remove_at, t) && handle != null) gc.removeEffect(handle);
    });
    gc.flush();
    atState.set(k, snapshot(gc));
    s.expect.forEach((e, j) => {
      if (e.check === 'affordable' && sameInstant(e.at, t)) affordable.set(j, gc.canAfford(e.cost));
    });
  }

  const stateAt = (t: number): Snapshot => {
    const k = instants.findIndex((x) => sameInstant(x, t));
    return atState.get(k)!;
  };
  const pick = <V>(names: Record<string, unknown>, read: (n: string) => V) =>
    Object.fromEntries(Object.keys(names).map((n) => [n, read(n)]));

  return s.expect.map((e, j): CoreObservation => {
    switch (e.check) {
      case 'state': {
        const snap = e.at !== undefined ? stateAt(e.at)
          : e.after !== undefined ? after.get(indexOf(e.after)) : before.get(indexOf(e.before!));
        if (!snap) throw new Error(`${s.id}: expect[${j}] names a moment that was never reached`);
        const all = new Map<string, number>();
        for (const [tag, n] of snap.tags) for (const t of tagAndParents(tag)) all.set(t, (all.get(t) ?? 0) + n);
        const o: CoreObservation = {};
        if (e.current) o.current = pick(e.current, (n) => snap.current[n]!);
        if (e.base) o.base = pick(e.base, (n) => snap.base[n]!);
        if (e.tags) o.tags = pick(e.tags, (n) => snap.tags.get(n) ?? 0);
        if (e.all_tags) o.all_tags = pick(e.all_tags, (n) => all.get(n) ?? 0);
        return o;
      }
      case 'executions': return { count: gc.executions(e.effect, e.until) };
      case 'application': {
        const r = results.get(indexOf(e.id));
        if (!r) throw new Error(`${s.id}: timeline entry ${JSON.stringify(e.id)} was never applied`);
        return { outcome: r.outcome };
      }
      case 'events':
        return { sequence: gc.events.filter((x) => x.effect === e.effect).map((x) => ({ event: x.event, at: x.at })) };
      case 'affordable': return { affordable: affordable.get(j)! };
    }
  });
}

/** Every core scenario, inline or pack, runs on the GameplayController. */
export const adapter: ConformanceAdapter = {
  core: (s) => runCoreScenario(s),
  behavior: () => UNSUPPORTED,
};
