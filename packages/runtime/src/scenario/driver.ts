// Drives one core conformance scenario on GameplayControllers and observes what its `expect`
// entries ask about. Expectations are read only for what to observe (which moment, names, effect,
// id), never for a value; comparing is compare.ts's job.
import { UgasError } from '../errors.ts';
import type { Game } from '../game.ts';
import type { ActivationResult } from '../gc/abilities.ts';
import type { AttributeDefinition } from '../gc/attributes.ts';
import { activationOwnedTagsEffect } from '../gc/abilities.ts';
import {
  ControllerGroup, GameplayController, OWNED_TAGS_EFFECT, sameInstant, type ApplyResult, type Vec3,
} from '../gc/controller.ts';
import { tagAndParents } from '../gc/tags.ts';
import { packController, type PackSpec } from './pack.ts';
import { ScenarioError, UNSUPPORTED, type CoreObservation, type CoreScenario, type Json } from './types.ts';

/** One controller's state in a frame. */
export interface ControllerState {
  current: Record<string, number>;
  base: Record<string, number>;
  /** Explicit tag counts, sorted by tag. */
  tags: Record<string, number>;
  /** Active effect instances by name, in application order (the generated owned-tags effect left out). */
  effects: string[];
  abilities: { ability: string; active: boolean }[];
}

/** Every controller's state at one instant, keyed by controller id (`''` for a single controller). */
export interface Frame { at: number; controllers: Record<string, ControllerState> }

export interface EventRecord { at: number; controller: string; effect: string; event: string }

/** One controller's state in a run trace (conformance/core/trace.schema.json). */
export interface TraceState { current: Record<string, number>; base: Record<string, number>; tags: Record<string, number> }

/** One event of a run trace: `state` with one controller, `controller` and `states` with several. */
export interface TraceEvent {
  at: number;
  event: string;
  effect?: string;
  ability?: string;
  timeline?: number;
  controller?: string;
  state?: TraceState;
  states?: Record<string, TraceState>;
}

/** A run trace (conformance/core/README.md, "Run traces"): `initial` with one controller, `initial_states` with several. */
export interface RunTrace {
  scenario: string;
  duration: number;
  initial?: TraceState;
  initial_states?: Record<string, TraceState>;
  events: TraceEvent[];
}

export interface PlayOptions {
  /** The data a `pack` scenario is built from. Ignored by an inline `world`. */
  game?: Game;
  /** The host's update step; `Infinity` (default) jumps from one instant to the next. */
  step?: number;
  /** Also record a frame at every instant an event is due between the visited instants, and the run trace. */
  trace?: boolean;
  /** Called once the controllers exist, before anything is checked or played, with them by id. */
  onControllers?: (controllers: ReadonlyMap<string, GameplayController>) => void;
}

export interface Play { observations: CoreObservation[]; states: Frame[]; events: EventRecord[]; trace?: RunTrace }

/** The key of the one controller of a single-controller scenario. */
const ONLY = '';

/** A `pack.controllers` entry: a pack controller with its id and optional anchor and team. */
interface PackEntry extends Omit<PackSpec, 'name'> { id: string; position?: [number, number, number]; team?: string }

/**
 * The part of the format this driver does not run, or undefined: an activation in an inline
 * world (which has no ability entities).
 */
export function unsupportedPart(s: CoreScenario): string | undefined {
  return !s.pack && s.timeline.some((e) => e.activate !== undefined)
    ? 'an ability activation in an inline world (it has no ability entities)' : undefined;
}

/**
 * The scenario's controllers by id, in declared order, all in one group (one clock, one order
 * of events, and each other's spatial candidates): written inline (`world`, one or several) or
 * built from `game` (`pack`, one or several). Each is created completely before the next.
 */
function controllersFor(s: CoreScenario, group: ControllerGroup, game: Game | undefined): Map<string, GameplayController> {
  if (s.pack) {
    if (!game) throw new Error(`${s.id}: a pack scenario needs a game`);
    if (s.pack.controllers) {
      const entries = s.pack.controllers as unknown as PackEntry[];
      return new Map(entries.map((c) => [c.id, packController(s, game, { ...c, name: s.pack!.name }, {
        group, ...(c.position && { anchor: c.position as Vec3 }), ...(c.team !== undefined && { team: c.team }),
      })]));
    }
    return new Map([[ONLY, packController(s, game, undefined, { group })]]);
  }
  const world = s.world!;
  const make = (attributes: Json[], ownedTags: string[] = []) => new GameplayController({
    attributes: attributes as unknown as AttributeDefinition[], effects: world.effects, ownedTags, group,
  });
  if (!world.controllers) return new Map([[ONLY, make(world.attributes ?? [], world.owned_tags)]]);
  return new Map(world.controllers.map((c) => [c.id, make(c.attributes, c.owned_tags)]));
}

function controllerState(gc: GameplayController): ControllerState {
  const current: Record<string, number> = {};
  const base: Record<string, number> = {};
  for (const n of gc.attributeNames) {
    current[n] = gc.currentValue(n);
    base[n] = gc.baseValue(n);
  }
  const tags: Record<string, number> = {};
  for (const [t, n] of [...gc.explicitTags()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) tags[t] = n;
  return {
    current, base, tags,
    effects: gc.activeEffects().filter((e) => e.effect !== OWNED_TAGS_EFFECT).map((e) => e.effect),
    abilities: gc.grantedAbilities().map((g) => ({ ability: g.ability, active: gc.isAbilityActive(g.handle) })),
  };
}

/**
 * Plays one core scenario and observes every `expect` entry. Throws a `ScenarioError` for a name
 * the data does not have, a coded `UgasError` for data the runtime refuses or does not implement,
 * and returns UNSUPPORTED for a part of the format this driver does not run.
 */
export function playCoreScenario(s: CoreScenario, options: PlayOptions = {}): Play | typeof UNSUPPORTED {
  if (unsupportedPart(s)) return UNSUPPORTED;
  const step = options.step ?? Infinity;
  const trace = options.trace ?? false;
  // An inline world's curves are shared by all its controllers (§9.4.2).
  const group = new ControllerGroup(s.world?.curves ? { curves: s.world.curves } : {});
  const recorder = trace ? traceRecorder(group) : undefined;
  const gcs = controllersFor(s, group, options.game);
  options.onControllers?.(gcs);
  const all = [...gcs.values()];
  const idOf = new Map([...gcs].map(([id, gc]) => [gc, id]));
  const gcOf = (id: string | undefined): GameplayController => {
    const gc = gcs.get(id ?? ONLY);
    if (!gc) throw new ScenarioError('scenario-missing', `${s.id}: unknown controller ${JSON.stringify(id)}`);
    return gc;
  };
  const idIndex = new Map(s.timeline.flatMap((e, i) => (e.id ? [[e.id, i] as const] : [])));
  const indexOf = (id: string) => {
    const i = idIndex.get(id);
    if (i === undefined) throw new ScenarioError('scenario-invalid', `${s.id}: unknown timeline id ${JSON.stringify(id)}`);
    return i;
  };
  /** The handle of the controller's one grant of an ability. */
  const grantOf = (gc: GameplayController, ability: string): number => {
    const grants = gc.grantedAbilities().filter((g) => g.ability === ability);
    // A refused grant (§4.3) is not played as a Granted failure: the scenario needs what this
    // runtime refused, so the whole scenario carries the refusal's code and reason.
    const refused = grants.length === 0 ? gc.refusedGrants().find((r) => r.ability === ability) : undefined;
    if (refused) throw new UgasError(refused.code, `${s.id}: ability ${JSON.stringify(ability)} was refused when granted: ${refused.reason}`);
    if (grants.length === 0)
      throw new ScenarioError('scenario-missing', `${s.id}: the controller holds 0 grants of ${JSON.stringify(ability)}`);
    if (grants.length > 1)
      throw new UgasError('data-refused', `${s.id}: the controller holds ${grants.length} grants of ${JSON.stringify(ability)}`);
    return grants[0]!.handle;
  };

  // Everything the scenario names, before anything is played.
  const worldEffects = s.world ? new Set(s.world.effects.map((e) => (e as { Name?: unknown } | null)?.Name)) : undefined;
  for (const e of s.timeline) {
    for (const id of [e.controller, e.target, e.source]) if (id !== undefined) gcOf(id);
    if (e.activate !== undefined) gcOf(e.controller); else gcOf(e.target);
    if (e.apply !== undefined && worldEffects && !worldEffects.has(e.apply))
      throw new ScenarioError('scenario-missing', `${s.id}: no effect named ${JSON.stringify(e.apply)}`);
    if (e.activate !== undefined) grantOf(gcOf(e.controller), e.activate);
  }
  for (const e of s.expect) {
    if (e.check === 'application' || e.check === 'activation') { indexOf(e.id); continue; }
    const gc = gcOf(e.controller);
    if (e.check === 'state') {
      if (e.before !== undefined) indexOf(e.before);
      if (e.after !== undefined) indexOf(e.after);
      for (const n of [...Object.keys(e.current ?? {}), ...Object.keys(e.base ?? {})])
        if (!gc.attributeNames.includes(n))
          throw new ScenarioError('scenario-missing', `${s.id}: controller ${JSON.stringify(e.controller ?? ONLY)} has no attribute ${JSON.stringify(n)}`);
    }
    if (e.check === 'affordable' && worldEffects && !worldEffects.has(e.cost))
      throw new ScenarioError('scenario-missing', `${s.id}: no effect named ${JSON.stringify(e.cost)}`);
    if (e.check === 'active') grantOf(gc, e.ability);
  }

  const times = [0, s.duration, ...s.timeline.flatMap((e) => [e.at, ...(e.remove_at === undefined ? [] : [e.remove_at]),
    ...(e.cancel_at === undefined ? [] : [e.cancel_at])])];
  for (const e of s.expect)
    if ((e.check === 'state' || e.check === 'affordable' || e.check === 'active') && e.at !== undefined) times.push(e.at);
  const instants = [...new Set(times)].sort((a, b) => a - b).filter((t, i, a) => i === 0 || !sameInstant(t, a[i - 1]!));

  /** A snapshot of every controller at one moment. */
  type Moment = Map<GameplayController, ControllerState>;
  const snapAll = (): Moment => new Map(all.map((gc) => [gc, controllerState(gc)]));
  const frames: Frame[] = [];
  const frame = (at: number, moment: Moment) => {
    const last = frames[frames.length - 1];
    if (last && sameInstant(last.at, at)) frames.pop();
    frames.push({ at, controllers: Object.fromEntries([...moment].map(([gc, st]) => [idOf.get(gc)!, st])) });
  };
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
  const nextDue = (): number => {
    let d = Infinity;
    for (const gc of all) d = Math.min(d, gc.nextDue ?? Infinity);
    return d;
  };

  let now = 0;
  for (const [k, t] of instants.entries()) {
    // The host rule on one clock: every controller up to the instant, the calls, then the events due
    // at it. A trace also stops at each due instant before `t`, whatever the step.
    for (;;) {
      let stop = t;
      let due = false;
      if (Number.isFinite(step) && now + step < t && !sameInstant(now + step, t)) stop = now + step;
      if (trace) {
        const d = nextDue();
        if (d > now && d < t && !sameInstant(d, t) && (d < stop || sameInstant(d, stop))) {
          stop = d;
          due = true;
        }
      }
      if (stop === t) break;
      group.advanceUntil(stop);
      group.flush();
      now = stop;
      if (due) frame(stop, snapAll());
    }
    group.advanceUntil(t);
    now = t;
    // §9.3 and §10.7 rule 8 within one instant: applications and activations in file order, then
    // explicit removals and cancellations, then (flush) due waits, executions and expiries.
    s.timeline.forEach((e, i) => {
      if (!sameInstant(e.at, t)) return;
      if (wantBefore.has(i)) before.set(i, snapAll());
      const mark = recorder?.events.length ?? 0;
      if (e.activate !== undefined) {
        const gc = gcOf(e.controller);
        activations.set(i, gc.tryActivateAbility(grantOf(gc, e.activate), e.target === undefined ? undefined : gcOf(e.target)));
      } else {
        const target = gcOf(e.target);
        results.set(i, target.applyEffect(e.apply!, { source: e.source === undefined ? target : gcOf(e.source), ...(e.level !== undefined && { level: e.level }) }));
      }
      recorder?.markTimeline(i, mark, e.activate !== undefined ? 'ability' : 'effect');
      if (wantAfter.has(i)) after.set(i, snapAll());
    });
    s.timeline.forEach((e, i) => {
      const handle = results.get(i)?.handle;
      if (e.remove_at !== undefined && sameInstant(e.remove_at, t) && handle != null) gcOf(e.target).removeEffect(handle);
      // Cancelling the grant cancels this entry's attempt; nothing happens if it was rejected or has ended.
      if (e.cancel_at !== undefined && sameInstant(e.cancel_at, t) && activations.get(i)?.activated) {
        const gc = gcOf(e.controller);
        gc.cancelAbility(grantOf(gc, e.activate!));
      }
    });
    group.flush();
    const moment = snapAll();
    atState.set(k, moment);
    frame(t, moment);
    s.expect.forEach((e, j) => {
      if (e.check === 'affordable' && sameInstant(e.at, t)) affordable.set(j, gcOf(e.controller).canAfford(e.cost));
      if (e.check === 'active' && sameInstant(e.at, t)) {
        const gc = gcOf(e.controller);
        active.set(j, gc.isAbilityActive(grantOf(gc, e.ability)));
      }
    });
  }

  const stateAt = (t: number): Moment => {
    const k = instants.findIndex((x) => sameInstant(x, t));
    return atState.get(k)!;
  };
  const pick = <V>(names: Record<string, unknown>, read: (n: string) => V) =>
    Object.fromEntries(Object.keys(names).map((n) => [n, read(n)]));

  const observations = s.expect.map((e, j): CoreObservation => {
    switch (e.check) {
      case 'state': {
        const moment = e.at !== undefined ? stateAt(e.at)
          : e.after !== undefined ? after.get(indexOf(e.after)) : before.get(indexOf(e.before!));
        const snap = moment?.get(gcOf(e.controller));
        if (!snap) throw new Error(`${s.id}: expect[${j}] names a moment that was never reached`);
        const allTags = new Map<string, number>();
        for (const [tag, n] of Object.entries(snap.tags)) for (const t of tagAndParents(tag)) allTags.set(t, (allTags.get(t) ?? 0) + n);
        const o: CoreObservation = {};
        if (e.current) o.current = pick(e.current, (n) => snap.current[n]!);
        if (e.base) o.base = pick(e.base, (n) => snap.base[n]!);
        if (e.tags) o.tags = pick(e.tags, (n) => (Object.hasOwn(snap.tags, n) ? snap.tags[n]! : 0));
        if (e.all_tags) o.all_tags = pick(e.all_tags, (n) => allTags.get(n) ?? 0);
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

  // The group's log is in processing order, which is also time order.
  const events = group.events.map(({ controller, event }) =>
    ({ at: event.at, controller: idOf.get(controller)!, effect: event.effect, event: event.event }));
  return { observations, states: frames, events, ...(recorder && { trace: recorder.finish(s, idOf) }) };
}

const generated = (effect: string): boolean =>
  effect === OWNED_TAGS_EFFECT || effect.startsWith(activationOwnedTagsEffect(''));

const traceState = (gc: GameplayController): TraceState => {
  const { current, base, tags } = controllerState(gc);
  return { current, base, tags };
};

interface Recorded { gc: GameplayController; event: TraceEvent; states: Map<GameplayController, TraceState> }

/**
 * Records a run trace from the group's events as they are processed: every controller's state after
 * each event. The effects generated for owned tags (§9.7) have no event.
 */
function traceRecorder(group: ControllerGroup) {
  const initial = new Map<GameplayController, TraceState>();
  const events: Recorded[] = [];
  const push = (gc: GameplayController, event: TraceEvent) =>
    events.push({ gc, event, states: new Map(group.controllers.map((c) => [c, traceState(c)])) });
  group.observer = {
    created: (gc) => { initial.set(gc, traceState(gc)); },
    effect: (gc, e) => { if (!generated(e.effect)) push(gc, { at: e.at, event: e.event, effect: e.effect }); },
    ability: (gc, e) => push(gc, { at: e.at, event: e.event, ability: e.ability }),
  };
  return {
    events,
    /**
     * Timeline entry `i` directly caused, among the events since `from`: an application, the first
     * event and an execution on application right after it; an activation, every event up to its
     * `activated` or `rejected` (the Commit).
     */
    markTimeline(i: number, from: number, kind: 'effect' | 'ability') {
      const made = events.slice(from);
      if (kind === 'ability') {
        const last = made.findIndex((r) => r.event.ability !== undefined);
        for (const r of made.slice(0, last + 1)) r.event.timeline = i;
        return;
      }
      const [first, second] = made;
      if (!first) return;
      first.event.timeline = i;
      if (first.event.event === 'applied' && second?.event.event === 'executed' && second.gc === first.gc &&
        second.event.effect === first.event.effect && second.event.at === first.event.at) second.event.timeline = i;
    },
    finish(s: CoreScenario, idOf: ReadonlyMap<GameplayController, string>): RunTrace {
      group.observer = undefined;
      const many = group.controllers.length > 1;
      // A controller created after an event has, in that event's states, the state it is created with.
      const statesOf = (m: Map<GameplayController, TraceState>) =>
        Object.fromEntries(group.controllers.map((c) => [idOf.get(c)!, m.get(c) ?? initial.get(c)!]));
      const out = events.map(({ gc, event, states }): TraceEvent => many
        ? { ...event, controller: idOf.get(gc)!, states: statesOf(states) }
        : { ...event, state: states.get(gc)! });
      const only = group.controllers[0]!;
      return many
        ? { scenario: s.id, duration: s.duration, initial_states: statesOf(new Map()), events: out }
        : { scenario: s.id, duration: s.duration, initial: initial.get(only)!, events: out };
    },
  };
}

/**
 * Runs one core scenario and returns one observation per `expect` entry, or UNSUPPORTED. `step` is
 * the host's update step: the clock moves by `advance(step)` between the instants the scenario acts
 * or observes at, and `Infinity` jumps straight from one instant to the next.
 */
export function runCoreScenario(s: CoreScenario, game?: Game, step = Infinity): CoreObservation[] | typeof UNSUPPORTED {
  const play = playCoreScenario(s, { ...(game && { game }), step });
  return play === UNSUPPORTED ? UNSUPPORTED : play.observations;
}
