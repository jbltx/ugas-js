// The seam between the UGAS conformance corpora and this runtime.
// A pillar that lands fills in `core` or `behavior`; everything else stays UNSUPPORTED.
import type { AttributeDefinition } from '../src/gc/attributes.ts';
import type { ActivationResult } from '../src/gc/abilities.ts';
import { ControllerGroup, GameplayController, sameInstant, type ApplyResult, type Vec3 } from '../src/gc/controller.ts';
import { tagAndParents } from '../src/gc/tags.ts';
import { packController, type PackSpec } from './pack.ts';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** One scenario of conformance/core (see its README). */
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

/** One observation per `expect` entry, carrying the asserted keys. */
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

/** The key of the one controller of a single-controller scenario. */
const ONLY = '';

/** A `pack.controllers` entry: a pack controller with its id and optional anchor and team. */
interface PackEntry extends Omit<PackSpec, 'name'> { id: string; position?: [number, number, number]; team?: string }

/**
 * The scenario's controllers by id, in declared order, all in one group (one clock, one order
 * of events, and each other's spatial candidates): written inline (`world`, one or several) or
 * built from a genre pack (`pack`, one or several). Each is created completely before the next.
 */
function controllersFor(s: CoreScenario, group: ControllerGroup): Map<string, GameplayController> {
  if (s.pack?.controllers) {
    const entries = s.pack.controllers as unknown as PackEntry[];
    return new Map(entries.map((c) => [c.id, packController(s, { ...c, name: s.pack!.name }, {
      group, ...(c.position && { anchor: c.position as Vec3 }), ...(c.team !== undefined && { team: c.team }),
    })]));
  }
  if (s.pack) return new Map([[ONLY, packController(s, undefined, { group })]]);
  const world = s.world!;
  const make = (attributes: Json[], ownedTags: string[] = []) => new GameplayController({
    attributes: attributes as unknown as AttributeDefinition[], effects: world.effects, ownedTags, group,
  });
  if (!world.controllers) return new Map([[ONLY, make(world.attributes ?? [], world.owned_tags)]]);
  return new Map(world.controllers.map((c) => [c.id, make(c.attributes, c.owned_tags)]));
}

/** Parts of the format this driver does not run yet: an activation in an inline world (which has no ability entities). */
function unsupportedParts(s: CoreScenario): boolean {
  return !s.pack && s.timeline.some((e) => e.activate !== undefined);
}

/** The handle of the controller's one grant of an ability. */
function grantOf(s: CoreScenario, gc: GameplayController, ability: string): number {
  const grants = gc.grantedAbilities().filter((g) => g.ability === ability);
  if (grants.length !== 1) throw new Error(`${s.id}: the controller holds ${grants.length} grants of ${JSON.stringify(ability)}`);
  return grants[0]!.handle;
}

/**
 * Runs one core scenario on a GameplayController. `step` is the host's update step:
 * the clock moves by `advance(step)` between the instants the scenario acts or observes at,
 * and `Infinity` jumps straight from one instant to the next.
 *
 * Expectations are read only for what to observe (which moment, names, effect, id),
 * never for a value.
 */
export function runCoreScenario(s: CoreScenario, step = Infinity): CoreObservation[] | typeof UNSUPPORTED {
  if (unsupportedParts(s)) return UNSUPPORTED;
  const group = new ControllerGroup();
  const gcs = controllersFor(s, group);
  const all = [...gcs.values()];
  const gcOf = (id: string | undefined): GameplayController => {
    const gc = gcs.get(id ?? ONLY);
    if (!gc) throw new Error(`${s.id}: unknown controller ${JSON.stringify(id)}`);
    return gc;
  };
  let now = 0;
  const idIndex = new Map(s.timeline.flatMap((e, i) => (e.id ? [[e.id, i] as const] : [])));
  const indexOf = (id: string) => {
    const i = idIndex.get(id);
    if (i === undefined) throw new Error(`${s.id}: unknown timeline id ${JSON.stringify(id)}`);
    return i;
  };

  const times = [0, s.duration, ...s.timeline.flatMap((e) => [e.at, ...(e.remove_at === undefined ? [] : [e.remove_at]),
    ...(e.cancel_at === undefined ? [] : [e.cancel_at])])];
  for (const e of s.expect)
    if ((e.check === 'state' || e.check === 'affordable' || e.check === 'active') && e.at !== undefined) times.push(e.at);
  const instants = [...new Set(times)].sort((a, b) => a - b).filter((t, i, a) => i === 0 || !sameInstant(t, a[i - 1]!));

  /** A snapshot of every controller at one moment. */
  type Moment = Map<GameplayController, Snapshot>;
  const snapAll = (): Moment => new Map(all.map((gc) => [gc, snapshot(gc)]));
  const before = new Map<number, Moment>();
  const after = new Map<number, Moment>();
  const atState = new Map<number, Moment>();
  const affordable = new Map<number, boolean>();
  const results = new Map<number, ApplyResult>();
  const activations = new Map<number, ActivationResult>();
  const active = new Map<number, boolean>();
  const wantBefore = new Set<number>();
  const wantAfter = new Set<number>();
  for (const e of s.expect) if (e.check === 'state') {
    if (e.before !== undefined) wantBefore.add(indexOf(e.before));
    if (e.after !== undefined) wantAfter.add(indexOf(e.after));
  }

  for (const [k, t] of instants.entries()) {
    // The host rule on one clock: every controller up to the instant, the calls, then the events due at it.
    if (Number.isFinite(step))
      for (let next = now + step; next < t && !sameInstant(next, t); next = now + step) {
        group.advanceUntil(next);
        group.flush();
        now = next;
      }
    group.advanceUntil(t);
    now = t;
    // §9.3 and §10.7 rule 8 within one instant: applications and activations in file order, then
    // explicit removals and cancellations, then (flush) due waits, executions and expiries.
    s.timeline.forEach((e, i) => {
      if (!sameInstant(e.at, t)) return;
      if (wantBefore.has(i)) before.set(i, snapAll());
      if (e.activate !== undefined) {
        const gc = gcOf(e.controller);
        activations.set(i, gc.tryActivateAbility(grantOf(s, gc, e.activate), e.target === undefined ? undefined : gcOf(e.target)));
      } else {
        const target = gcOf(e.target);
        results.set(i, target.applyEffect(e.apply!, { source: e.source === undefined ? target : gcOf(e.source) }));
      }
      if (wantAfter.has(i)) after.set(i, snapAll());
    });
    s.timeline.forEach((e, i) => {
      const handle = results.get(i)?.handle;
      if (e.remove_at !== undefined && sameInstant(e.remove_at, t) && handle != null) gcOf(e.target).removeEffect(handle);
      // Cancelling the grant cancels this entry's attempt; nothing happens if it was rejected or has ended.
      if (e.cancel_at !== undefined && sameInstant(e.cancel_at, t) && activations.get(i)?.activated) {
        const gc = gcOf(e.controller);
        gc.cancelAbility(grantOf(s, gc, e.activate!));
      }
    });
    group.flush();
    atState.set(k, snapAll());
    s.expect.forEach((e, j) => {
      if (e.check === 'affordable' && sameInstant(e.at, t)) affordable.set(j, gcOf(e.controller).canAfford(e.cost));
      if (e.check === 'active' && sameInstant(e.at, t)) {
        const gc = gcOf(e.controller);
        active.set(j, gc.isAbilityActive(grantOf(s, gc, e.ability)));
      }
    });
  }

  const stateAt = (t: number): Moment => {
    const k = instants.findIndex((x) => sameInstant(x, t));
    return atState.get(k)!;
  };
  const pick = <V>(names: Record<string, unknown>, read: (n: string) => V) =>
    Object.fromEntries(Object.keys(names).map((n) => [n, read(n)]));

  return s.expect.map((e, j): CoreObservation => {
    switch (e.check) {
      case 'state': {
        const moment = e.at !== undefined ? stateAt(e.at)
          : e.after !== undefined ? after.get(indexOf(e.after)) : before.get(indexOf(e.before!));
        const snap = moment?.get(gcOf(e.controller));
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
      case 'executions': return { count: gcOf(e.controller).executions(e.effect, e.until) };
      case 'application': {
        const r = results.get(indexOf(e.id));
        if (!r) throw new Error(`${s.id}: timeline entry ${JSON.stringify(e.id)} was never applied`);
        return { outcome: r.outcome };
      }
      case 'events':
        return { sequence: gcOf(e.controller).events.filter((x) => x.effect === e.effect).map((x) => ({ event: x.event, at: x.at })) };
      case 'affordable': return { affordable: affordable.get(j)! };
      case 'activation': {
        const r = activations.get(indexOf(e.id));
        if (!r) throw new Error(`${s.id}: timeline entry ${JSON.stringify(e.id)} was never activated`);
        return { outcome: r.activated ? 'activated' : 'rejected' };
      }
      case 'active': return { active: active.get(j)! };
    }
  });
}

/** Every core scenario, inline or pack, runs on the GameplayController; so do the engine scenarios without abilities. */
export const adapter: ConformanceAdapter = {
  core: (s) => runCoreScenario(s),
  behavior: () => UNSUPPORTED,
};
