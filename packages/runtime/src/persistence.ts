// State persistence (§14): a Gameplay Controller's state as a `GCSnapshot` (Base Values, effect
// records, grants, region memberships). Plain JSON data in and out. A load checks the whole
// document before it changes anything, and a refused load leaves the target as it was (§14.4.1).
import { InvalidSavedStateError, UgasError, errorCode, type SaveRefusalReason } from './errors.ts';
import { longEntry, type Game } from './game.ts';
import type { ControllerCheckpoint, EffectInstanceState, ModifierState } from './gc/checkpoint.ts';
import { type ControllerGroup, GameplayController, OWNED_TAGS_EFFECT, sameInstant } from './gc/controller.ts';
import { evaluateAttributeBased, type EffectDefinition, type EffectModifier } from './gc/effects.ts';
import { RNG_PROFILE, type RngState } from './gc/rng.ts';
import { dropRequest } from './gc/abilities.ts';
import { snapshotSchemaErrors } from './save-schemas.ts';

/** The `Version` this runtime writes and reads (§14.2). */
export const SAVE_VERSION = 1;

// ------------------------------------------------------------------ the §14 format

/**
 * §14.2 `GCSnapshot`, the form of `schemas/gc_snapshot.json`. Maps are JSON objects.
 */
export interface GCSnapshot {
  /** The schema URL the document declares; written by no capture, ignored by a load. */
  $schema?: string;
  Version: number;
  OwnerActorID: string;
  /** Title-defined clock reading at capture; written only when the host gives one. */
  CaptureTimestamp?: number;
  AttributeSets: SerializedAttributeSet[];
  ActiveEffects: ActiveEffectRecord[];
  /** The greatest effect handle the controller has issued (§14.4 step 2). */
  LastEffectHandle?: string;
  GrantedAbilities: SerializedAbilityGrant[];
  /** The greatest grant handle the controller has issued: a grant handle is never issued again after a load. */
  LastGrantHandle?: string;
  /** The regions the controller is a member of, in declaration order. */
  Regions?: RegionMembership[];
  /** The controller stream (§14.3.6), always written. Absent on a load: the controller stream stays as it is. */
  Stream?: StreamState;
}
/** §14.3.6 `StreamState`: one random stream, saved with its holder. 64-bit values are decimal strings. */
export interface StreamState { Profile: string; State: string; Increment: string; Draws: number }
export interface SerializedAttributeSet { Name: string; Attributes: SerializedAttribute[] }
export interface SerializedAttribute { Name: string; BaseValue: number; CurrentValue?: number }
export interface SerializedAbilityGrant { AbilityClass: string; Level: number; InputID?: string; Handle: string }
/** §14.2 `RegionMembership`: a region and the handles of the instances it applied that still run or wait. */
export interface RegionMembership { Region: string; AppliedEffects: string[] }
/** §14.3 `ActiveEffectRecord`. */
export interface ActiveEffectRecord {
  Handle: string;
  EffectClass: string;
  DurationPolicy: 'HasDuration' | 'Infinite';
  Level: number;
  InstigatorGC?: string;
  SourceAbility?: string;
  RemainingDuration?: number;
  PeriodicState?: { PeriodElapsed: number; ExecutionCount: number };
  ExecutionPolicyState?: { QueueIndex: number };
  ActivationOrder?: number;
  CapturedAttributes?: { Source?: Record<string, number>; Target?: Record<string, number> };
  SourceLastValues?: Record<string, number>;
  SetByCallerMagnitudes?: Record<string, number>;
  /** The instance's effect stream (§14.3.6), when it holds one; a waiting record's has Draws 0. */
  Stream?: StreamState;
  /**
   * The handles of the grants the instance holds (§9.8), in declaration order, skipping the entries
   * whose ability the runtime refuses; present exactly when a running instance holds at least one.
   */
  GrantHandles?: string[];
}

/** One attribute set a controller registers, with its attributes in declaration order (§6). */
export interface AttributeSetLayout { name: string; attributes: readonly string[] }

/** The attribute sets a `gameplay_controller` configuration registers (§4.3), as `controllerFromConfig` reads them. */
export function attributeSetsOf(game: Game, controller: string): AttributeSetLayout[] {
  const config = game.byType.gameplay_controller?.[controller];
  const sets = game.byType.attribute_set ?? {};
  return ((config?.AttributeSets ?? []) as unknown[]).map((x) => longEntry(x, 'Name') as { Name: string }).map((r) => ({
    name: r.Name, attributes: ((sets[r.Name]?.Attributes ?? []) as { Name: string }[]).map((a) => a.Name),
  }));
}

// ------------------------------------------------------------------ capture

export interface CaptureOptions {
  /** The `OwnerActorID`: the controller's stable identity (a world uses the instance id). */
  ownerActorId: string;
  /** How the controller's attributes group into sets; every registered attribute in exactly one. */
  attributeSets: readonly AttributeSetLayout[];
  /** `CaptureTimestamp`, the host's clock reading. Absent: not written. */
  captureTimestamp?: number;
  /** The stable identity of another controller of the group, for `InstigatorGC`. */
  actorId?: (gc: GameplayController) => string | undefined;
  /** The regions the controller is a member of, in declaration order, with the handles each applied. */
  regions?: readonly { region: string; applied: readonly number[] }[];
}

const GENERATED = (name: string) => name.startsWith('<');

const toStreamState = (r: RngState): StreamState => ({ Profile: r.profile, State: r.state, Increment: r.increment, Draws: r.draws });

/** @internal Installs the controller stream a load gives `gc` (§14.3.6); undefined leaves it as it is. Checked by `planRestore`. */
export function keepControllerStream(gc: GameplayController, stream: StreamState | undefined): void {
  if (stream) gc.setControllerStream(streamOf(stream, 'snapshot.Stream'));
}

/** The calculations an effect names (§9.5), registered on the controller's group (the definition was read, so each is). */
function calculationsOf(gc: GameplayController, def: EffectDefinition) {
  return (def.executions ?? []).map((n) => gc.group.calculation(n)!);
}
const unsupported = (why: string): never => { throw new UgasError('capture-unsupported', `capture: ${why}`); };

/** Refuses a capture while an operation is open (§14.2). */
export function checkCaptureAllowed(group: ControllerGroup): void {
  if (group.operationOpen)
    throw new UgasError('capture-refused', 'capture: an operation is open (an application, execution, removal or expiry, a wait\'s continuation, or a callback inside one); capture between calls (§14.2)');
}

/**
 * A restore and a world load are made between operations (§14.4): requested while one is open,
 * the call is refused (`load-too-early`, no reason of §14.4.1) and changes nothing.
 */
export function checkLoadAllowed(group: ControllerGroup): void {
  if (group.operationOpen)
    throw new UgasError('load-too-early', 'load: an operation is open (an application, execution, removal or expiry, a wait\'s continuation, or a callback inside one); load between calls (§14.4)');
}

/** @internal A capture with the ordering keys of its running records, for a world save. */
export interface Capture {
  snapshot: GCSnapshot;
  /** The group ordering key of each running record, in record order. */
  keys: number[];
  /** True when the as-if-cancelled state left out an instance with modifiers: the Current Value copies would not be those of the saved state. */
  leftOut: boolean;
}

/**
 * @internal Captures one controller; the instant must already be closed and no operation open.
 * Reads only: the live controller is not changed and nothing is emitted.
 */
export function captureOne(gc: GameplayController, options: CaptureOptions): Capture {
  const cp = gc.captureState();
  const T = cp.time;
  const layout = checkLayout(gc, options.attributeSets, unsupported);

  // §14.2 "In-progress ability activations": the state as if every active attempt were cancelled
  // now, computed on the checkpoint copy. Each attempt leaves out its ActivationOwnedTags effect and
  // every instance of an effect a RemoveEffectFromOwner task after its waiting task names.
  const dropped = new Set<string>();
  for (const a of cp.abilities.active) {
    const grant = cp.abilities.grants.find((g) => g.handle === a.grant)!;
    const def = typeof grant.ability === 'string' ? gc.abilityDefinitionOf(grant.ability) : grant.ability;
    for (const t of def.tasks.slice(a.cursor + 1)) if (t.type === 'RemoveEffectFromOwner') dropped.add(t.effect);
  }
  const ownedTagsOf = new Set(cp.abilities.active.map((a) => a.ownedTags).filter((h): h is number => h !== null));
  let leftOut = false;
  const kept = cp.effects.filter((e) => {
    const name = typeof e.effect === 'string' ? e.effect : e.effect.name;
    if (ownedTagsOf.has(e.handle) || GENERATED(name)) return false;
    if (dropped.has(name)) { if (e.modifiers.length) leftOut = true; return false; }
    if (typeof e.effect !== 'string') unsupported(`effect ${JSON.stringify(name)} was applied as an inline definition, which a save cannot name`);
    return true;
  });

  // §14.3: running records in activation order, then the waiting ones, grouped by queue in the
  // order of their running instances, each queue in order (the checkpoint keeps queue order).
  const running = kept.filter((e) => e.state === 'active').sort((a, b) => a.order - b.order);
  const waiting = running.flatMap((r) => kept.filter((e) => e.state === 'queued' && e.effect === r.effect));
  const queueIndex = new Map<number, number>();
  for (const r of running) {
    if (gc.effectDefinition(r.effect as string).executionPolicy !== 'RunInSequence') continue;
    queueIndex.set(r.handle, 0);
    waiting.filter((w) => w.effect === r.effect).forEach((w, i) => queueIndex.set(w.handle, i + 1));
  }

  const identity = (by: GameplayController): string => {
    if (by === gc) return options.ownerActorId;
    return options.actorId?.(by) ?? (() => { throw new UgasError('instigator-without-identity', 'capture: a record\'s instigator exists and has no identity (§14.3.2): give actorId'); })();
  };
  const records = [...running, ...waiting].map((e): ActiveEffectRecord => {
    const name = e.effect as string;
    const def = gc.effectDefinition(name);
    const active = e.state === 'active';
    const record: ActiveEffectRecord = { Handle: String(e.handle), EffectClass: name, DurationPolicy: def.durationPolicy as 'HasDuration' | 'Infinite', Level: e.level };
    // §14.3.2: an instigator that exists now is named; none, or one gone, writes nothing.
    const named = typeof e.source === 'number' ? gc.group.memberNumbered(e.source) : undefined;
    const by = named && named !== 'gone' ? named : undefined;
    if (by) record.InstigatorGC = identity(by);
    if (e.ability !== undefined) record.SourceAbility = e.ability;
    let remaining = def.durationPolicy === 'HasDuration' ? (active ? e.expireAt! - T : e.duration!) : undefined;
    if (def.period) {
      const P = def.period.period;
      if (active) {
        const next = e.start + (e.ticks + 1) * P;
        const elapsed = Math.min(Math.max(P - (next - T), 0), P);
        // §14.3.3: an expiry that is the same instant as one of its own executions agrees with it
        // exactly; RemainingDuration moves, PeriodElapsed never does.
        if (remaining !== undefined) {
          const n = Math.round((remaining - (P - elapsed)) / P);
          if (n >= 0 && sameInstant(e.start + (e.ticks + 1 + n) * P, e.expireAt!)) remaining = (P - elapsed) + n * P;
        }
        record.PeriodicState = { PeriodElapsed: elapsed === P ? 0 : elapsed, ExecutionCount: e.ticks };
      } else record.PeriodicState = { PeriodElapsed: 0, ExecutionCount: 0 };
    }
    if (remaining !== undefined) record.RemainingDuration = remaining;
    if (queueIndex.has(e.handle)) record.ExecutionPolicyState = { QueueIndex: queueIndex.get(e.handle)! };
    // §14.3 CapturedAttributes by side; §14.3.2 SourceLastValues for every Attribute a late Source
    // read (live, or evaluated at a periodic execution) reads on another controller.
    const captured: { Source?: Record<string, number>; Target?: Record<string, number> } = {};
    const last: Record<string, number> = {};
    applicableModifiers(gc, def).forEach((d, i) => {
      const m = e.modifiers[i]!;
      if (typeof d.magnitude !== 'object' || d.magnitude.type !== 'AttributeBased') return;
      const mag = d.magnitude;
      if (m.captured !== undefined) (captured[mag.source] ??= {})[mag.backingAttribute] = m.captured;
      else if (m.last !== undefined) last[mag.backingAttribute] = m.last;
      else if (mag.source === 'Source' && m.from !== undefined && m.read !== undefined)
        last[mag.backingAttribute] = m.read;
    });
    // The OnApplication captures of its calculations, and the late Source reads of their OnExecution ones (§9.5).
    for (const side of ['Source', 'Target'] as const)
      for (const [k, v] of Object.entries(e.captures?.[side] ?? {})) (captured[side] ??= {})[k] = v;
    Object.assign(last, e.sourceLast ?? {});
    if (captured.Source || captured.Target) record.CapturedAttributes = captured;
    if (Object.keys(last).length) record.SourceLastValues = last;
    if (e.stream) record.Stream = toStreamState(e.stream);
    if (active && e.grants?.length) record.GrantHandles = e.grants.map(String);
    return record;
  });

  const handles = new Set(records.map((r) => r.Handle));
  const held = new Set(cp.effects.flatMap((e) => e.grants ?? []));
  const regions = (options.regions ?? []).map((r) => ({ Region: r.region, AppliedEffects: r.applied.map(String).filter((h) => handles.has(h)) }));
  const snapshot: GCSnapshot = {
    Version: SAVE_VERSION,
    OwnerActorID: options.ownerActorId,
    ...(options.captureTimestamp !== undefined && { CaptureTimestamp: options.captureTimestamp }),
    AttributeSets: layout.map((s) => ({
      Name: s.name,
      Attributes: s.attributes.map((a) => ({ Name: a, BaseValue: cp.attributes[a]!, ...(!leftOut && { CurrentValue: gc.currentValue(a) }) })),
    })),
    ActiveEffects: records,
    LastEffectHandle: String(cp.nextEffectHandle - 1),
    // The grants no instance holds (§14.2). An instance the as-if-cancelled state leaves out is left
    // out with its grants: they are in no record and not here.
    GrantedAbilities: cp.abilities.grants.filter((g) => !held.has(g.handle)).map((g): SerializedAbilityGrant => {
      if (typeof g.ability !== 'string') return unsupported(`ability ${JSON.stringify(g.ability.name)} was granted as an inline definition`);
      return { AbilityClass: g.ability, Level: g.level, ...(g.inputId !== undefined && { InputID: g.inputId }), Handle: String(g.handle) };
    }),
    ...(regions.length > 0 && { Regions: regions }),
  };
  if (snapshot.LastEffectHandle === '0') delete snapshot.LastEffectHandle;
  if (cp.abilities.nextHandle > 1) snapshot.LastGrantHandle = String(cp.abilities.nextHandle - 1);
  // §14.3.6: the controller stream is written whether or not anything drew from it.
  if (cp.stream) snapshot.Stream = toStreamState(cp.stream);
  return { snapshot, keys: running.map((e) => e.order), leftOut };
}

/**
 * @internal The controller's state as if every active attempt were cancelled now (§14.2), for the
 * values a world save derives: without each attempt's ActivationOwnedTags effect and the instances
 * its cleanup would remove. Undefined when no attempt is active.
 */
export function asIfCancelled(gc: GameplayController, cp: ControllerCheckpoint): ControllerCheckpoint | undefined {
  if (!cp.abilities.active.length) return undefined;
  const dropped = new Set<string>();
  for (const a of cp.abilities.active) {
    const grant = cp.abilities.grants.find((g) => g.handle === a.grant)!;
    const def = typeof grant.ability === 'string' ? gc.abilityDefinitionOf(grant.ability) : grant.ability;
    for (const t of def.tasks.slice(a.cursor + 1)) if (t.type === 'RemoveEffectFromOwner') dropped.add(t.effect);
  }
  const owned = new Set(cp.abilities.active.map((a) => a.ownedTags));
  const effects = cp.effects.filter((e) => !owned.has(e.handle) && !(typeof e.effect === 'string' && dropped.has(e.effect)));
  // An instance left out is left out with the grants it holds (§14.2, §9.8), and with their attempts.
  const kept = new Set(effects.flatMap((e) => e.grants ?? []));
  const gone = new Set(cp.effects.flatMap((e) => e.grants ?? []).filter((h) => !kept.has(h)));
  if (!gone.size) return { ...cp, effects };
  return {
    ...cp, effects,
    abilities: {
      ...cp.abilities,
      grants: cp.abilities.grants.filter((g) => !gone.has(g.handle)),
      active: cp.abilities.active.filter((a) => !gone.has(a.grant)),
      requests: cp.abilities.requests.map((r) => {
        if (r.grant === undefined || !gone.has(r.grant)) return r;
        const { grant: _grant, ...rest } = r;
        return rest;
      }),
    },
  };
}

/** The definition's modifiers on attributes the controller registers, in order: one per bound modifier of an instance (§9.1). */
function applicableModifiers(gc: GameplayController, def: EffectDefinition): EffectModifier[] {
  return def.modifiers.filter((m) => gc.attributeNames.includes(m.attribute));
}

/**
 * Captures one controller as a §14 `GCSnapshot`. The instant is closed first: events due at the
 * current time are processed (§14.2). Refused (`capture-refused`) while an operation is open.
 * An active ability is saved as if cancelled now; the live controller goes on unchanged. Throws
 * `capture-unsupported` for state the format cannot name (an effect or ability given as an inline
 * definition), and `instigator-without-identity` for a record whose instigator exists and has no
 * identity (§14.2, §14.3.2).
 */
export function captureController(gc: GameplayController, options: CaptureOptions): GCSnapshot {
  checkCaptureAllowed(gc.group);
  gc.group.flush();
  return captureOne(gc, options).snapshot;
}

function checkLayout(gc: GameplayController, sets: readonly AttributeSetLayout[], fail: (why: string) => never): AttributeSetLayout[] {
  const registered = new Set(gc.attributeNames);
  const placed = new Set<string>();
  const out = sets.map((s) => ({ name: s.name, attributes: s.attributes.filter((a) => registered.has(a)) }));
  for (const s of out) for (const a of s.attributes) {
    if (placed.has(a)) fail(`attribute ${JSON.stringify(a)} is in two attribute sets`);
    placed.add(a);
  }
  for (const a of registered) if (!placed.has(a)) fail(`attribute ${JSON.stringify(a)} is in no attribute set`);
  return out;
}

// ------------------------------------------------------------------ load

export interface RestoreOptions {
  /** The identity of the controller restored into: the snapshot's `OwnerActorID` must be it. */
  ownerActorId: string;
  attributeSets: readonly AttributeSetLayout[];
  /** Resolves an `InstigatorGC` to a controller of the target's group. */
  actor?: (id: string) => GameplayController | undefined;
  /** The regions a `Regions` entry may name, with the GrantedTags effect each generates (§14.4 step 4). */
  regions?: readonly { name: string; tagsEffect: EffectDefinition | null }[];
}

/** @internal `RestoreOptions` with the target's state taken earlier (a world load takes it before it rearranges the group). */
interface PlanOptions extends RestoreOptions {
  pre?: ControllerCheckpoint;
}

/** @internal A load checked and turned into a checkpoint, not installed yet. */
export interface RestorePlan {
  gc: GameplayController;
  checkpoint: ControllerCheckpoint;
  /** Each `Regions` entry: the region, the handles it applied, then the handle of its regenerated GrantedTags effect (if any). */
  regions: { region: string; handles: number[] }[];
  /** The running checkpoint entries with their `ActivationOrder`, in record order. */
  ranked: { entry: EffectInstanceState; order: number | undefined }[];
  expected: Map<string, number>;
  /** The controllers other than the target that an `InstigatorGC` resolved to and that a record reads late, after application, as its Source (§14.3.2, §14.4 step 6). */
  lateSources: Set<GameplayController>;
}

/** Throws the §14.4.1 refusal. */
export const refuse = (reason: SaveRefusalReason, why: string, cause?: unknown): never => {
  throw new InvalidSavedStateError(reason, `load: ${why}`, cause === undefined ? undefined : { cause });
};
const malformed = (where: string, why: string): never => refuse('malformed', `${where}: ${why}`);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNumMap = (v: unknown) => isObj(v) && Object.values(v).every(isNum);
/** §14.3: a handle is the decimal digits of a positive integer. */
export const HANDLE = /^[1-9][0-9]*$/;

/** The records that wait in a RunInSequence queue (§14.3.4). */
export const isWaiting = (r: ActiveEffectRecord) => (r.ExecutionPolicyState?.QueueIndex ?? 0) > 0;

/**
 * Checks the version, then the form of a `GCSnapshot` (§14.4.1 `unsupported-version`, `malformed`):
 * the rules that need no game data.
 */
export function checkSnapshot(data: unknown, where = 'snapshot'): asserts data is GCSnapshot {
  if (!isObj(data)) return malformed(where, 'not an object');
  if (!isInt(data.Version, 0)) malformed(where, 'Version must be an integer');
  if (data.Version !== SAVE_VERSION) refuse('unsupported-version', `${where}: Version ${data.Version as number} is not ${SAVE_VERSION}, the only one this runtime reads`);
  // The package's `gc_snapshot.json` first; the checks below also hold the rules it cannot say
  // (§14.4.1): unique handles, queue positions, record order, handle bounds, stream bounds.
  const schemaErrors = snapshotSchemaErrors(data);
  if (schemaErrors !== undefined) malformed(where, `does not validate against gc_snapshot.json: ${schemaErrors}`);
  const s = data;
  only(s, where, SNAPSHOT_KEYS);
  if (s.$schema !== undefined && typeof s.$schema !== 'string') malformed(where, '$schema must be a string');
  if (typeof s.OwnerActorID !== 'string') malformed(where, 'OwnerActorID must be a string');
  if (s.CaptureTimestamp !== undefined && !isNum(s.CaptureTimestamp)) malformed(where, 'CaptureTimestamp must be a number');
  if (!Array.isArray(s.AttributeSets)) malformed(where, 'AttributeSets must be a list');
  (s.AttributeSets as unknown[]).forEach((set, i) => {
    const at = `${where}.AttributeSets[${i}]`;
    if (!isObj(set) || typeof set.Name !== 'string' || !Array.isArray(set.Attributes)) malformed(at, 'needs a Name and an Attributes list');
    only(set as Record<string, unknown>, at, ['Name', 'Attributes']);
    ((set as { Attributes: unknown[] }).Attributes).forEach((a, j) => {
      if (isObj(a)) only(a, `${at}.Attributes[${j}]`, ['Name', 'BaseValue', 'CurrentValue']);
      if (!isObj(a) || typeof a.Name !== 'string' || !isNum(a.BaseValue) || (a.CurrentValue !== undefined && !isNum(a.CurrentValue)))
        malformed(`${at}.Attributes[${j}]`, 'needs a Name and a finite BaseValue (and CurrentValue, when present)');
    });
  });
  if (!Array.isArray(s.ActiveEffects)) malformed(where, 'ActiveEffects must be a list');
  const handles = new Set<string>();
  const queues = new Map<string, number[]>();
  let lastOrder = -Infinity;
  let sawWaiting = false;
  let running = 0;
  let ranked = 0;
  (s.ActiveEffects as unknown[]).forEach((r, i) => {
    const at = `${where}.ActiveEffects[${i}]`;
    if (!isObj(r)) return malformed(at, 'not an object');
    only(r, at, RECORD_KEYS);
    if (typeof r.Handle !== 'string' || !HANDLE.test(r.Handle)) malformed(at, 'Handle must be the decimal digits of a positive integer');
    if (handles.has(r.Handle as string)) malformed(at, `Handle ${r.Handle as string} is used twice`);
    handles.add(r.Handle as string);
    if (typeof r.EffectClass !== 'string') malformed(at, 'EffectClass must be a string');
    if (r.DurationPolicy !== 'HasDuration' && r.DurationPolicy !== 'Infinite') malformed(at, 'DurationPolicy must be HasDuration or Infinite');
    if (!isInt(r.Level, 1)) malformed(at, 'Level must be an integer >= 1');
    for (const k of ['InstigatorGC', 'SourceAbility'] as const) if (r[k] !== undefined && typeof r[k] !== 'string') malformed(at, `${k} must be a string`);
    if ((r.RemainingDuration !== undefined) !== (r.DurationPolicy === 'HasDuration')) malformed(at, 'RemainingDuration is present if and only if DurationPolicy is HasDuration');
    if (r.RemainingDuration !== undefined && !(isNum(r.RemainingDuration) && r.RemainingDuration > 0)) malformed(at, 'RemainingDuration must be above zero');
    if (r.PeriodicState !== undefined) {
      const p = r.PeriodicState;
      if (!isObj(p) || !isNum(p.PeriodElapsed) || p.PeriodElapsed < 0 || !isInt(p.ExecutionCount, 0)) malformed(at, 'PeriodicState needs PeriodElapsed >= 0 and an integer ExecutionCount >= 0');
      only(p as Record<string, unknown>, `${at}.PeriodicState`, ['PeriodElapsed', 'ExecutionCount']);
    }
    if (r.ExecutionPolicyState !== undefined) {
      if (!isObj(r.ExecutionPolicyState) || !isInt(r.ExecutionPolicyState.QueueIndex, 0)) malformed(at, 'ExecutionPolicyState.QueueIndex must be an integer >= 0');
      only(r.ExecutionPolicyState as Record<string, unknown>, `${at}.ExecutionPolicyState`, ['QueueIndex']);
    }
    // Only comparisons matter (§14.3.5): any integer.
    if (r.ActivationOrder !== undefined && !(typeof r.ActivationOrder === 'number' && Number.isInteger(r.ActivationOrder))) malformed(at, 'ActivationOrder must be an integer');
    if (r.Stream !== undefined) checkStream(r.Stream, `${at}.Stream`);
    if (r.CapturedAttributes !== undefined) {
      const c = r.CapturedAttributes;
      if (!isObj(c) || Object.keys(c).some((k) => k !== 'Source' && k !== 'Target') || !Object.values(c).every(isNumMap))
        malformed(at, 'CapturedAttributes must be { Source?, Target? }, each mapping names to numbers');
    }
    for (const k of ['SourceLastValues', 'SetByCallerMagnitudes'] as const)
      if (r[k] !== undefined && !isNumMap(r[k])) malformed(at, `${k} must map names to numbers`);
    if (r.GrantHandles !== undefined && !(Array.isArray(r.GrantHandles) && r.GrantHandles.length > 0 && r.GrantHandles.every((h) => typeof h === 'string' && HANDLE.test(h))))
      malformed(at, 'GrantHandles must be a non-empty list of positive integer handles');
    const rec = r as unknown as ActiveEffectRecord;
    if (rec.ExecutionPolicyState) {
      const q = queues.get(rec.EffectClass) ?? [];
      q.push(rec.ExecutionPolicyState.QueueIndex);
      queues.set(rec.EffectClass, q);
    }
    if (isWaiting(rec)) {
      sawWaiting = true;
      if (rec.PeriodicState && (rec.PeriodicState.PeriodElapsed !== 0 || rec.PeriodicState.ExecutionCount !== 0)) malformed(at, 'a waiting record has PeriodElapsed 0 and ExecutionCount 0');
      if (rec.ActivationOrder !== undefined) malformed(at, 'a waiting record carries no ActivationOrder');
      // §9.8: a waiting instance holds no grant.
      if (rec.GrantHandles !== undefined) malformed(at, 'a waiting record carries no GrantHandles');
      // §14.3.6: a waiting record took its seed at application and has executed nothing.
      if (rec.Stream && rec.Stream.Draws !== 0) malformed(at, 'a waiting record\'s Stream has Draws 0');
    } else {
      // §14.3: the running records come first, then the waiting ones; a load does not reorder them.
      if (sawWaiting) malformed(at, 'a running record is listed after a waiting one');
      ranked += rec.ActivationOrder !== undefined ? 1 : 0;
      running++;
    }
    if (!isWaiting(rec) && rec.ActivationOrder !== undefined) {
      // §14.3.5: record order and ActivationOrder are one order.
      if (rec.ActivationOrder <= lastOrder) malformed(at, 'the ActivationOrder values of the running records repeat or do not ascend');
      lastOrder = rec.ActivationOrder;
    }
  });
  if (ranked > 0 && ranked < running) malformed(where, 'ActivationOrder is on some running records but not all (all or none)');
  for (const [name, q] of queues)
    if ([...q].sort((a, b) => a - b).some((v, i) => v !== i)) malformed(where, `the QueueIndex values of ${JSON.stringify(name)} are not 0 .. ${q.length - 1}`);
  if (s.LastEffectHandle !== undefined) {
    if (typeof s.LastEffectHandle !== 'string' || !HANDLE.test(s.LastEffectHandle)) malformed(where, 'LastEffectHandle must be the decimal digits of a positive integer');
    for (const h of handles) if (Number(h) > Number(s.LastEffectHandle)) malformed(where, `LastEffectHandle ${s.LastEffectHandle as string} is below Handle ${h}`);
  }
  if (!Array.isArray(s.GrantedAbilities)) malformed(where, 'GrantedAbilities must be a list');
  const grants = new Set<string>();
  for (const r of s.ActiveEffects as ActiveEffectRecord[]) for (const h of r.GrantHandles ?? []) {
    if (grants.has(h)) malformed(where, `grant handle ${h} is used twice`);
    grants.add(h);
  }
  (s.GrantedAbilities as unknown[]).forEach((g, i) => {
    if (isObj(g)) only(g, `${where}.GrantedAbilities[${i}]`, ['AbilityClass', 'Level', 'InputID', 'Handle']);
    if (!isObj(g) || typeof g.AbilityClass !== 'string' || !isInt(g.Level, 1) || (g.InputID !== undefined && typeof g.InputID !== 'string')
      || typeof g.Handle !== 'string' || !HANDLE.test(g.Handle))
      malformed(`${where}.GrantedAbilities[${i}]`, 'needs an AbilityClass, an integer Level >= 1, a positive integer Handle, and a string InputID when present');
    const h = (g as { Handle: string }).Handle;
    if (grants.has(h)) malformed(`${where}.GrantedAbilities[${i}]`, `Handle ${h} is used twice`);
    grants.add(h);
  });
  if (s.LastGrantHandle !== undefined) {
    if (typeof s.LastGrantHandle !== 'string' || !HANDLE.test(s.LastGrantHandle)) malformed(where, 'LastGrantHandle must be the decimal digits of a positive integer');
    for (const h of grants) if (Number(h) > Number(s.LastGrantHandle)) malformed(where, `LastGrantHandle ${s.LastGrantHandle as string} is below grant handle ${h}`);
  }
  if (s.Regions !== undefined) {
    if (!Array.isArray(s.Regions)) malformed(where, 'Regions must be a list');
    const seen = new Set<string>();
    (s.Regions as unknown[]).forEach((m, i) => {
      const at = `${where}.Regions[${i}]`;
      if (!isObj(m) || typeof m.Region !== 'string' || !Array.isArray(m.AppliedEffects) || !m.AppliedEffects.every((h) => typeof h === 'string'))
        malformed(at, 'needs a Region and an AppliedEffects list of handles');
      only(m as Record<string, unknown>, at, ['Region', 'AppliedEffects']);
      const entry = m as unknown as RegionMembership;
      if (seen.has(entry.Region)) malformed(at, `region ${JSON.stringify(entry.Region)} is listed twice`);
      seen.add(entry.Region);
      for (const h of entry.AppliedEffects) if (!handles.has(h)) malformed(at, `AppliedEffects names handle ${h}, which no record has`);
    });
  }
  if (s.Stream !== undefined) checkStream(s.Stream, `${where}.Stream`);
}

/** The fields of a GCSnapshot; another is `malformed` (the schema's `additionalProperties: false`). */
const SNAPSHOT_KEYS = ['$schema', 'Version', 'OwnerActorID', 'CaptureTimestamp', 'AttributeSets', 'ActiveEffects', 'LastEffectHandle', 'GrantedAbilities', 'LastGrantHandle', 'Regions', 'Stream'];
/** The fields of an ActiveEffectRecord. */
const RECORD_KEYS = ['Handle', 'EffectClass', 'DurationPolicy', 'Level', 'InstigatorGC', 'SourceAbility', 'RemainingDuration', 'PeriodicState', 'ExecutionPolicyState',
  'ActivationOrder', 'CapturedAttributes', 'SourceLastValues', 'SetByCallerMagnitudes', 'Stream', 'GrantHandles'];

/** @internal Refuses (`malformed`) a field `o` should not have. */
export function only(o: Record<string, unknown>, where: string, keys: readonly string[]): void {
  for (const k of Object.keys(o)) if (!keys.includes(k)) malformed(where, `unknown field ${JSON.stringify(k)}`);
}

const U64 = /^(0|[1-9][0-9]*)$/;
const MAX_U64 = (1n << 64n) - 1n;

/** §14.3.6 `StreamState`, its form only (§14.4.1 `malformed`); the profile is checked against the runtime at the restore. */
function checkStream(v: unknown, where: string): void {
  if (!isObj(v)) return malformed(where, 'must be { Profile, State, Increment, Draws }');
  only(v, where, ['Profile', 'State', 'Increment', 'Draws']);
  if (typeof v.Profile !== 'string') malformed(where, 'Profile must be a string');
  for (const k of ['State', 'Increment'] as const) {
    const x = v[k];
    if (typeof x !== 'string' || !U64.test(x)) malformed(where, `${k} must be an unsigned decimal string`);
    if (BigInt(x as string) > MAX_U64) malformed(where, `${k} is above 2^64-1`);
  }
  if ((BigInt(v.Increment as string) & 1n) !== 1n) malformed(where, 'Increment must be odd');
  if (!isInt(v.Draws, 0)) malformed(where, 'Draws must be an integer >= 0');
}

/** The runtime's form of a saved stream; a profile it does not implement is `unknown-reference` (§14.4.1). */
function streamOf(v: StreamState, where: string): RngState {
  if (v.Profile !== RNG_PROFILE) refuse('unknown-reference', `${where}: Stream profile ${JSON.stringify(v.Profile)} is not implemented (this runtime has ${RNG_PROFILE})`);
  return { profile: RNG_PROFILE, state: v.State, increment: v.Increment, draws: v.Draws };
}

/** §14.4 `InQueueOrder`: the running records in snapshot order, then each queue's waiting records in ascending QueueIndex. */
export function inQueueOrder(records: readonly ActiveEffectRecord[]): ActiveEffectRecord[] {
  const running = records.filter((r) => !isWaiting(r));
  const waiting: ActiveEffectRecord[] = [];
  for (const r of running) if (r.ExecutionPolicyState)
    waiting.push(...records.filter((w) => isWaiting(w) && w.EffectClass === r.EffectClass).sort((a, b) => a.ExecutionPolicyState!.QueueIndex - b.ExecutionPolicyState!.QueueIndex));
  return [...running, ...waiting];
}

/**
 * @internal Checks a snapshot against the target and builds the checkpoint to install at time `T`
 * (§14.4.1 `unsupported-version` to `content-mismatch`); changes nothing.
 */
export function planRestore(gc: GameplayController, data: unknown, options: PlanOptions, T: number, where = 'snapshot'): RestorePlan {
  checkSnapshot(data, where);
  const s = data;
  if (s.Stream) streamOf(s.Stream, where);
  if (s.OwnerActorID !== options.ownerActorId) refuse('unknown-reference', `${where}: OwnerActorID ${JSON.stringify(s.OwnerActorID)} is not ${JSON.stringify(options.ownerActorId)}`);
  const unknown = (why: string, cause?: unknown): never => refuse('unknown-reference', `${where}: ${why}`, cause);
  const mismatch = (why: string, cause?: unknown): never => refuse('content-mismatch', `${where}: ${why}`, cause);
  const pre = options.pre ?? gc.captureState();

  // The names first (unknown-reference), then the agreement with the data (content-mismatch).
  const layout = checkLayout(gc, options.attributeSets, (why) => { throw new Error(`load: ${why}`); });
  for (const set of s.AttributeSets) {
    const own = layout.find((l) => l.name === set.Name) ?? unknown(`attribute set ${JSON.stringify(set.Name)} is not registered`);
    for (const a of set.Attributes) if (!own.attributes.includes(a.Name)) unknown(`attribute set ${JSON.stringify(set.Name)} has no attribute ${JSON.stringify(a.Name)}`);
  }
  const defs = new Map<string, EffectDefinition>();
  for (const r of s.ActiveEffects) {
    if (defs.has(r.EffectClass)) continue;
    try {
      defs.set(r.EffectClass, gc.effectDefinition(r.EffectClass));
    } catch (e) {
      if (errorCode(e)) mismatch(`effect ${JSON.stringify(r.EffectClass)} can no longer be read: ${(e as Error).message}`, e);
      unknown(`effect ${JSON.stringify(r.EffectClass)}: no such effect`, e);
    }
  }
  // A `SourceAbility` grants nothing: it is the name the instance carries (§14.3.2), so one the data
  // defines is known, also when the runtime would refuse to grant it.
  for (const name of new Set([...s.ActiveEffects.flatMap((r) => r.SourceAbility ?? []), ...s.GrantedAbilities.map((g) => g.AbilityClass)]))
    if (!gc.definesAbility(name)) unknown(`ability ${JSON.stringify(name)}: no such ability`);
  const regionDefs = (s.Regions ?? []).map((m) => options.regions?.find((r) => r.name === m.Region) ?? unknown(`region ${JSON.stringify(m.Region)}: no such region`));
  // A saved grant the runtime refuses to grant, read or not (§14.4.1, §4.3, §8.3).
  for (const g of s.GrantedAbilities) {
    try {
      gc.checkAbilityGrant(g.AbilityClass, { level: g.Level, ...(g.InputID !== undefined && { inputId: g.InputID }) });
    } catch (e) {
      if (!errorCode(e)) throw e;
      mismatch(`granted ability ${JSON.stringify(g.AbilityClass)} (handle ${g.Handle}): ${(e as Error).message}`, e);
    }
  }

  // 1. Base Values, verbatim (§14.4 step 1). Every set and attribute of the target.
  const bases: Record<string, number> = {};
  const expected = new Map<string, number>();
  for (const set of s.AttributeSets)
    for (const a of set.Attributes) {
      if (a.Name in bases) malformed(where, `attribute ${JSON.stringify(a.Name)} is listed twice`);
      bases[a.Name] = a.BaseValue;
      if (a.CurrentValue !== undefined) expected.set(a.Name, a.CurrentValue);
    }
  for (const a of gc.attributeNames) if (!(a in bases)) mismatch(`no Base Value for attribute ${JSON.stringify(a)}`);

  // 2. Effect records (§14.4 step 2), in InQueueOrder.
  const merges = new Set<string>();
  /** The grants the running records hold, under their saved handles, in declaration order (§14.4 step 2). */
  const held: ControllerCheckpoint['abilities']['grants'] = [];
  const ranked: RestorePlan['ranked'] = [];
  const lateSources = new Set<GameplayController>();
  const effects: EffectInstanceState[] = [];
  for (const r of inQueueOrder(s.ActiveEffects)) {
    const at = `effect ${JSON.stringify(r.EffectClass)} (handle ${r.Handle})`;
    const def = defs.get(r.EffectClass)!;
    if (def.durationPolicy !== r.DurationPolicy) mismatch(`${at}: DurationPolicy is ${def.durationPolicy}, the save has ${r.DurationPolicy}`);
    if (!!def.period !== !!r.PeriodicState) mismatch(`${at}: the effect ${def.period ? 'has' : 'has no'} a Period`);
    if (def.period && r.PeriodicState!.PeriodElapsed >= def.period.period) mismatch(`${at}: PeriodElapsed ${r.PeriodicState!.PeriodElapsed} is not below the Period ${def.period.period}`);
    const sequenced = def.executionPolicy === 'RunInSequence';
    if (sequenced !== !!r.ExecutionPolicyState) mismatch(`${at}: the execution policy is ${def.executionPolicy}, the save ${r.ExecutionPolicyState ? 'has' : 'has no'} ExecutionPolicyState`);
    // §14.4.1: a running record holds as many grants as its effect makes here, computed again from
    // the content (§9.8 rule 7: refused entries make none); an absent GrantHandles counts as none.
    // A waiting record with GrantHandles is malformed (checkSnapshot).
    const plan = isWaiting(r) ? [] : gc.effectGrants(def);
    const saved = r.GrantHandles ?? [];
    if (saved.length !== plan.length)
      mismatch(`${at}: GrantHandles has ${saved.length} grant handle(s), and the effect makes ${plan.length} grant(s) here (§9.8)`);
    plan.forEach(({ def: ability, entry }, i) => held.push({
      handle: Number(saved[i]!), ability: ability.name, level: entry.level, ...(entry.inputId !== undefined && { inputId: entry.inputId }),
    }));
    if (def.executionPolicy === 'RunInMerge') {
      if (merges.has(def.name)) mismatch(`${at}: a RunInMerge effect has one record`);
      merges.add(def.name);
    }

    // Provenance (§14.3.2): the owner itself, or another controller of the group. None, or one
    // that names no controller here (gone), restores an instance with no instigator.
    let source: GameplayController | undefined;
    if (r.InstigatorGC === options.ownerActorId) source = gc;
    else if (r.InstigatorGC !== undefined) {
      source = options.actor?.(r.InstigatorGC);
      if (source && gc.group.idOf(source) < 0) source = undefined;
    }
    const gone = r.InstigatorGC !== undefined && !source;
    // §14.4 step 6: only a late Source read (a live Source magnitude, or an OnExecution Source
    // capture) of another GC counts; a record with captured values only keeps the copies compared.
    const readsLate = () => { if (source && source !== gc) lateSources.add(source); };

    // The modifiers as the application bound them: curves at the Level, Snapshot magnitudes from
    // CapturedAttributes, live ones bound to the controller they read.
    const modifiers: ModifierState[] = [];
    for (const m of applicableModifiers(gc, def)) {
      const base = { attribute: m.attribute, operation: m.operation, ...(m.channel !== undefined && { channel: m.channel }) };
      const mag = m.magnitude;
      if (typeof mag === 'number') { modifiers.push({ ...base, magnitude: mag }); continue; }
      if (mag.type === 'Curve') {
        const v = gc.curveMagnitude(mag, r.Level);
        if (v === undefined) mismatch(`${at}: curve ${JSON.stringify(mag.curve)} cannot be read`);
        modifiers.push({ ...base, magnitude: v! });
        continue;
      }
      if (mag.snapshot) {
        const captured = r.CapturedAttributes?.[mag.source]?.[mag.backingAttribute];
        if (captured === undefined) mismatch(`${at}: no captured ${mag.source} value of ${JSON.stringify(mag.backingAttribute)}`);
        modifiers.push({ ...base, magnitude: evaluateAttributeBased(mag, captured!), captured: captured! });
        continue;
      }
      const last = r.SourceLastValues?.[mag.backingAttribute];
      // A record instigated by another GC holds every Attribute its late Source reads read, whether
      // or not that GC exists here: the same document is accepted or refused everywhere (§14.3.2).
      if (mag.source === 'Source' && r.InstigatorGC !== undefined && r.InstigatorGC !== options.ownerActorId && last === undefined)
        mismatch(`${at}: its instigator ${JSON.stringify(r.InstigatorGC)} is another GC and SourceLastValues has no ${JSON.stringify(mag.backingAttribute)}`);
      if (mag.source === 'Source' && !source && (gone || last !== undefined)) {
        // The instigator no longer exists (named and gone, or already gone at capture): the late
        // read uses its Attribute's value (§14.3.2, §9.4.2). Keys no read uses are not checked.
        if (last === undefined) mismatch(`${at}: its instigator ${JSON.stringify(r.InstigatorGC)} is gone and SourceLastValues has no ${JSON.stringify(mag.backingAttribute)}`);
        modifiers.push({ ...base, magnitude: evaluateAttributeBased(mag, last!), last: last! });
        continue;
      }
      if (mag.source === 'Source') readsLate();
      const reads = mag.source === 'Source' && source ? source : gc;
      if (!reads.attributeNames.includes(mag.backingAttribute)) mismatch(`${at}: attribute ${JSON.stringify(mag.backingAttribute)} is not registered`);
      modifiers.push({ ...base, magnitude: mag, ...(reads !== gc && { from: gc.group.idOf(reads) }) });
    }

    // §14.4.1: a Stream exactly when the effect has Executions; the captures its calculations read.
    if (!!def.executions !== !!r.Stream) mismatch(`${at}: the effect ${def.executions ? 'has' : 'has no'} Executions, the save ${r.Stream ? 'has' : 'has no'} Stream (§14.3.6)`);
    const captures: { Source?: Record<string, number>; Target?: Record<string, number> } = {};
    let sourceLast: Record<string, number> | undefined;
    for (const calc of calculationsOf(gc, def))
      for (const [side, list] of [['Source', calc.sourceCaptures], ['Target', calc.targetCaptures]] as const)
        for (const c of list ?? []) {
          if (c.captureTime === 'OnApplication') {
            const v = r.CapturedAttributes?.[side]?.[c.attribute];
            if (v === undefined) mismatch(`${at}: no captured ${side} value of ${JSON.stringify(c.attribute)}`);
            (captures[side] ??= {})[c.attribute] = v!;
          } else if (side === 'Source') {
            readsLate();
            if (r.InstigatorGC === undefined || r.InstigatorGC === options.ownerActorId) continue;
            const v = r.SourceLastValues?.[c.attribute];
            if (v === undefined) mismatch(`${at}: its instigator ${JSON.stringify(r.InstigatorGC)} is another GC and SourceLastValues has no ${JSON.stringify(c.attribute)}`);
            (sourceLast ??= {})[c.attribute] = v!;
          }
        }

    const P = def.period?.period;
    const queued = isWaiting(r);
    const e: EffectInstanceState = {
      handle: Number(r.Handle), effect: def.name, state: queued ? 'queued' : 'active', level: r.Level,
      start: T, ticks: 0, order: -1, modifiers,
      ...(source && { source: gc.group.idOf(source) }),
      ...(r.SourceAbility !== undefined && { ability: r.SourceAbility }),
      // §14.4 step 2: the stream is installed as is; no seed is drawn.
      ...(r.Stream && { stream: streamOf(r.Stream, at) }),
      ...((captures.Source || captures.Target) && { captures }),
      ...(sourceLast && !source && { sourceLast }),
      ...(saved.length > 0 && { grants: saved.map(Number) }),
    };
    if (r.RemainingDuration !== undefined) {
      e.duration = r.RemainingDuration;
      if (!queued) e.expireAt = T + r.RemainingDuration;
    }
    if (P !== undefined && !queued) {
      // The next execution is due Period − PeriodElapsed after the restore (§14.3.3 rule 1).
      e.ticks = r.PeriodicState!.ExecutionCount;
      e.start = T - r.PeriodicState!.PeriodElapsed - e.ticks * P;
    }
    effects.push(e);
    if (!queued) ranked.push({ entry: e, order: r.ActivationOrder });
  }

  // The next handle is above LastEffectHandle (§14.4 step 2).
  const nextHandle = Math.max(Number(s.LastEffectHandle ?? 0), ...effects.map((e) => e.handle)) + 1;

  // 4. Generated effects, from their source (§14.4 step 4): the controller's own `<OwnedTags>` and
  // `<StartupTags>`, then each region's GrantedTags, in `Regions` order. No region is evaluated.
  // They take handles below zero, a space no record and no application uses, so the handles the
  // controller issues after the load are those it would have issued without one.
  let generatedHandle = -1;
  const fresh = (def: EffectDefinition): EffectInstanceState => ({ handle: generatedHandle--, effect: def, state: 'active', level: 1, start: T, ticks: 0, order: -1, modifiers: [], source: null });
  const generated = pre.effects.filter((e) => typeof e.effect !== 'string' && (e.effect.name === OWNED_TAGS_EFFECT || e.effect.name === '<StartupTags>') && e.state === 'active');
  const tail: EffectInstanceState[] = generated.map((g) => fresh(g.effect as EffectDefinition));
  const regions = (s.Regions ?? []).map((m, i) => {
    const handles = m.AppliedEffects.map(Number);
    const tags = regionDefs[i]!.tagsEffect;
    if (tags) {
      const e = fresh(tags);
      tail.push(e);
      handles.push(e.handle);
    }
    return { region: m.Region, handles };
  });

  // 3. Grants not sourced from an effect (§14.4 step 3), each with its Handle; with the grants the
  // records hold, in grant order by handle (§8.1), whichever step restored them. Restored grants are
  // inactive (§14.2). The sequence goes on above LastGrantHandle: like effect handles, those issued
  // between a capture and a restore into the same GC are issued again.
  const grants = [...held, ...s.GrantedAbilities
    .map((g) => ({ handle: Number(g.Handle), ability: g.AbilityClass, level: g.Level, ...(g.InputID !== undefined && { inputId: g.InputID }) }))]
    .sort((a, b) => a.handle - b.handle);
  const nextGrant = Math.max(Number(s.LastGrantHandle ?? 0), ...grants.map((g) => g.handle)) + 1;

  return {
    gc,
    checkpoint: {
      time: T,
      attributes: bases,
      // Running records in record order, then the generated effects, then each queue in order.
      effects: [...effects.filter((e) => e.state === 'active'), ...tail, ...effects.filter((e) => e.state === 'queued')],
      nextEffectHandle: nextHandle,
      nextGeneratedHandle: generatedHandle,
      abilities: {
        // Pending attempts are dropped, with no outcome and no event; every known ID stays used (§8.8.1, §14.4).
        grants, nextHandle: nextGrant, nextAttempt: pre.abilities.nextAttempt, active: [], requests: pre.abilities.requests.map(dropRequest),
        // Held input belongs to the host: what the target holds now stays held.
        heldInputs: pre.abilities.heldInputs,
      },
    },
    regions,
    ranked,
    expected,
    lateSources,
  };
}

/** The value tolerance of §14.4 step 6: equal, or apart by no more than 1e-12 relative (absolute near zero). */
export function sameValue(a: number, b: number): boolean {
  return a === b || Math.abs(a - b) <= Math.max(1e-12 * Math.max(Math.abs(a), Math.abs(b)), 1e-12);
}

/**
 * @internal Installs plans together, then checks the restored state as a whole (§14.4.1
 * `dependency-cycle`, `value-mismatch`); on any failure every target is put back as it was.
 * `checkCycles`: the controllers whose dependencies are checked (default: the planned ones).
 * `undo`: puts every target back (default: each planned controller's state from before).
 */
export function installPlans(plans: readonly RestorePlan[], keepOrder: boolean, checkCycles?: readonly GameplayController[], undo?: () => void): void {
  if (!undo) {
    const before = plans.map((p) => p.gc.captureState());
    undo = () => plans.forEach((p, i) => p.gc.restoreState(before[i]!, { keepOrder: true }));
  }
  try {
    for (const p of plans) {
      try {
        p.gc.restoreState(p.checkpoint, { keepOrder });
      } catch (e) {
        if (errorCode(e) === 'checkpoint-unresolved') refuse('unknown-reference', (e as Error).message.replace(/^restoreState: /, ''), e);
        // The only data refusal a restore makes: the restored dependencies form a cycle (§9.4.2).
        if (errorCode(e) === 'data-refused') refuse('dependency-cycle', (e as Error).message, e);
        throw e;
      }
    }
    // §14.4 "dependency-cycle": the restored state as a whole, before any Current Value is read.
    for (const gc of checkCycles ?? plans.map((p) => p.gc))
      if (gc.hasDependencyCycle()) refuse('dependency-cycle', 'the live magnitudes of the restored instances, with the attribute-referenced bounds, form a cycle (§9.4.2)');
    // 5, 6. Current Values recomputed from the restored modifiers, checked against the copies (§14.4).
    for (const p of plans)
      for (const [name, v] of p.expected) {
        const now = p.gc.currentValue(name);
        if (!sameValue(now, v)) refuse('value-mismatch', `attribute ${JSON.stringify(name)} comes back with Current Value ${now}, the save has ${v}`);
      }
  } catch (e) {
    undo!();
    throw e;
  }
}

/**
 * Restores one controller from a §14 `GCSnapshot` at its current time (§14.4): Base Values
 * verbatim, the records re-applied without application side effects (no event, no execution on
 * application, no cue), the grants, then the generated effects; the Current Values are checked
 * against the snapshot's copies. The restored instances rank after every instance already active in
 * the group, in record order; `ActivationOrder` is not read (§14.3.5). Throws an
 * `InvalidSavedStateError` and changes nothing when the snapshot is refused (§14.4.1). In-progress
 * activations on the target end without events. A `Regions` entry restores the controller's
 * generated GrantedTags effect; the membership itself is the caller's (a world keeps it).
 */
export function restoreController(gc: GameplayController, data: unknown, options: RestoreOptions): void {
  checkLoadAllowed(gc.group);
  // A destroyed controller is not restored into (§14.4, §14.4.1).
  if (gc.destroyed) throw new InvalidSavedStateError('unknown-reference', 'load: the controller no longer exists (§4.3)');
  const plan = planRestore(gc, data, options, gc.time);
  // §14.4 step 6: a record that reads late, as its Source, a GC that exists and that this document
  // does not restore reads values that are not those of the capture: no copy of the document is compared.
  if (plan.lateSources.size) plan.expected.clear();
  // §14.4 "dependency-cycle": the dependencies of the world as it would be after the restore,
  // followed through every controller they reach. A new cycle passes through `gc` (only its
  // modifiers change), and the check of `gc` follows the reads of every controller on the way.
  installPlans([plan], false, [gc]);
  keepControllerStream(gc, (data as GCSnapshot).Stream);
}

