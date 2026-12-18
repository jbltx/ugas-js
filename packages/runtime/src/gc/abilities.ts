// Gameplay Abilities (§8) and their data-authored task sequences (§10.7, §10.8).
import { errorCode, rethrown, UgasError, type RuntimeErrorCode } from '../errors.ts';
import type { EffectHandle, GameplayController } from './controller.ts';
import type { EffectDefinition } from './effects.ts';
import { tagAndParents } from './tags.ts';
import { nearest, overlapSphere, passesFilter, withinRange, type Affiliation } from './spatial.ts';

export type { Affiliation };
/** The §17.2 `SpatialFilter` fields a targeting task carries. */
export interface TargetFilter { affiliation: Affiliation; requireTags: string[]; excludeTags: string[] }

/** One task of a sequence, normalised (§10.8). Presentation tasks keep only their type. */
export type TaskDefinition =
  | { type: 'WaitDelay'; duration: number }
  | { type: 'WaitInputRelease'; inputId: string }
  | { type: 'WaitGameplayEvent'; eventTag: string }
  | { type: 'WaitTagAdded'; tag: string }
  | { type: 'WaitTagRemoved'; tag: string }
  | { type: 'WaitAny'; tasks: TaskDefinition[] }
  | { type: 'ApplyEffectToOwner'; effect: string }
  | { type: 'RemoveEffectFromOwner'; effect: string }
  | { type: 'ApplyEffectToTarget'; effect: string; maxRange?: number; filter: TargetFilter }
  | { type: 'ApplyEffectToActorsInRadius'; effect: string; radius: number; maxTargets: number; filter: TargetFilter }
  | { type: 'Presentation'; name: PresentationType };

export type PresentationType = 'PlayMontage' | 'PlayMontageAndWait' | 'SpawnProjectile' | 'WaitTargetData' | 'WaitConfirm';
const PRESENTATION = new Set<string>(['PlayMontage', 'PlayMontageAndWait', 'SpawnProjectile', 'WaitTargetData', 'WaitConfirm']);
const WAITS = new Set<string>(['WaitDelay', 'WaitInputRelease', 'WaitGameplayEvent', 'WaitTagAdded', 'WaitTagRemoved', 'WaitAny']);

/** An ability with every default filled in (§8.7). */
export interface AbilityDefinition {
  name: string;
  abilityTags: string[];
  blockAbilitiesWithTags: string[];
  cancelAbilitiesWithTags: string[];
  activationRequiredTags: string[];
  activationBlockedTags: string[];
  activationOwnedTags: string[];
  /** Name of an Instant effect. */
  cost?: string;
  /** Name of a durational effect granting a `Cooldown.*` tag. */
  cooldown?: string;
  instancing: 'Single' | 'Multiple';
  /** 0: no range gate. */
  maxRange: number;
  tasks: TaskDefinition[];
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

const TAG_FIELDS = {
  AbilityTags: 'abilityTags', BlockAbilitiesWithTags: 'blockAbilitiesWithTags',
  CancelAbilitiesWithTags: 'cancelAbilitiesWithTags', ActivationRequiredTags: 'activationRequiredTags',
  ActivationBlockedTags: 'activationBlockedTags', ActivationOwnedTags: 'activationOwnedTags',
} as const;
const KNOWN = new Set(['Name', 'Tags', 'Cost', 'Cooldown', 'Instancing', 'MaxRange', 'Tasks', 'AsyncValidation']);
const IGNORED = new Set(['$schema', 'Metadata']);
const AFFILIATIONS = new Set<string>(['Any', 'Allied', 'Hostile', 'Neutral', 'SelfOnly', 'ExcludeSelf']);
/** Conventional task-entry fields (§10.6); they only matter for ticking tasks, of which the core vocabulary has none. */
const TASK_FIELDS = new Set(['Type', 'Params', 'TickInterval', 'Priority']);

/**
 * Converts an ability in entity-schema form (§8.7, `gameplay_ability`) to an `AbilityDefinition`.
 * Every core and presentation task type is accepted; an extension type is refused, as §10.7
 * requires of a runtime that does not implement it. `AsyncValidation` with `Required: true` (§8.8)
 * is refused: activation here is synchronous. Anything else this runtime cannot express throws,
 * naming the ability and the field. Effects are referred to by name and resolved when used.
 */
export function normalizeAbility(raw: unknown): AbilityDefinition {
  if (!isObj(raw)) throw new UgasError('data-refused', `ability must be an object, got ${JSON.stringify(raw)}`);
  const name = raw.Name;
  if (typeof name !== 'string' || !name) throw new UgasError('data-refused', `ability has no Name: ${JSON.stringify(raw)}`);
  const fail = (field: string, why: string, code: RuntimeErrorCode = 'data-refused'): never => {
    throw new UgasError(code, `ability ${JSON.stringify(name)}: ${field}: ${why}`);
  };
  for (const key of Object.keys(raw)) if (!KNOWN.has(key) && !IGNORED.has(key)) fail(key, 'unknown field');

  const tagList = (v: unknown, field: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((t) => typeof t === 'string')) return fail(field, 'must be a list of tags');
    return [...v] as string[];
  };
  const effectName = (v: unknown, field: string): string =>
    typeof v === 'string' && v ? v : fail(field, 'must be an effect Name');

  const def: AbilityDefinition = {
    name, abilityTags: [], blockAbilitiesWithTags: [], cancelAbilitiesWithTags: [], activationRequiredTags: [],
    activationBlockedTags: [], activationOwnedTags: [], instancing: 'Single', maxRange: 0, tasks: [],
  };
  if (raw.Tags !== undefined) {
    if (!isObj(raw.Tags)) fail('Tags', 'must be an object');
    const tags = raw.Tags as Raw;
    for (const key of Object.keys(tags)) {
      if (!(key in TAG_FIELDS)) fail(`Tags.${key}`, 'unknown field');
      def[TAG_FIELDS[key as keyof typeof TAG_FIELDS]] = tagList(tags[key], `Tags.${key}`);
    }
  }
  if (raw.Cost !== undefined) def.cost = effectName(raw.Cost, 'Cost');
  if (raw.Cooldown !== undefined) def.cooldown = effectName(raw.Cooldown, 'Cooldown');
  if (raw.Instancing !== undefined) {
    if (raw.Instancing !== 'Single' && raw.Instancing !== 'Multiple') fail('Instancing', `unknown value ${JSON.stringify(raw.Instancing)}`);
    def.instancing = raw.Instancing as 'Single' | 'Multiple';
  }
  if (raw.MaxRange !== undefined) {
    if (typeof raw.MaxRange !== 'number' || !Number.isFinite(raw.MaxRange) || raw.MaxRange < 0) fail('MaxRange', 'must be a number >= 0');
    def.maxRange = raw.MaxRange as number;
  }
  if (raw.AsyncValidation !== undefined) {
    const a = raw.AsyncValidation;
    if (!isObj(a)) return fail('AsyncValidation', 'must be an object');
    if (a.Required === true) fail('AsyncValidation.Required', 'asynchronous validation (§8.8) is not supported by this runtime', 'not-implemented');
  }
  const tasks = raw.Tasks ?? [];
  if (!Array.isArray(tasks)) return fail('Tasks', 'must be a list');
  def.tasks = tasks.map((t: unknown, i) => normalizeTask(t, `Tasks[${i}]`, fail));
  return def;
}

function normalizeTask(t: unknown, field: string, fail: (field: string, why: string, code?: RuntimeErrorCode) => never): TaskDefinition {
  if (!isObj(t)) return fail(field, 'must be an object');
  for (const k of Object.keys(t)) if (!TASK_FIELDS.has(k)) fail(`${field}.${k}`, 'unknown field');
  const type = t.Type;
  if (typeof type !== 'string') return fail(`${field}.Type`, 'must be a string');
  if (t.TickInterval !== undefined && (typeof t.TickInterval !== 'number' || !(t.TickInterval >= 0))) fail(`${field}.TickInterval`, 'must be a number >= 0');
  if (t.Priority !== undefined && !Number.isInteger(t.Priority)) fail(`${field}.Priority`, 'must be an integer');
  if (PRESENTATION.has(type)) return { type: 'Presentation', name: type as PresentationType };

  const params = t.Params ?? {};
  if (!isObj(params)) return fail(`${field}.Params`, 'must be an object');
  const at = `${field}.Params`;
  const allow = (required: string[], optional: string[] = []): void => {
    for (const k of required) if (params[k] === undefined) fail(`${at}.${k}`, `required by ${type}`);
    for (const k of Object.keys(params)) if (!required.includes(k) && !optional.includes(k)) fail(`${at}.${k}`, `not a parameter of ${type} (§10.8)`);
  };
  const str = (k: string): string => (typeof params[k] === 'string' && params[k] ? params[k] as string : fail(`${at}.${k}`, 'must be a non-empty string'));
  const tags = (k: string): string[] => {
    const v = params[k] ?? [];
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...v] as string[] : fail(`${at}.${k}`, 'must be a list of tags');
  };
  const filter = (): TargetFilter => {
    const affiliation = params.Affiliation ?? 'ExcludeSelf';
    if (typeof affiliation !== 'string' || !AFFILIATIONS.has(affiliation)) fail(`${at}.Affiliation`, `unknown value ${JSON.stringify(affiliation)}`);
    return { affiliation: affiliation as Affiliation, requireTags: tags('RequireTags'), excludeTags: tags('ExcludeTags') };
  };
  const nonNegative = (k: string): number => {
    const v = params[k];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fail(`${at}.${k}`, 'must be a finite number >= 0');
  };

  switch (type) {
    case 'WaitDelay': allow(['Duration']); return { type, duration: nonNegative('Duration') };
    case 'WaitInputRelease': allow(['InputID']); return { type, inputId: str('InputID') };
    case 'WaitGameplayEvent': allow(['EventTag']); return { type, eventTag: str('EventTag') };
    case 'WaitTagAdded': allow(['Tag']); return { type, tag: str('Tag') };
    case 'WaitTagRemoved': allow(['Tag']); return { type, tag: str('Tag') };
    case 'ApplyEffectToOwner': allow(['EffectClass']); return { type, effect: str('EffectClass') };
    case 'RemoveEffectFromOwner': allow(['EffectClass']); return { type, effect: str('EffectClass') };
    case 'ApplyEffectToTarget': {
      allow(['EffectClass'], ['MaxRange', 'Affiliation', 'RequireTags', 'ExcludeTags']);
      const task: TaskDefinition = { type, effect: str('EffectClass'), filter: filter() };
      if (params.MaxRange !== undefined) task.maxRange = nonNegative('MaxRange');
      return task;
    }
    case 'ApplyEffectToActorsInRadius': {
      allow(['EffectClass', 'Radius'], ['Affiliation', 'RequireTags', 'ExcludeTags', 'MaxTargets']);
      const radius = nonNegative('Radius');
      if (radius <= 0) fail(`${at}.Radius`, 'must be > 0');
      const maxTargets = params.MaxTargets ?? 0;
      if (!Number.isInteger(maxTargets) || (maxTargets as number) < 0) fail(`${at}.MaxTargets`, 'must be an integer >= 0');
      return { type, effect: str('EffectClass'), radius, maxTargets: maxTargets as number, filter: filter() };
    }
    case 'WaitAny': {
      allow(['Tasks']);
      const children = params.Tasks;
      if (!Array.isArray(children) || !children.length) return fail(`${at}.Tasks`, 'must be a non-empty list of tasks');
      const tasks = children.map((c: unknown, i) => normalizeTask(c, `${at}.Tasks[${i}]`, fail));
      tasks.forEach((c, i) => {
        if (!WAITS.has(c.type) && c.type !== 'Presentation')
          fail(`${at}.Tasks[${i}].Type`, `${c.type} is an instantaneous task, not a valid WaitAny child; the ability cannot be granted (§10.7)`);
      });
      return { type, tasks };
    }
    default:
      return fail(`${field}.Type`, `extension task type ${JSON.stringify(type)} is not implemented by this runtime; the ability cannot be granted (§10.7)`, 'not-implemented');
  }
}

// ------------------------------------------------------------------ runtime

export type AbilityHandle = number;
export type AttemptId = number;

/** The §8.3 check that refused an activation, in check order; `Commit` when the §8.4 transaction failed. */
export type ActivationCheck =
  | 'Granted' | 'ConflictingActivation' | 'RequiredTags' | 'BlockedTags' | 'BlockedByAbility'
  | 'Cooldown' | 'Cost' | 'Range' | 'Commit';

export interface ActivationResult {
  /** True when the attempt committed and the ability became active, even if it has ended since. */
  activated: boolean;
  /** On rejection, the first check that failed. */
  failed?: ActivationCheck;
  attempt?: AttemptId;
}

export interface GrantOptions { level?: number; inputId?: string }

export interface GrantedAbility { handle: AbilityHandle; ability: string; level: number; inputId?: string; active: boolean }

/**
 * A grant the runtime refused (§4.3): the ability, whether this runtime does not implement it or the
 * specification refuses it, and the reason. The controller exists without the ability.
 */
export interface RefusedGrant { ability: string; code: RuntimeErrorCode; reason: string }

interface Grant { handle: AbilityHandle; def: AbilityDefinition; level: number; inputId?: string }

/** What one waiting task is waiting for. A `WaitAny` is the union of its children's conditions. */
interface Wait {
  /** Ordering key among waits (§10.7 rules 8 and 9), from the group's one ordering sequence. */
  began: number;
  due?: number;
  tagAdded: string[];
  tagRemoved: string[];
  events: string[];
  inputs: string[];
}

interface Attempt {
  id: AttemptId;
  grant: Grant;
  target?: GameplayController;
  /** `TaskCursor` (§8.1). */
  cursor: number;
  state: 'active' | 'ended';
  wait?: Wait;
  ownedTags: EffectHandle | null;
}

/** `MatchesTag` between a held (or listed-by-another-ability) tag and a queried one (§7.3). */
const tagMatches = (held: string, query: string): boolean => held === query || held.startsWith(`${query}.`);

const isCooldownTag = (t: string): boolean => tagAndParents(t)[0] === 'Cooldown';

/** Name of the generated effect granting an ability's `ActivationOwnedTags`; not a legal entity name. */
export const activationOwnedTagsEffect = (ability: string): string => `<ActivationOwnedTags ${ability}>`;

/**
 * The abilities of one Gameplay Controller. It drives the controller only through its public API;
 * the controller calls back for due waits (`nextDue`, `completeDueWait`) and after every tag change
 * (`settleTagWaits`). `order()` is the controller's one ordering sequence, shared with effect
 * instances, so a later world-wide ordering only needs to compare these keys across controllers.
 */
export class AbilitySystem {
  private readonly grants = new Map<AbilityHandle, Grant>();
  /** Active attempts, in activation order. */
  private active: Attempt[] = [];
  private readonly heldInputs = new Set<string>();
  private nextHandle = 1;
  private nextAttempt = 1;
  private settling = false;

  private readonly owner: GameplayController;
  private readonly order: () => number;

  constructor(owner: GameplayController, order: () => number) {
    this.owner = owner;
    this.order = order;
  }

  /**
   * Grants an ability. A `Cooldown` effect that is not durational or grants no `Cooldown.*` tag, or a
   * `Cost` effect that is not `Instant`, is an authoring error: the grant is refused with the reason (§8.3).
   */
  grant(def: AbilityDefinition, options: GrantOptions = {}): AbilityHandle {
    const refuse = (why: string): never => {
      throw new UgasError('data-refused', `ability ${JSON.stringify(def.name)} cannot be granted: ${why} (§8.3)`);
    };
    const shape = (role: string, name: string) => {
      try {
        return this.owner.effectShape(name);
      } catch (e) {
        // An effect that cannot be found or read is of no valid kind: a data refusal unless it carries
        // its own code (spec silent on an unknown name; §8.3 covers the wrong kind).
        const message = `ability ${JSON.stringify(def.name)} cannot be granted: ${role} ${JSON.stringify(name)}: ${(e as Error).message} (§8.3)`;
        throw errorCode(e) ? rethrown(message, e) : new UgasError('data-refused', message, { cause: e });
      }
    };
    if (def.cooldown !== undefined) {
      const cd = shape('Cooldown', def.cooldown);
      if (cd.durationPolicy !== 'HasDuration' && cd.durationPolicy !== 'Infinite')
        refuse(`Cooldown ${JSON.stringify(def.cooldown)} must be durational, not ${JSON.stringify(cd.durationPolicy)}`);
      if (!cd.grantedTags.some(isCooldownTag))
        refuse(`Cooldown ${JSON.stringify(def.cooldown)} must grant a Cooldown.* tag`);
    }
    if (def.cost !== undefined) {
      const cost = shape('Cost', def.cost);
      if (cost.durationPolicy !== 'Instant')
        refuse(`Cost ${JSON.stringify(def.cost)} must be Instant, not ${JSON.stringify(cost.durationPolicy)}`);
    }
    const g: Grant = { handle: this.nextHandle++, def, level: options.level ?? 1 };
    if (options.inputId !== undefined) g.inputId = options.inputId;
    this.grants.set(g.handle, g);
    return g.handle;
  }

  /** Removes a grant; an active attempt is cancelled first (§8.6 case 5). */
  ungrant(handle: AbilityHandle): boolean {
    if (!this.grants.has(handle)) return false;
    this.cancel(handle);
    this.grants.delete(handle);
    return true;
  }

  list(): GrantedAbility[] {
    return [...this.grants.values()].map((g) => ({
      handle: g.handle, ability: g.def.name, level: g.level, ...(g.inputId !== undefined && { inputId: g.inputId }),
      active: this.isActive(g.handle),
    }));
  }

  isActive(handle: AbilityHandle): boolean {
    return this.active.some((a) => a.grant.handle === handle);
  }

  /** §8.3 checks in order, then Commit (§8.4), then the task sequence (§10.7). */
  tryActivate(handle: AbilityHandle, target?: GameplayController): ActivationResult {
    const grant = this.grants.get(handle);
    const reject = (failed: ActivationCheck): ActivationResult => {
      if (grant) this.owner.group.observer?.ability(this.owner, { event: 'rejected', ability: grant.def.name, at: this.owner.time });
      return { activated: false, failed };
    };
    if (!grant) return reject('Granted');
    const def = grant.def;
    const gc = this.owner;
    if (def.instancing === 'Single' && this.isActive(handle)) return reject('ConflictingActivation');
    if (!def.activationRequiredTags.every((t) => gc.allTagCount(t) > 0)) return reject('RequiredTags');
    if (def.activationBlockedTags.some((t) => gc.allTagCount(t) > 0)) return reject('BlockedTags');
    // Check 5 counts other grants only: a grant never blocks its own attempts (§8.3).
    if (this.active.some((o) => o.grant !== grant && o.grant.def.blockAbilitiesWithTags.some((b) => def.abilityTags.some((a) => tagMatches(a, b)))))
      return reject('BlockedByAbility');
    const cooldown = def.cooldown === undefined ? undefined : this.cooldownDefinition(def);
    if (cooldown && cooldown.grantedTags.some((t) => gc.allTagCount(t) > 0)) return reject('Cooldown');
    if (def.cost !== undefined && !gc.canAfford(def.cost)) return reject('Cost');
    // §8.3 check 8 and §17.3: an instigator or target without an anchor is out of range.
    if (target && def.maxRange > 0 && !withinRange(gc, target, def.maxRange)) return reject('Range');

    // Commit (§8.4). Activation is synchronous, so the recheck is the checks above. Nothing is
    // applied unless every staged application would be accepted: a failed commit leaves nothing.
    const cost = def.cost === undefined ? undefined : gc.effectDefinition(def.cost);
    if (cost && !gc.wouldAccept(cost)) return reject('Commit');
    if (cooldown && !gc.wouldAccept(cooldown)) return reject('Commit');
    if (cost) gc.applyEffect(cost);
    if (cooldown) gc.applyEffect(cooldown);
    const attempt: Attempt = { id: this.nextAttempt++, grant, cursor: 0, state: 'active', ownedTags: null };
    if (target) attempt.target = target;
    this.active.push(attempt);
    if (def.activationOwnedTags.length)
      attempt.ownedTags = gc.applyEffect({
        name: activationOwnedTagsEffect(def.name), durationPolicy: 'Infinite', modifiers: [],
        grantedTags: [...def.activationOwnedTags], requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel', priority: 0,
      }).handle;
    gc.group.observer?.ability(gc, { event: 'activated', ability: def.name, at: gc.time });
    // Every active attempt of every other matching grant, in activation order (§8.4 step 4).
    for (const other of this.active.slice())
      if (other.grant !== grant && other.state === 'active' &&
        def.cancelAbilitiesWithTags.some((c) => other.grant.def.abilityTags.some((a) => tagMatches(a, c))))
        this.end(other, true);
    this.run(attempt);
    return { activated: true, attempt: attempt.id };
  }

  /** `CancelAbility` (§8.6): every active attempt of the grant, in activation order. */
  cancel(handle: AbilityHandle): void {
    for (const a of this.active.filter((x) => x.grant.handle === handle)) if (a.state === 'active') this.end(a, true);
  }

  /** Delivers a gameplay event (§10.8 `WaitGameplayEvent`); the waits it meets complete within this call. */
  sendEvent(tag: string): void {
    const meets = (a: Attempt) => a.state === 'active' && !!a.wait && a.wait.events.some((e) => tagMatches(tag, e));
    // Only the waits that were waiting when the event arrived count.
    for (const a of this.waiting().filter(meets)) if (meets(a)) this.complete(a);
  }

  /** Host-driven input state (§10.8 `WaitInputRelease`). A release completes the waits on it within this call. */
  setInputHeld(inputId: string, held: boolean): void {
    if (held) { this.heldInputs.add(inputId); return; }
    if (!this.heldInputs.delete(inputId)) return;
    const meets = (a: Attempt) => a.state === 'active' && !!a.wait && a.wait.inputs.includes(inputId);
    for (const a of this.waiting().filter(meets)) if (meets(a)) this.complete(a);
  }

  isInputHeld(inputId: string): boolean {
    return this.heldInputs.has(inputId);
  }

  /** The earliest due `WaitDelay`, or undefined. */
  get nextDue(): number | undefined {
    let first = Infinity;
    for (const a of this.active) if (a.wait?.due !== undefined) first = Math.min(first, a.wait.due);
    return first === Infinity ? undefined : first;
  }

  /** The ordering key of the earliest-begun wait due at `instant`, or undefined. */
  dueWaitKey(instant: number, same: (a: number, b: number) => boolean): number | undefined {
    return this.dueWait(instant, same)?.wait!.began;
  }

  /** Completes the earliest-begun wait due at `instant`, with the tasks after it; false when none is. */
  completeDueWait(instant: number, same: (a: number, b: number) => boolean): boolean {
    const a = this.dueWait(instant, same);
    if (!a) return false;
    this.complete(a);
    return true;
  }

  /**
   * §10.7 rule 9: completes the tag waits whose condition now holds, in the order they began,
   * each with the tasks after it, before the controller processes its next event.
   */
  settleTagWaits(): void {
    if (this.settling) return;
    this.settling = true;
    try {
      for (;;) {
        const a = this.waiting().find((x) => this.tagConditionMet(x.wait!));
        if (!a) return;
        this.complete(a);
      }
    } finally {
      this.settling = false;
    }
  }

  // ------------------------------------------------------------ internals
  private dueWait(instant: number, same: (a: number, b: number) => boolean): Attempt | undefined {
    return this.waiting().find((x) => x.wait!.due !== undefined && same(x.wait!.due, instant));
  }

  private waiting(): Attempt[] {
    return this.active.filter((a) => a.state === 'active' && a.wait).sort((x, y) => x.wait!.began - y.wait!.began);
  }

  private tagConditionMet(w: Wait): boolean {
    return w.tagAdded.some((t) => this.owner.allTagCount(t) > 0) || w.tagRemoved.some((t) => this.owner.allTagCount(t) === 0);
  }

  private complete(a: Attempt): void {
    a.wait = undefined;
    a.cursor++;
    this.run(a);
  }

  /** `AdvanceTasks` (§10.7): runs from the cursor up to the next task that waits, or ends the ability. */
  private run(a: Attempt): void {
    const tasks = a.grant.def.tasks;
    while (a.state === 'active' && a.cursor < tasks.length) {
      const task = tasks[a.cursor]!;
      if (WAITS.has(task.type)) {
        const wait = this.startWait(a, task);
        if (wait) {
          a.wait = wait;
          return;
        }
      } else this.runInstant(a, task);
      a.cursor++;
    }
    if (a.state === 'active') this.end(a, false);
  }

  /** The wait a task starts, or null when its condition already holds (§10.7 rule 2). */
  private startWait(a: Attempt, task: TaskDefinition): Wait | null {
    const w: Wait = { began: 0, tagAdded: [], tagRemoved: [], events: [], inputs: [] };
    const now = this.owner.time;
    const where = `ability ${JSON.stringify(a.grant.def.name)}, task ${a.cursor}`;
    const add = (t: TaskDefinition): boolean => {
      switch (t.type) {
        case 'WaitDelay':
          // A zero delay is due at its activation time: its condition holds when it activates.
          if (t.duration === 0) return true;
          w.due = Math.min(w.due ?? Infinity, now + t.duration);
          return false;
        case 'WaitInputRelease':
          if (!this.heldInputs.has(t.inputId)) return true;
          w.inputs.push(t.inputId);
          return false;
        case 'WaitGameplayEvent': w.events.push(t.eventTag); return false;
        case 'WaitTagAdded':
          if (this.owner.allTagCount(t.tag) > 0) return true;
          w.tagAdded.push(t.tag);
          return false;
        case 'WaitTagRemoved':
          if (this.owner.allTagCount(t.tag) === 0) return true;
          w.tagRemoved.push(t.tag);
          return false;
        case 'WaitAny': {
          // Declaration order; a child that completes during its own activation completes the
          // WaitAny, and the children after it are not activated (§10.7).
          for (const c of t.tasks) if (add(c)) return true;
          return false;
        }
        case 'Presentation': return true;
        default:
          // Refused when the ability is read (normalizeTask); reached only by a hand-built definition.
          throw new Error(`${where}: a WaitAny child of type ${t.type} is an instantaneous task, not a valid child (§10.7)`);
      }
    };
    if (add(task)) return null;
    w.began = this.order();
    return w;
  }

  private runInstant(a: Attempt, task: TaskDefinition): void {
    const gc = this.owner;
    const where = `ability ${JSON.stringify(a.grant.def.name)}, task ${a.cursor} (${task.type})`;
    switch (task.type) {
      case 'Presentation': return; // completes at once (§10.7, presentation class)
      case 'ApplyEffectToOwner': gc.applyEffect(task.effect); return; // a rejection does not stop the sequence
      case 'RemoveEffectFromOwner': gc.removeEffectsNamed(task.effect); return;
      case 'ApplyEffectToTarget': {
        // Range: the task's MaxRange, else the ability's; 0 is unbounded (§10.8).
        const range = task.maxRange ?? a.grant.def.maxRange;
        const inRange = (t: GameplayController) => range <= 0 || withinRange(gc, t, range);
        let target = a.target;
        if (target) {
          // Rule 1: the supplied target is the only candidate; rule 2 does not apply.
          if (!passesFilter(gc, target, task.filter) || !inRange(target)) return;
        } else {
          // Rule 2: the first result of Nearest(ownerAnchor, 1, filter), when within range. An
          // owner without an anchor has no candidate.
          const at = gc.anchor;
          if (!at) return;
          target = nearest(gc, at, 1, task.filter)[0];
          if (!target || !inRange(target)) return;
        }
        target.applyEffect(gc.effectDefinition(task.effect), { source: gc });
        return;
      }
      case 'ApplyEffectToActorsInRadius': {
        // "An owner without an anchor affects nobody" (§10.8). One query, then each in the §17.3 order.
        const at = gc.anchor;
        if (!at) return;
        const def = gc.effectDefinition(task.effect);
        for (const t of overlapSphere(gc, at, task.radius, { ...task.filter, maxResults: task.maxTargets }))
          t.applyEffect(def, { source: gc });
        return;
      }
      default:
        throw new Error(`${where}: not an instantaneous task`);
    }
  }

  /** Ends an attempt: on cancel, the remaining cleanup tasks run first (§8.6, §10.7 rule 5); then the owned-tags effect goes. */
  private end(a: Attempt, cancelled: boolean): void {
    const waitingAt = a.cursor;
    a.state = 'ended';
    a.wait = undefined;
    this.active = this.active.filter((x) => x !== a);
    if (cancelled) {
      const tasks = a.grant.def.tasks;
      for (let i = waitingAt + 1; i < tasks.length; i++) {
        const t = tasks[i]!;
        if (t.type === 'RemoveEffectFromOwner') this.owner.removeEffectsNamed(t.effect);
      }
    }
    if (a.ownedTags !== null) this.owner.removeEffect(a.ownedTags);
    a.ownedTags = null;
    this.owner.group.observer?.ability(this.owner, { event: cancelled ? 'cancelled' : 'ended', ability: a.grant.def.name, at: this.owner.time });
  }

  private cooldownDefinition(def: AbilityDefinition): EffectDefinition {
    const cd = this.owner.effectDefinition(def.cooldown!);
    if (cd.durationPolicy === 'Instant' || !cd.grantedTags.some(isCooldownTag))
      throw new UgasError('data-refused', `ability ${JSON.stringify(def.name)}: Cooldown ${JSON.stringify(cd.name)} must be durational and grant a Cooldown.* tag (§8.3)`);
    return cd;
  }
}
