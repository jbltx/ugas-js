// The Gameplay Controller (§4): one owner of attributes, tags and active effects, and its clock.
import { Attributes, type AttributeDefinition, type ResolvedModifier } from './attributes.ts';
import { evaluateAttributeBased, normalizeEffect, type EffectDefinition, type EffectModifier } from './effects.ts';
import { TagContainer } from './tags.ts';

/**
 * Time resolution (§9.3 rule 7). Two due times are the same instant when they differ by at most
 * 5e-11 absolutely or 1e-12 relatively, whichever is larger. It does not depend on how long an
 * effect has been active, and it is far below any period this runtime is expected to see.
 */
export const TIME_RESOLUTION = { absolute: 5e-11, relative: 1e-12 } as const;

export function sameInstant(a: number, b: number): boolean {
  const bound = Math.max(TIME_RESOLUTION.relative * Math.max(Math.abs(a), Math.abs(b)), TIME_RESOLUTION.absolute);
  return Math.abs(a - b) <= bound;
}

export type EffectEventKind = 'applied' | 'executed' | 'expired' | 'removed' | 'merged' | 'queued' | 'rejected';
export type Outcome = 'applied' | 'merged' | 'queued' | 'rejected';
/** Refers to one instance: running, waiting in a queue, or ended. */
export type EffectHandle = number;

export interface EffectEvent {
  event: EffectEventKind;
  effect: string;
  at: number;
  /** The instance, or null for an Instant or rejected application. */
  handle: EffectHandle | null;
}

export interface ApplyResult {
  outcome: Outcome;
  /** The started, queued or merged-into instance; null for Instant and rejected applications. */
  handle: EffectHandle | null;
}

export interface ControllerOptions {
  attributes: readonly AttributeDefinition[];
  /** Effect definitions by `Name`, in entity-schema form or already normalised. */
  effects?: readonly unknown[];
  /**
   * Looks up an effect by `Name` that is not in `effects`, in entity-schema form or normalised.
   * It is normalised and registered on first use, so an effect this runtime cannot express only
   * throws when something applies it.
   */
  resolveEffect?: (name: string) => unknown;
  /** The controller's `OwnedTags`: one grant of a generated Infinite effect applied at t = 0 (§9.7). */
  ownedTags?: readonly string[];
}

/** Name of the generated effect holding the owned tags; not a legal entity name. */
export const OWNED_TAGS_EFFECT = '<OwnedTags>';

interface Instance {
  handle: EffectHandle;
  def: EffectDefinition;
  state: 'queued' | 'active' | 'ended';
  start: number;
  expireAt?: number;
  /** A HasDuration instance's duration, evaluated when it was applied; its clock starts when it starts. */
  duration?: number;
  /** Scheduled executions done (an execution on application is not counted here). */
  ticks: number;
  /**
   * The definition's modifiers on attributes this controller registers (the others are skipped,
   * §9.1), with `Snapshot: true` magnitudes captured at application, also for a queued instance (§9.4.2).
   */
  modifiers: readonly EffectModifier[];
}

/**
 * One Gameplay Controller, headless and deterministic.
 *
 * Time is seconds passed in by the host. Every timed event is scheduled by its due time, so the
 * results do not depend on the update step. A host that applies effects or removes instances at
 * time `t` calls `advanceUntil(t)`, then applies, then removes, then `flush()`: that is the §9.3
 * order within one instant (applications, explicit removals, executions, expiries).
 */
export class GameplayController {
  private readonly attributes: Attributes;
  private readonly tags = new TagContainer();
  private readonly registry = new Map<string, EffectDefinition>();
  private readonly instances = new Map<EffectHandle, Instance>();
  /** Active instances in the order they became active. */
  private active: Instance[] = [];
  private readonly queues = new Map<string, Instance[]>();
  private readonly log: EffectEvent[] = [];
  private nextHandle = 1;
  private now = 0;
  private readonly resolveEffect?: (name: string) => unknown;

  constructor(options: ControllerOptions) {
    this.attributes = new Attributes(options.attributes);
    this.resolveEffect = options.resolveEffect;
    for (const raw of options.effects ?? []) this.register(raw);
    if (options.ownedTags?.length)
      this.applyEffect({
        name: OWNED_TAGS_EFFECT, durationPolicy: 'Infinite', modifiers: [], grantedTags: [...options.ownedTags],
        requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel', priority: 0,
      });
  }

  // ------------------------------------------------------------------ clock
  get time(): number {
    return this.now;
  }

  /** Processes every event due strictly before `t` (not the same instant), then sets the clock to `t`. */
  advanceUntil(t: number): void {
    if (!Number.isFinite(t) || (t < this.now && !sameInstant(t, this.now)))
      throw new Error(`advanceUntil(${t}): time cannot go back from ${this.now}`);
    this.process((due) => due < t && !sameInstant(due, t));
    this.now = Math.max(this.now, t);
  }

  /** Processes every event due at or before the current time. */
  flush(): void {
    this.process((due) => due <= this.now || sameInstant(due, this.now));
  }

  /** `advanceUntil(time + dt)` then `flush()`. */
  advance(dt: number): void {
    if (!(dt >= 0)) throw new Error(`advance(${dt}): dt must be >= 0`);
    this.advanceUntil(this.now + dt);
    this.flush();
  }

  // -------------------------------------------------------------- effects
  /** Applies an effect, by registered `Name` or as a definition, at the current time (§9.1, §9.6). */
  applyEffect(effect: string | EffectDefinition): ApplyResult {
    const def = this.definition(effect);
    const now = this.now;

    // Application tag tests (§9.1), for every policy; a failed application changes nothing.
    if (!def.requiredTags.every((t) => this.tags.matches(t)) || def.blockedTags.some((t) => this.tags.matches(t)))
      return this.reject(def, now);

    // Test 3 (§9.1): every magnitude that is evaluated at application, and a HasDuration
    // `Duration`, must evaluate. Modifiers on attributes this controller lacks are skipped first.
    const evaluated = this.evaluateApplication(def);
    if (!evaluated) return this.reject(def, now);
    const { modifiers, duration } = evaluated;

    if (def.durationPolicy === 'Instant') {
      // Every magnitude is evaluated before the write starts (§9.4.2: at the execution).
      this.attributes.write(modifiers.map((m) => this.resolve(m)));
      this.emit('applied', def.name, now, null);
      return { outcome: 'applied', handle: null };
    }

    const running = this.active.filter((i) => i.def.name === def.name);
    const queue = this.queue(def.name);
    if (def.executionPolicy === 'RunInMerge' && running.length) {
      // One logical instance: only the end time moves, to the later of the two (§9.6).
      const inst = running[0]!;
      if (inst.expireAt !== undefined) {
        if (def.durationPolicy === 'Infinite') inst.expireAt = undefined;
        else inst.expireAt = Math.max(inst.expireAt, now + duration!);
      }
      this.emit('merged', def.name, now, inst.handle);
      return { outcome: 'merged', handle: inst.handle };
    }
    if (def.maxInstances !== undefined && running.length + queue.length >= def.maxInstances)
      return this.reject(def, now);

    const inst: Instance = { handle: this.nextHandle++, def, state: 'queued', start: now, ticks: 0, duration, modifiers };
    this.instances.set(inst.handle, inst);
    if (def.executionPolicy === 'RunInSequence' && running.length) {
      queue.push(inst);
      this.emit('queued', def.name, now, inst.handle);
      return { outcome: 'queued', handle: inst.handle };
    }
    this.start(inst, now);
    return { outcome: 'applied', handle: inst.handle };
  }

  /** Removes an instance explicitly (§9.3 rule 6). Returns false when there is nothing to remove. */
  removeEffect(handle: EffectHandle): boolean {
    const inst = this.instances.get(handle);
    if (!inst || inst.state === 'ended') return false;
    if (inst.state === 'active') {
      this.end(inst, 'removed', this.now);
      return true;
    }
    const queue = this.queue(inst.def.name);
    queue.splice(queue.indexOf(inst), 1);
    inst.state = 'ended';
    this.emit('removed', inst.def.name, this.now, handle);
    return true;
  }

  // ---------------------------------------------------------------- reads
  get attributeNames(): readonly string[] {
    return this.attributes.names;
  }

  currentValue(attribute: string): number {
    return this.attributes.current(attribute);
  }

  baseValue(attribute: string): number {
    return this.attributes.base(attribute);
  }

  /** `ExplicitTagCounts` of one tag (§7.2). */
  tagCount(tag: string): number {
    return this.tags.count(tag);
  }

  /** `AllTagCounts` of one tag: its own grants and those of its descendants (§7.2). */
  allTagCount(tag: string): number {
    return this.tags.allCount(tag);
  }

  /** Every held tag with its explicit count. */
  explicitTags(): Map<string, number> {
    return this.tags.explicitCounts();
  }

  /** Active effect instances, in the order they became active. */
  activeEffects(): { handle: EffectHandle; effect: string }[] {
    return this.active.map((i) => ({ handle: i.handle, effect: i.def.name }));
  }

  /** Periodic executions of every instance of an effect, including executions on application, due at or before `until`. */
  executions(effect: string, until = Infinity): number {
    return this.log.filter((e) => e.event === 'executed' && e.effect === effect &&
      (e.at <= until || sameInstant(e.at, until))).length;
  }

  /** Every effect event so far, in the order processed. */
  get events(): readonly EffectEvent[] {
    return this.log;
  }

  /**
   * The §8.3 cost check for an Instant cost effect: its modifiers applied to each Base Value in
   * authored order, without clamping, leave it at or above the attribute's resolved `Min` (0 when none).
   * A cost that cannot be worked out is not affordable: a modifier on an attribute this controller
   * does not register, or a magnitude whose backing attribute it does not register, answers `false`.
   * Unlike an ordinary application (§9.1), such a modifier is not skipped.
   */
  canAfford(cost: string | EffectDefinition): boolean {
    const def = this.definition(cost);
    if (def.durationPolicy !== 'Instant') throw new Error(`cost effect ${JSON.stringify(def.name)} is not Instant (§8.3)`);
    const scratch = new Map<string, number>();
    for (const m of def.modifiers) {
      if (!this.attributes.has(m.attribute)) return false;
      if (typeof m.magnitude !== 'number' && !this.attributes.has(m.magnitude.backingAttribute)) return false;
    }
    // Magnitudes are evaluated as they would be on application (§8.3, §9.4.2).
    for (const m of def.modifiers.map((x) => this.resolve(x))) {
      let v = scratch.get(m.attribute) ?? this.attributes.base(m.attribute);
      if (m.operation === 'Add' || m.operation === 'AddPost') v += m.magnitude;
      else if (m.operation === 'Multiply') v *= 1 + m.magnitude;
      else v = m.magnitude;
      scratch.set(m.attribute, v);
    }
    for (const [attribute, v] of scratch) if (v < (this.attributes.min(attribute) ?? 0)) return false;
    return true;
  }

  // ------------------------------------------------------------ internals
  private start(inst: Instance, now: number): void {
    const def = inst.def;
    // A periodic effect's Add, AddPost and Override are written on executions; only its
    // Multiply stays a Current-Value modifier (§5.2, §9.3 rule 5). Added first: it throws on a
    // live-magnitude cycle before anything else changes.
    const cv = def.period ? inst.modifiers.filter((m) => m.operation === 'Multiply') : inst.modifiers;
    this.attributes.addModifiers(inst.handle, cv, def.priority);
    inst.state = 'active';
    inst.start = now;
    if (def.durationPolicy === 'HasDuration') inst.expireAt = now + inst.duration!;
    this.active.push(inst);
    for (const t of def.grantedTags) this.tags.add(t);
    this.emit('applied', def.name, now, inst.handle);
    if (def.period?.executeOnApplication) this.execute(inst, now);
  }

  private execute(inst: Instance, at: number): void {
    // A live magnitude is evaluated at each execution (§9.4.2), all before the write starts.
    this.attributes.write(periodicWrites(inst.modifiers).map((m) => this.resolve(m)));
    this.emit('executed', inst.def.name, at, inst.handle);
  }

  /** When the next scheduled execution is due: `start + n × period`, put on the expiry when it is the same instant. */
  private nextExecution(inst: Instance): number | undefined {
    if (!inst.def.period) return undefined;
    const due = inst.start + (inst.ticks + 1) * inst.def.period.period;
    return inst.expireAt !== undefined && sameInstant(due, inst.expireAt) ? inst.expireAt : due;
  }

  /** Runs due events in §9.3 order: by due time; at one instant executions, then expiries, each in activation order. */
  private process(isDue: (due: number) => boolean): void {
    for (;;) {
      let first = Infinity;
      for (const i of this.active) first = Math.min(first, this.nextExecution(i) ?? Infinity, i.expireAt ?? Infinity);
      if (first === Infinity || !isDue(first)) return;
      const ticking = this.active.find((i) => {
        const due = this.nextExecution(i);
        return due !== undefined && sameInstant(due, first);
      });
      if (ticking) {
        const due = this.nextExecution(ticking)!;
        ticking.ticks++;
        this.execute(ticking, due);
        continue;
      }
      const expiring = this.active.find((i) => i.expireAt !== undefined && sameInstant(i.expireAt, first))!;
      this.end(expiring, 'expired', expiring.expireAt!);
    }
  }

  private end(inst: Instance, kind: 'expired' | 'removed', at: number): void {
    inst.state = 'ended';
    this.active = this.active.filter((i) => i !== inst);
    this.attributes.removeModifiers(inst.handle);
    for (const t of inst.def.grantedTags) this.tags.remove(t);
    this.emit(kind, inst.def.name, at, inst.handle);
    // RunInSequence: the next queued application starts the instant this one ends.
    const next = this.queue(inst.def.name).shift();
    if (next) this.start(next, at);
  }

  private reject(def: EffectDefinition, now: number): ApplyResult {
    this.emit('rejected', def.name, now, null);
    return { outcome: 'rejected', handle: null };
  }

  private queue(name: string): Instance[] {
    let q = this.queues.get(name);
    if (!q) this.queues.set(name, (q = []));
    return q;
  }

  private emit(event: EffectEventKind, effect: string, at: number, handle: EffectHandle | null): void {
    this.log.push({ event, effect, at, handle });
  }

  /** A modifier with its magnitude evaluated now, against this controller (§9.4.2). */
  private resolve(m: EffectModifier): ResolvedModifier {
    if (typeof m.magnitude === 'number') return m as ResolvedModifier;
    return { ...m, magnitude: evaluateAttributeBased(m.magnitude, this.attributes.current(m.magnitude.backingAttribute)) };
  }

  private register(raw: unknown): EffectDefinition {
    const def = isNormalized(raw) ? raw : normalizeEffect(raw);
    if (this.registry.has(def.name)) throw new Error(`effect ${JSON.stringify(def.name)} is registered twice`);
    this.registry.set(def.name, def);
    return def;
  }

  /** Modifiers whose target attribute this controller registers; the others are skipped (§9.1). */
  private applicable(modifiers: readonly EffectModifier[]): EffectModifier[] {
    return modifiers.filter((m) => this.attributes.has(m.attribute));
  }

  /**
   * What one application evaluates when it is made (§9.4.2), also for an instance that then waits
   * in a RunInSequence queue: the applicable modifiers with `Snapshot: true` magnitudes captured,
   * and a HasDuration effect's `Duration`. Null when test 3 of §9.1 fails: a magnitude reads an
   * attribute this controller does not register, or the duration is not finite and above zero.
   */
  private evaluateApplication(def: EffectDefinition): { modifiers: EffectModifier[]; duration?: number } | null {
    const modifiers: EffectModifier[] = [];
    for (const m of this.applicable(def.modifiers)) {
      if (typeof m.magnitude === 'number') modifiers.push(m);
      else if (!this.attributes.has(m.magnitude.backingAttribute)) return null;
      else modifiers.push(m.magnitude.snapshot && def.durationPolicy !== 'Instant' ? this.resolve(m) : m);
    }
    if (def.durationPolicy !== 'HasDuration') return { modifiers };
    const d = def.duration!;
    if (typeof d === 'number') return { modifiers, duration: d };
    if (!this.attributes.has(d.backingAttribute)) return null;
    const duration = evaluateAttributeBased(d, this.attributes.current(d.backingAttribute));
    return Number.isFinite(duration) && duration > 0 ? { modifiers, duration } : null;
  }

  private definition(effect: string | EffectDefinition): EffectDefinition {
    if (typeof effect !== 'string') return effect;
    const known = this.registry.get(effect);
    if (known) return known;
    const raw = this.resolveEffect?.(effect);
    if (raw === undefined || raw === null) throw new Error(`unknown effect ${JSON.stringify(effect)}`);
    const def = this.register(raw);
    if (def.name !== effect) {
      this.registry.delete(def.name);
      throw new Error(`resolveEffect(${JSON.stringify(effect)}) returned effect ${JSON.stringify(def.name)}`);
    }
    return def;
  }
}

/** A periodic execution writes Add, AddPost and Override, never Multiply (§5.2). */
function periodicWrites<M extends EffectModifier>(modifiers: readonly M[]): M[] {
  return modifiers.filter((m) => m.operation !== 'Multiply');
}

function isNormalized(v: unknown): v is EffectDefinition {
  return typeof v === 'object' && v !== null && 'durationPolicy' in v && 'name' in v;
}
