// Offline duration advancement (§14.5): a saved state moved on by tick time that passed while the
// game was not running, before it is loaded. Plain data in, plain data out: the input is not
// changed, and the elapsed time is the caller's, already in tick-time units.
//
// The advanced document is what a capture would write of a world loaded from the document and run
// for `elapsed` with no call from the host, except that no periodic execution is performed: each
// instance's executions are listed instead. Its structure (records, timers, queues, order, handles,
// grants, memberships) is that of live play; its values (Base Values, ExecutionCount, streams) are
// those of the capture. This runtime's choice (§14.5 "implementations SHOULD document their
// choice"): the functions return the list, and nothing executes it. Likewise the applications an
// expiry in the gap would make (§9.2 `ExpirationEffects`) are listed in `expirations`, not made.
import { errorCode, InvalidSavedStateError } from './errors.ts';
import { gameCurves, type Game } from './game.ts';
import { ControllerGroup, GameplayController, sameInstant } from './gc/controller.ts';
import type { ExecutionCalculation } from './gc/executions.ts';
import type { EffectDefinition } from './gc/effects.ts';
import { checkSnapshot, isWaiting, planRestore, refuse, type ActiveEffectRecord, type GCSnapshot, type RestoreOptions } from './persistence.ts';
import { createWorld } from './world.ts';
import { checkWorldSave, type WorldSave } from './world-save.ts';

/**
 * §14.5 `MissedExecutions`: the executions of one instance that fell in the gap. They are `Count`
 * executions of its schedule (§9.3 rule 1), the first at `FirstAt`, each next one `Period` later.
 */
export interface MissedExecutions {
  /** The GC that holds the instance: the snapshot's `OwnerActorID` (in a world save, the `InstanceId`). */
  Owner: string;
  /** The instance's record as it was in the document before the advance. */
  Record: ActiveEffectRecord;
  /** Tick time after capture of the first listed execution: 0 <= FirstAt <= elapsed. */
  FirstAt: number;
  /** The effect's `Period`. */
  Period: number;
  /** How many executions are listed, at least 1. */
  Count: number;
  /**
   * True: the first listed execution is the execution on application of a record that started in
   * the gap (at its start time), which is not counted in `ExecutionCount` (§14.3.3).
   */
  OnApplication: boolean;
}

/**
 * §14.5 `MissedExpiration`: a record that expired in the gap and whose effect lists
 * `ExpirationEffects` (§9.2). The advance makes none of these applications: it lists them.
 */
export interface MissedExpiration {
  /** The GC that held the instance: the snapshot's `OwnerActorID` (in a world save, the `InstanceId`). */
  Owner: string;
  /** The instance's record as it was in the document before the advance. */
  Record: ActiveEffectRecord;
  /** Tick time after capture of its expiry: 0 < At <= elapsed. */
  At: number;
  /** The names its effect's `ExpirationEffects` lists that the game has, in listed order (a record with none is not listed). */
  Effects: string[];
}

/** Options of an advance. */
export interface AdvanceOptions {
  /**
   * The caller's clock reading for the advanced document, written as its `CaptureTimestamp` (on a
   * world save and on each snapshot). Absent: `CaptureTimestamp` is removed, so the same gap is
   * not counted again from the old reading. An advance by 0 changes nothing, this field included.
   */
  captureTimestamp?: number;
  /**
   * `advanceWorldSave` only: the Execution Calculations the game's effects name (§9.5), as the
   * world the save will be loaded into registers them (`WorldOptions.calculations`). An advance
   * runs none: the executions are listed, and every record's `Stream` stays as saved (§14.5).
   */
  calculations?: Readonly<Record<string, ExecutionCalculation>>;
}

/** Options of `advanceSnapshot`. */
export interface AdvanceSnapshotOptions extends AdvanceOptions {
  /**
   * The options the snapshot will be restored with (`restoreController`). Given, the snapshot is
   * checked exactly as that restore checks it (§14.4.1, but `value-mismatch` and `dependency-cycle`).
   * Absent, it is checked against `gc` with the owner, attribute sets and regions it names itself.
   */
  load?: RestoreOptions;
  /**
   * The game data. Given, a set name the data does not have, and an Attribute listed under a set
   * whose `attribute_set` definition does not have it, are `unknown-reference` (§14.4.1). No check
   * is made against a target: a set the data has and `gc` does not register is no refusal. Absent
   * (and no `load`), the snapshot's set names are not checked against the data.
   */
  game?: Game;
}

/**
 * A snapshot advanced by `advanceSnapshot`: the missed executions, one entry per instance, in the
 * order the instances became active. Performed, they run in ascending time, ties in list order.
 */
export interface AdvancedSnapshot {
  snapshot: GCSnapshot;
  /** §14.5 `MissedEvents.Executions`. */
  missed: MissedExecutions[];
  /** §14.5 `MissedEvents.Expirations`: in the order the expiries were processed; none is applied. */
  expirations: MissedExpiration[];
}

/** A world save advanced by `advanceWorldSave`; one list for the whole save, ordered as `AdvancedSnapshot.missed`. */
export interface AdvancedWorldSave {
  save: WorldSave;
  missed: MissedExecutions[];
  /** As `AdvancedSnapshot.expirations`, one list for the whole save, each entry naming its `Owner`. */
  expirations: MissedExpiration[];
}

/** What the advancement reads of the game: an effect by name, and how many grants its instance makes. */
interface Definitions {
  effect(name: string): EffectDefinition;
  grants(def: EffectDefinition): number;
}

const definitionsOf = (gc: GameplayController): Definitions => ({
  effect: (name) => gc.effectDefinition(name),
  grants: (def) => gc.effectGrants(def).length,
});

/** Throws for an `elapsed` that is not a finite number >= 0 (§14.5: refused), as the persistence API reports a bad argument. */
function checkElapsed(elapsed: unknown, where: string): asserts elapsed is number {
  if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0)
    throw new Error(`${where}: elapsed must be a finite number of tick time >= 0, got ${typeof elapsed === 'number' ? elapsed : JSON.stringify(elapsed) ?? String(elapsed)}`);
}

function checkStamp(options: AdvanceOptions | undefined, where: string): void {
  const t = options?.captureTimestamp;
  if (t !== undefined && !(typeof t === 'number' && Number.isFinite(t))) throw new Error(`${where}: captureTimestamp must be a finite number, got ${String(t)}`);
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** One instance that runs during the gap. */
interface Run {
  snap: GCSnapshot;
  record: ActiveEffectRecord;
  /** The record as it was in the document before the advance. */
  saved: ActiveEffectRecord;
  /** Tick time after capture at which it became the running instance: 0 for one running at capture. */
  start: number;
  /** When it expires; Infinity for an Infinite record. */
  end: number;
  started: boolean;
  ended: boolean;
}

/**
 * §14.5 `AdvanceOfflineTime` on the snapshots of one document, in place (they are copies): a lone
 * snapshot, or every snapshot of a world save (advanced as one document). `base` is the clock the
 * time resolution is taken at (§9.3 rule 7): 0 for a lone snapshot, the save's `Time` for a world.
 * The caller has checked the document and `elapsed > 0`.
 */
function advanceDocument(snaps: readonly GCSnapshot[], elapsed: number, base: number, defs: Definitions, world: boolean): { missed: MissedExecutions[]; expirations: MissedExpiration[] } {
  // Every comparison of two times is one of instants (§9.3 rule 7), at the document's clock.
  const same = (a: number, b: number) => sameInstant(base + a, base + b);
  const atOrBefore = (a: number, b: number) => a <= b || (Number.isFinite(a) && same(a, b));
  const definition = (where: string, r: ActiveEffectRecord): EffectDefinition => {
    try {
      return defs.effect(r.EffectClass);
    } catch (e) {
      if (errorCode(e)) return refuse('content-mismatch', `${where}: effect ${JSON.stringify(r.EffectClass)} can no longer be read: ${(e as Error).message}`, e);
      return refuse('unknown-reference', `${where}: effect ${JSON.stringify(r.EffectClass)}: no such effect`, e);
    }
  };
  // Whether the game has an effect: as `definition` tells them apart, a name `defs.effect` fails for
  // with no error code is one the game does not have; one it cannot read is one it has.
  const has = (name: string): boolean => {
    try {
      defs.effect(name);
      return true;
    } catch (e) {
      return errorCode(e) !== undefined;
    }
  };
  const newRun = (snap: GCSnapshot, record: ActiveEffectRecord, start: number, started: boolean): Run => ({
    snap, record, saved: clone(record), start, started, ended: false,
    end: record.DurationPolicy === 'HasDuration' ? start + record.RemainingDuration! : Infinity,
  });

  // Every instance that runs during the gap, in the order it became active (§14.3.5): by
  // ActivationOrder in a world save, in record order in a lone snapshot.
  const runs: Run[] = snaps.flatMap((s) => s.ActiveEffects.filter((r) => !isWaiting(r)).map((r) => newRun(s, r, 0, false)));
  if (world) runs.sort((a, b) => a.record.ActivationOrder! - b.record.ActivationOrder!);
  let nextOrder = Math.max(-1, ...snaps.flatMap((s) => s.ActiveEffects.map((r) => r.ActivationOrder ?? -Infinity))) + 1;
  // The grant handle sequence of each snapshot (§14.2 `LastGrantHandle`, its default when absent).
  const lastGrant = new Map(snaps.map((s) => [s, s.LastGrantHandle !== undefined ? Number(s.LastGrantHandle)
    : Math.max(0, ...s.ActiveEffects.flatMap((r) => r.GrantHandles ?? []).map(Number), ...s.GrantedAbilities.map((g) => Number(g.Handle)))]));
  // The effect handle sequence of each snapshot (§14.2 `LastEffectHandle`, its default when absent).
  const lastEffect = new Map(snaps.map((s) => [s, s.LastEffectHandle !== undefined ? Number(s.LastEffectHandle)
    : Math.max(0, ...s.ActiveEffects.map((r) => Number(r.Handle)))]));
  const waiting = new Set(snaps.flatMap((s) => s.ActiveEffects.filter(isWaiting)));
  const dropped = new Map<GCSnapshot, Set<string>>();
  let changed = false;
  const expirations: MissedExpiration[] = [];

  // 1. Expiries and starts, in the order of §9.3 rule 4: by time; at one instant, in the order the
  // instances became active. A record that starts follows the one that expired (§9.6), so starts of
  // one instant are in the order their predecessors became active.
  for (;;) {
    const due = runs.filter((x) => !x.ended && atOrBefore(x.end, elapsed));
    if (due.length === 0) break;
    const t = Math.min(...due.map((x) => x.end));
    for (const x of due.filter((d) => same(d.end, t))) {
      x.ended = true;
      changed = true;
      // Dropped with its GrantHandles (§9.8), and from every Regions entry (§17.4 rule 9).
      const set = dropped.get(x.snap) ?? new Set<string>();
      set.add(x.record.Handle);
      dropped.set(x.snap, set);
      // §9.2, §14.5: listed, in expiry order, and not applied.
      const effects = (definition(x.snap.OwnerActorID, x.record).expirationEffects ?? []).filter(has);
      if (effects.length) expirations.push({ Owner: x.snap.OwnerActorID, Record: x.saved, At: x.end, Effects: effects });
      if (!x.record.ExecutionPolicyState) continue;
      // The hand-over (§9.6): the lowest QueueIndex left of its queue starts at x.end.
      let next: ActiveEffectRecord | undefined;
      for (const w of x.snap.ActiveEffects)
        if (waiting.has(w) && w.EffectClass === x.record.EffectClass && (!next || w.ExecutionPolicyState!.QueueIndex < next.ExecutionPolicyState!.QueueIndex)) next = w;
      if (!next) continue;
      waiting.delete(next);
      const y = newRun(x.snap, next, x.end, true);
      // §14.5: an ActivationOrder when the record it follows had one, above the document's as given.
      if (x.record.ActivationOrder !== undefined) next.ActivationOrder = nextOrder++;
      // Its grants are made now (§9.8 rule 7: only the entries the runtime grants), handles above LastGrantHandle.
      const n = defs.grants(definition(`${x.snap.OwnerActorID}`, next));
      if (n > 0) {
        let last = lastGrant.get(x.snap)!;
        next.GrantHandles = Array.from({ length: n }, () => String(++last));
        lastGrant.set(x.snap, last);
      }
      runs.push(y);
    }
  }

  // 2. The executions of the gap, one entry per instance, and the timers of the records that remain.
  const missed: MissedExecutions[] = [];
  for (const x of runs) {
    const stop = x.ended ? x.end : elapsed;
    const state = x.record.PeriodicState;
    if (state) {
      const def = definition(x.snap.OwnerActorID, x.record);
      const P = def.period?.period ?? refuse('content-mismatch', `${x.snap.OwnerActorID}: effect ${JSON.stringify(x.record.EffectClass)} (handle ${x.record.Handle}): the effect has no Period, the save has PeriodicState`);
      // Due times come from the schedule (§9.3 rule 1): the k-th is due at first + (k - 1) P.
      const first = x.start + P - state.PeriodElapsed;
      const dueAt = (k: number) => first + (k - 1) * P;
      // The count from the quotient, then set right by comparing instants (no loop over executions).
      let n = Math.max(0, Math.floor((stop - first) / P) + 1);
      while (atOrBefore(dueAt(n + 1), stop)) n++;
      while (n > 0 && !atOrBefore(dueAt(n), stop)) n--;
      const onApplication = x.started && def.period!.executeOnApplication === true;
      if (onApplication) missed.push({ Owner: x.snap.OwnerActorID, Record: x.saved, FirstAt: x.start, Period: P, Count: n + 1, OnApplication: true });
      else if (n > 0) missed.push({ Owner: x.snap.OwnerActorID, Record: x.saved, FirstAt: Math.min(first, stop), Period: P, Count: n, OnApplication: false });
      if (!x.ended) {
        // 0 <= PeriodElapsed < Period: 0 when an execution was due at `elapsed`.
        const lastDue = n > 0 ? dueAt(n) : first - P;
        state.PeriodElapsed = n > 0 && same(lastDue, elapsed) ? 0 : Math.min(Math.max(0, elapsed - lastDue), P);
        if (state.PeriodElapsed >= P) state.PeriodElapsed = 0;
      }
    }
    if (!x.ended && x.record.DurationPolicy === 'HasDuration') x.record.RemainingDuration = x.end - elapsed;
  }

  // 3. The document: per snapshot, the running records in the order they became active, then the
  // waiting ones by queue, the queues in the order of their running records, QueueIndex from 0.
  for (const s of snaps) {
    const gone = dropped.get(s) ?? new Set<string>();
    const running = runs.filter((x) => x.snap === s && !x.ended).map((x) => x.record);
    const queued = running.flatMap((r) => !r.ExecutionPolicyState ? [] : s.ActiveEffects
      .filter((w) => waiting.has(w) && w.EffectClass === r.EffectClass)
      .sort((a, b) => a.ExecutionPolicyState!.QueueIndex - b.ExecutionPolicyState!.QueueIndex));
    for (const r of running) if (r.ExecutionPolicyState) r.ExecutionPolicyState = { QueueIndex: 0 };
    const count = new Map<string, number>();
    for (const w of queued) {
      const q = (count.get(w.EffectClass) ?? 0) + 1;
      count.set(w.EffectClass, q);
      w.ExecutionPolicyState = { QueueIndex: q };
    }
    s.ActiveEffects = [...running, ...queued];
    for (const m of s.Regions ?? []) m.AppliedEffects = m.AppliedEffects.filter((h) => !gone.has(h));
    // §14.5: both sequences are written, as the snapshot as given has or defaults them (§14.4), the
    // grant one past the handles issued here. An expiry in the gap can drop the record that held the
    // greatest handle, and a default taken from the advanced document would issue it again (§9.9).
    // A value of 0 stays absent.
    const e = lastEffect.get(s)!, g = lastGrant.get(s)!;
    if (e > 0) s.LastEffectHandle = String(e);
    if (g > 0) s.LastGrantHandle = String(g);
  }
  // A CurrentValue copy is a value of the saved state (§14.2). Once a record of the document ended
  // or started, the copies are not values of the advanced state, in any snapshot (a live Source
  // magnitude reads another GC): every copy of the document is removed. SourceLastValues stays.
  if (changed) for (const s of snaps) for (const set of s.AttributeSets) for (const a of set.Attributes) delete a.CurrentValue;
  // In the order the instances became active (the rank of `runs`); expirations in expiry order.
  return { missed, expirations };
}

function stampSnapshot(s: GCSnapshot, options: AdvanceOptions | undefined): void {
  if (options?.captureTimestamp !== undefined) s.CaptureTimestamp = options.captureTimestamp;
  else delete s.CaptureTimestamp;
}

/** The snapshot as the restore will read it, with no copy to compare: only `value-mismatch` and `dependency-cycle` are left out. */
function checkAsLoad(gc: GameplayController, s: GCSnapshot, load: RestoreOptions | undefined, game: Game | undefined): void {
  const plain = clone(s);
  for (const set of plain.AttributeSets) for (const a of set.Attributes) delete a.CurrentValue;
  if (load) { planRestore(gc, plain, load, gc.time); return; }
  if (game) {
    // The sets as the game data defines them: a name the data does not have (§14.4.1).
    const defs = game.byType.attribute_set ?? {};
    for (const set of s.AttributeSets) {
      if (!Object.hasOwn(defs, set.Name)) refuse('unknown-reference', `snapshot: attribute set ${JSON.stringify(set.Name)}: the game data has no such set`);
      const has = ((defs[set.Name]?.Attributes ?? []) as { Name: string }[]).map((a) => a.Name);
      for (const a of set.Attributes) if (!has.includes(a.Name)) refuse('unknown-reference', `snapshot: attribute set ${JSON.stringify(set.Name)} has no attribute ${JSON.stringify(a.Name)} in the game data`);
    }
  }
  // The snapshot's own owner, sets and regions: every attribute the controller registers placed once.
  // An advance has no target: a set or an attribute the controller does not register is no refusal
  // (§14.4.1 `unknown-reference` is a load's), so the check reads the snapshot without them.
  const placed = new Set<string>();
  const known = new Set(gc.attributeNames);
  for (const set of plain.AttributeSets) set.Attributes = set.Attributes.filter((a) => known.has(a.Name));
  const attributeSets = s.AttributeSets.map((set) => ({ name: set.Name, attributes: set.Attributes.map((a) => a.Name).filter((a) => known.has(a) && !placed.has(a) && placed.add(a)) }));
  const rest = gc.attributeNames.filter((a) => !placed.has(a));
  // Which attributes are registered needs a target: one with no Base Value is no refusal here (the
  // load checks it). The check copy holds it at 0; the advanced document is not changed.
  if (rest.length > 0) {
    attributeSets.push({ name: '\u0000unplaced', attributes: rest });
    const missing = rest.filter((a) => !plain.AttributeSets.some((set) => set.Attributes.some((x) => x.Name === a)));
    if (missing.length > 0) plain.AttributeSets.push({ Name: '\u0000unplaced', Attributes: missing.map((a) => ({ Name: a, BaseValue: 0 })) });
  }
  planRestore(gc, plain, {
    ownerActorId: s.OwnerActorID, attributeSets,
    regions: (s.Regions ?? []).map((m) => ({ name: m.Region, tagsEffect: null })),
  }, gc.time);
}

/**
 * §14.5 `AdvanceOfflineTime`: the snapshot as it would be `elapsed` tick time after its capture, and
 * the executions that fell in the gap. `gc` gives the game's definitions, as for `restoreController`
 * (a Period, the grants an effect makes). The snapshot is checked as a load checks it (§14.4.1, all
 * but `value-mismatch` and `dependency-cycle`), also for `elapsed` 0. The input is not changed.
 * `elapsed` 0 returns a copy and no execution. Throws an `Error` for an `elapsed` that is not a
 * finite number >= 0, and an `InvalidSavedStateError` for a snapshot a load would refuse.
 * The missed executions are returned and not executed: see docs/persistence.md.
 */
export function advanceSnapshot(gc: GameplayController, snapshot: unknown, elapsed: number, options?: AdvanceSnapshotOptions): AdvancedSnapshot {
  checkElapsed(elapsed, 'advanceSnapshot');
  checkStamp(options, 'advanceSnapshot');
  checkSnapshot(snapshot);
  checkAsLoad(gc, snapshot, options?.load, options?.game);
  const s = clone(snapshot);
  if (elapsed === 0) return { snapshot: s, missed: [], expirations: [] };
  const { missed, expirations } = advanceDocument([s], elapsed, 0, definitionsOf(gc), false);
  stampSnapshot(s, options);
  return { snapshot: s, missed, expirations };
}

/** The game's definitions, read through a controller that registers nothing. */
function gameDefinitions(game: Game, calculations: AdvanceOptions['calculations']): Definitions {
  const effects = game.byType.gameplay_effect ?? {};
  const abilities = game.byType.gameplay_ability ?? {};
  return definitionsOf(new GameplayController({
    attributes: [],
    resolveEffect: (name: string) => (Object.hasOwn(effects, name) ? effects[name] : undefined),
    resolveAbility: (name: string) => (Object.hasOwn(abilities, name) ? abilities[name] : undefined),
    group: new ControllerGroup({ curves: gameCurves(game), ...(calculations && { calculations }) }),
  }));
}

/** The world save as a load of its scene reads it, in a world made for that and thrown away. */
function checkWorldAsLoad(game: Game, save: WorldSave, calculations: AdvanceOptions['calculations']): void {
  if (!Object.hasOwn(game.byType.scene ?? {}, save.Scene)) refuse('unknown-reference', `the save is of scene ${JSON.stringify(save.Scene)}, which the game does not have`);
  const plain = clone(save);
  for (const i of plain.Instances) for (const set of i.Snapshot.AttributeSets) for (const a of set.Attributes) delete a.CurrentValue;
  try {
    createWorld(game, save.Scene, calculations ? { calculations } : {}).load(plain);
  } catch (e) {
    if (e instanceof InvalidSavedStateError && e.reason === 'dependency-cycle') return;
    throw e;
  }
}

/**
 * §14.5 on a world save (§14.6 rule 4), advanced as one document: every snapshot by the same
 * `elapsed`, `Time` moved by it. Expiries and starts of one instant are in the order the instances
 * became active, across the GCs; a record that starts takes an `ActivationOrder` above every one of
 * the save as given, in start order. The `Extensions` are left as saved. The missed executions of
 * every instance in one list, each naming its `Owner`. The save is checked as a load of its scene
 * checks it (§14.4.1, all but `value-mismatch` and `dependency-cycle`). Throws as `advanceSnapshot`.
 */
export function advanceWorldSave(game: Game, save: unknown, elapsed: number, options?: AdvanceOptions): AdvancedWorldSave {
  checkElapsed(elapsed, 'advanceWorldSave');
  checkStamp(options, 'advanceWorldSave');
  checkWorldSave(save);
  checkWorldAsLoad(game, save, options?.calculations);
  const w = clone(save);
  if (elapsed === 0) return { save: w, missed: [], expirations: [] };
  const { missed, expirations } = advanceDocument(w.Instances.map((i) => i.Snapshot), elapsed, w.Time, gameDefinitions(game, options?.calculations), true);
  w.Time += elapsed;
  if (options?.captureTimestamp !== undefined) w.CaptureTimestamp = options.captureTimestamp;
  else delete w.CaptureTimestamp;
  for (const i of w.Instances) stampSnapshot(i.Snapshot, options);
  return { save: w, missed, expirations };
}
