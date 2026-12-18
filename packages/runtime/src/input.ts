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

/**
 * Resolves raw device inputs to Actions through the game's Action Sets and PC mappings.
 *
 * Not implemented: input modifiers on Digital actions (§11.6), chord bindings (a Digital action is
 * nonzero when ANY bound input is), binding `Priority`, input buffering (§11.7), `ConsumeInput`
 * between actions, rebinding (§11.8), more than one local player (§11.9), `OnTap`/`OnDoubleTap`
 * (never triggered; `createWorld` rejects grants bound to them).
 */
export class InputRouter {
  readonly actions = new Map<string, ActionDefinition>();
  readonly sets: ActionSetDefinition[] = [];
  /** Action set name -> action name -> the raw input names bound to it (Inputs and CompositeInputs). */
  private readonly bindings = new Map<string, Map<string, string[]>>();
  /** Raw values as the router has processed them (lags RawInput until the next advance). */
  private readonly raw = new Map<string, number>();
  /** Actions currently nonzero, as last evaluated. */
  private readonly held = new Set<string>();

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
      const perSet = this.bindings.get(entity.ActionSet) ?? new Map<string, string[]>();
      this.bindings.set(entity.ActionSet, perSet);
      for (const b of entity.Bindings ?? []) {
        const inputs = perSet.get(b.Action) ?? [];
        for (const i of b.Inputs ?? []) inputs.push(i.Input);
        for (const c of Object.values(b.CompositeInputs ?? {}) as { Input: string }[]) inputs.push(c.Input);
        perSet.set(b.Action, inputs);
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
   * The set an action triggers through (rule 3): the highest-priority active set listing it. Equal
   * priorities: the first declared (the spec is silent).
   */
  private winningSet(action: string, active: ActionSetDefinition[]): ActionSetDefinition | undefined {
    let best: ActionSetDefinition | undefined;
    for (const s of active) if (s.actions.includes(action) && (!best || s.priority > best.priority)) best = s;
    return best;
  }

  private value(action: string, active: ActionSetDefinition[]): boolean {
    const set = this.winningSet(action, active);
    const inputs = set ? this.bindings.get(set.name)?.get(action) : undefined;
    return !!inputs?.some((i) => (this.raw.get(i) ?? 0) !== 0);
  }

  /** The actions this router knows of whose trigger it never fires. */
  static readonly UNSUPPORTED: readonly TriggerBehavior[] = ['OnTap', 'OnDoubleTap'];

  /** Re-evaluates every action; emits held changes and OnPressed/OnReleased triggers, in action declaration order. */
  private evaluate(active: ActionSetDefinition[], emit: (edge: ActionEdge) => void): void {
    for (const a of this.actions.values()) {
      const now = this.value(a.name, active);
      if (now === this.held.has(a.name)) continue;
      if (now) this.held.add(a.name);
      else this.held.delete(a.name);
      emit({ kind: 'held', action: a.name, held: now });
      if ((now && a.trigger === 'OnPressed') || (!now && a.trigger === 'OnReleased')) emit({ kind: 'trigger', action: a.name });
    }
  }

  /**
   * Processes the raw changes recorded since the last call, in call order, emitting each edge as it
   * happens, then emits one
   * `WhileHeld` trigger per held action. Values are also re-evaluated once before the changes, so
   * an action whose set turns on or off while its input is held presses or releases (spec silent).
   * `activeSets` is called again after each change, as triggers may change the owner's tags.
   */
  process(
    changes: readonly (readonly [string, number])[],
    activeSets: () => ActionSetDefinition[],
    emit: (edge: ActionEdge) => void,
  ): void {
    this.evaluate(activeSets(), emit);
    for (const [input, value] of changes) {
      if (value === 0) this.raw.delete(input);
      else this.raw.set(input, value);
      this.evaluate(activeSets(), emit);
    }
    for (const a of this.actions.values()) {
      if (a.trigger === 'WhileHeld' && this.held.has(a.name)) emit({ kind: 'trigger', action: a.name });
    }
  }
}
