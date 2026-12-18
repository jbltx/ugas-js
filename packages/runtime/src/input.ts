import type { Game } from './game.ts';

export interface MoveKeys {
  up: string;
  down: string;
  left: string;
  right: string;
}

const WASD: MoveKeys = { up: 'Key.W', down: 'Key.S', left: 'Key.A', right: 'Key.D' };

/** Move keys from the game's PC input_mapping (CompositeInputs of the `Move` binding), else WASD. */
export function moveKeys(game: Game): MoveKeys {
  for (const { entity } of game.entities) {
    if (!String(entity.$schema).endsWith('/input_mapping.json') || entity.Platform !== 'PC') continue;
    const c = (entity.Bindings ?? []).find((b: any) => b.Action === 'Move')?.CompositeInputs;
    if (c?.Up && c.Down && c.Left && c.Right) {
      return { up: c.Up.Input, down: c.Down.Input, left: c.Left.Input, right: c.Right.Input };
    }
  }
  return WASD;
}

/** Seam 2: raw input values by name ('Key.W' -> 1). */
export class RawInput {
  readonly values = new Map<string, number>();

  set(input: string, value: number): void {
    if (value === 0) this.values.delete(input);
    else this.values.set(input, value);
  }

  get(input: string): number {
    return this.values.get(input) ?? 0;
  }

  /** The Axis2D `Move` value [x, y], normalised when longer than 1. */
  move(keys: MoveKeys): [number, number] {
    const x = this.get(keys.right) - this.get(keys.left);
    const y = this.get(keys.up) - this.get(keys.down);
    const len = Math.hypot(x, y);
    return len > 1 ? [x / len, y / len] : [x, y];
  }
}

// ------------------------------------------------------------------ actions (§11.2, §11.3, §11.5)

export type TriggerBehavior = 'OnPressed' | 'OnReleased' | 'WhileHeld' | 'OnTap' | 'OnDoubleTap';

export interface ActionDefinition {
  name: string;
  valueType: string;
  trigger: TriggerBehavior;
}

export interface ActionSetDefinition {
  name: string;
  actions: string[];
  priority: number;
  exclusive: boolean;
  requiredTags: string[];
  blockedTags: string[];
}

/** A trigger or held-state change of one action, in the order the router produced it. */
export type ActionEdge =
  | { kind: 'trigger'; action: string }
  | { kind: 'held'; action: string; held: boolean };

/** One binding of an Action (§11.5). A chord is on when all its inputs are, any other binding when one is. */
interface Binding { inputs: string[]; chord: boolean }

/**
 * Resolves raw device inputs to Actions through the game's Action Sets and PC mappings, following
 * §11.10: input changes are processed in call order, every edge triggers, several bindings of an
 * Action are alternatives and several `Inputs` of one Digital binding are a chord.
 *
 * Not implemented: input modifiers on Digital actions (§11.6), binding `Priority`, input
 * buffering (§11.7), `ConsumeInput` between actions, rebinding (§11.8), more than one local player
 * (§11.9), `OnTap`/`OnDoubleTap` (never triggered; `createWorld` rejects grants bound to them).
 */
export class InputRouter {
  readonly actions = new Map<string, ActionDefinition>();
  readonly sets: ActionSetDefinition[] = [];
  /** Action set name -> action name -> its bindings, from every mapping that applies (§11.5). */
  private readonly bindings = new Map<string, Map<string, Binding[]>>();
  /** Raw values as the router has processed them (lags RawInput until the next advance). */
  private readonly raw = new Map<string, number>();
  /** Actions currently on. */
  private readonly held = new Set<string>();
  /**
   * Actions whose input was held when a set made them available (§11.10 rule 5): they stay off
   * until their bindings are all off, then the next press turns them on.
   */
  private readonly latched = new Set<string>();
  /** Names of the active sets as last seen, to tell a set change from an input change. */
  private lastSets: string | undefined;

  constructor(game: Game) {
    for (const a of Object.values(game.byType.input_action ?? {})) {
      this.actions.set(a.Name, { name: a.Name, valueType: a.ValueType, trigger: a.TriggerBehavior ?? 'OnPressed' });
    }
    for (const s of Object.values(game.byType.input_action_set ?? {})) {
      this.sets.push({
        name: s.Name, actions: [...(s.Actions ?? [])], priority: s.Priority ?? 0, exclusive: s.Exclusive === true,
        requiredTags: s.ActivationTags?.RequiredTags ?? [], blockedTags: s.ActivationTags?.BlockedTags ?? [],
      });
    }
    for (const { entity } of game.entities) {
      // Platform filtering (§11.5): PC mappings, and mappings with no Platform (they apply everywhere).
      if (!String(entity.$schema).endsWith('/input_mapping.json')) continue;
      if (entity.Platform !== undefined && entity.Platform !== 'PC') continue;
      const perSet = this.bindings.get(entity.ActionSet) ?? new Map<string, Binding[]>();
      this.bindings.set(entity.ActionSet, perSet);
      for (const b of entity.Bindings ?? []) {
        const list = perSet.get(b.Action) ?? [];
        // §11.5, §11.10 rule 2: the `Inputs` of a Digital binding are a chord. For an axis Action they
        // are components, and a composite's slots are directions: either is on when one input is.
        const digital = this.actions.get(b.Action)?.valueType === 'Digital';
        const inputs = (b.Inputs ?? []).map((i: { Input: string }) => i.Input);
        if (inputs.length) list.push({ inputs, chord: digital });
        const composite = (Object.values(b.CompositeInputs ?? {}) as { Input: string }[]).map((c) => c.Input);
        if (composite.length) list.push({ inputs: composite, chord: false });
        perSet.set(b.Action, list);
      }
    }
  }

  /** The active sets (§11.3 rules 1, 2, 4), in declaration order, given the owner's tag test. */
  activeSets(hasTag: (tag: string) => boolean): ActionSetDefinition[] {
    const on = this.sets.filter((s) => s.requiredTags.every(hasTag) && !s.blockedTags.some(hasTag));
    // Rule 4: an active Exclusive set turns off every non-exclusive set at the same or lower priority.
    return on.filter((s) => s.exclusive || !on.some((x) => x.exclusive && x.priority >= s.priority));
  }

  /**
   * The set an action triggers through (§11.3 rule 3): the highest-priority active set listing it.
   * Equal priorities: the set whose `Name` comes first in ordinal string order (§11.10 rule 7).
   */
  private winningSet(action: string, active: ActionSetDefinition[]): ActionSetDefinition | undefined {
    let best: ActionSetDefinition | undefined;
    for (const s of active) {
      if (!s.actions.includes(action)) continue;
      if (!best || s.priority > best.priority || (s.priority === best.priority && s.name < best.name)) best = s;
    }
    return best;
  }

  /** Whether the bindings make the action on (§11.10 rule 2), ignoring a latch. */
  private value(action: string, active: ActionSetDefinition[]): boolean {
    const set = this.winningSet(action, active);
    const list = set ? this.bindings.get(set.name)?.get(action) : undefined;
    const on = (i: string) => (this.raw.get(i) ?? 0) !== 0;
    return !!list?.some((b) => (b.chord ? b.inputs.every(on) : b.inputs.some(on)));
  }

  /** The actions this router knows of whose trigger it never fires. */
  static readonly UNSUPPORTED: readonly TriggerBehavior[] = ['OnTap', 'OnDoubleTap'];

  /**
   * Re-evaluates every action, in action declaration order. `byInput`: after an input call, whose
   * edges trigger (rule 3). Otherwise after a change of the active sets: an action that would turn
   * on is latched off (rule 5), and one that turns off emits its held change only (rule 6).
   * `turnedOn` collects the actions that turned on.
   */
  private evaluate(active: ActionSetDefinition[], byInput: boolean, emit: (edge: ActionEdge) => void, turnedOn: Set<string>): void {
    for (const a of this.actions.values()) {
      const bound = this.value(a.name, active);
      if (!bound) this.latched.delete(a.name);
      const was = this.held.has(a.name);
      if (bound && !was && (!byInput || this.latched.has(a.name))) {
        this.latched.add(a.name);
        continue;
      }
      if (bound === was) continue;
      if (bound) this.held.add(a.name);
      else this.held.delete(a.name);
      emit({ kind: 'held', action: a.name, held: bound });
      if (bound) turnedOn.add(a.name);
      if (!byInput) continue;
      if (bound && (a.trigger === 'OnPressed' || a.trigger === 'WhileHeld')) emit({ kind: 'trigger', action: a.name });
      if (!bound && a.trigger === 'OnReleased') emit({ kind: 'trigger', action: a.name });
    }
  }

  /** Applies a change of the active sets, if any, since the router last looked. */
  private settleSets(active: ActionSetDefinition[], emit: (edge: ActionEdge) => void, turnedOn: Set<string>): void {
    const key = active.map((s) => s.name).join('\n');
    if (key === this.lastSets) return;
    this.lastSets = key;
    this.evaluate(active, false, emit, turnedOn);
  }

  /**
   * One update: processes the raw changes recorded since the last call, in call order, emitting
   * each edge as it happens (§11.10 rules 1 to 3), then one `WhileHeld` trigger per action still on
   * that did not turn on during this update (rule 4). Before each change and at the end, a change
   * of the active sets is applied first (rules 5, 6): `activeSets` is called each time, as triggers
   * may change the owner's tags.
   */
  process(
    changes: readonly (readonly [string, number])[],
    activeSets: () => ActionSetDefinition[],
    emit: (edge: ActionEdge) => void,
  ): void {
    const turnedOn = new Set<string>();
    this.settleSets(activeSets(), emit, turnedOn);
    for (const [input, value] of changes) {
      if (value === 0) this.raw.delete(input);
      else this.raw.set(input, value);
      const active = activeSets();
      this.settleSets(active, emit, turnedOn);
      this.evaluate(active, true, emit, turnedOn);
    }
    this.settleSets(activeSets(), emit, turnedOn);
    for (const a of this.actions.values()) {
      if (a.trigger === 'WhileHeld' && this.held.has(a.name) && !turnedOn.has(a.name)) emit({ kind: 'trigger', action: a.name });
    }
  }
}
