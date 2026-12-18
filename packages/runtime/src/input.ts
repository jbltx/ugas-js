import type { Game } from './game.ts';

export interface MoveKeys {
  up: string;
  down: string;
  left: string;
  right: string;
}

const WASD: MoveKeys = { up: 'Key.W', down: 'Key.S', left: 'Key.A', right: 'Key.D' };

/** The runtime's platform (§11.5). */
const PLATFORM = 'PC';

/**
 * The game's input mappings, grouped by (`ActionSet`, `Platform`) pair; a mapping with no `Platform`
 * has the pair key `undefined`. A game has at most one mapping per pair: a repeated pair is an
 * authoring error and none of its mappings apply. Sets in order of their first mapping.
 */
function mappingPairs(game: Game): Map<string, Map<string | undefined, any[]>> {
  const pairs = new Map<string, Map<string | undefined, any[]>>();
  for (const { entity } of game.entities) {
    if (!String(entity.$schema).endsWith('/input_mapping.json')) continue;
    const perSet = pairs.get(entity.ActionSet) ?? new Map<string | undefined, any[]>();
    pairs.set(entity.ActionSet, perSet);
    const platform = entity.Platform as string | undefined;
    perSet.set(platform, [...(perSet.get(platform) ?? []), entity]);
  }
  return pairs;
}

/** Move keys from the game's PC input_mapping (CompositeInputs of the `Move` binding), else WASD. */
export function moveKeys(game: Game): MoveKeys {
  for (const perSet of mappingPairs(game).values()) {
    const mappings = perSet.get(PLATFORM) ?? [];
    if (mappings.length !== 1) continue;
    const entity = mappings[0];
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
  /** `ConsumeInput` (§11.2), default true. */
  consume?: boolean;
  /** `TapThreshold` in seconds (schema default 0.2): the longest press an `OnTap` counts. */
  tapThreshold?: number;
}

export interface ActionSetDefinition {
  name: string;
  actions: string[];
  priority: number;
  exclusive: boolean;
  requiredTags: string[];
  blockedTags: string[];
  /** `InputBuffer` (§11.7), present when `Enabled`: window in seconds and maximum entries. */
  buffer?: { window: number; max: number };
}

/** A trigger or held-state change of one action, in the order the router produced it. */
export type ActionEdge =
  | { kind: 'trigger'; action: string; set?: string; byInput?: boolean }
  | { kind: 'held'; action: string; held: boolean };

/** A scalar step of a one-component binding's modifier pipeline (§11.6). */
type Step = (v: number) => number;

/**
 * One binding of an Action (§11.5). A chord is on when all its inputs are, any other binding when one
 * is. `steps`: the modifier pipeline each input value of a Digital or Axis1D binding goes through
 * (§11.6). `hold`: its `HoldThreshold` in seconds.
 */
interface Binding {
  inputs: string[]; chord: boolean; priority: number; order: number; steps: Step[]; hold?: number;
  /** An Axis2D or Axis3D binding: its raw vector from the inputs, and its modifier pipeline (§11.5, §11.6). */
  vector?: { read: (get: (input: string) => number) => number[]; steps: VectorStep[] };
}

/** A step of an Axis2D or Axis3D binding's modifier pipeline (§11.6), on a vector of 2 or 3 components. */
type VectorStep = (v: number[]) => number[];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Catalogued inputs that report a 2D vector (§11.4); the runtime reads their `.X` and `.Y` inputs. */
const VECTOR_INPUTS = new Set(['Mouse.Axis', 'Gamepad.LeftStick', 'Gamepad.RightStick']);

/** Scales `v` to length `len`; the zero vector stays zero. */
const toLength = (v: number[], len: number) => {
  const m = Math.hypot(...v);
  return m === 0 ? v.map(() => 0) : v.map((c) => (c / m) * len);
};

/**
 * A modifier as a step on the vector of an Axis2D (`dims` 2) or Axis3D (`dims` 3) binding (§11.6),
 * with the §11.6 parameter defaults; the components a parameter does not name are kept. A string
 * instead for what §11.6 does not define on a vector, or this runtime does not implement there: the
 * reason it is refused.
 */
export function vectorModifierStep(m: { Name: string; Type: string; Params?: Record<string, any> }, dims: 2 | 3): VectorStep | string {
  const p = m.Params ?? {};
  switch (m.Type) {
    case 'DeadZone': {
      const inner = p.InnerThreshold ?? 0, outer = p.OuterThreshold ?? 1;
      if ((p.DeadZoneShape ?? 'Axial') === 'Axial') {
        const s = modifierStep(m)!;
        return (v) => v.map(s);
      }
      // Radial: on the magnitude of the 2D vector; below inner gives zero, above outer length 1.
      if (dims !== 2) return 'a Radial DeadZone is defined on a 2D vector only (§11.6)';
      return (v) => {
        const len = Math.hypot(...v);
        return len < inner ? v.map(() => 0) : len > outer ? toLength(v, 1) : v;
      };
    }
    case 'Sensitivity': {
      const k = p.Multiplier ?? 1;
      if (dims === 3 && (p.MultiplierX !== undefined || p.MultiplierY !== undefined)) {
        return 'MultiplierX and MultiplierY are defined for 2D actions only (§11.6)';
      }
      const ks = [p.MultiplierX ?? k, p.MultiplierY ?? k, k];
      return (v) => v.map((c, i) => c * ks[i]);
    }
    case 'ResponseCurve': {
      const type = p.CurveType ?? 'Linear';
      // A curve that changes nothing needs no answer to "per component or on the magnitude".
      const identity = type === 'Linear' || (type === 'Exponential' && (p.Exponent ?? 1) === 1)
        || (type === 'Custom' && !(p.CurvePoints ?? []).length);
      if (identity) return (v) => v;
      if (type === 'SCurve') return 'a ResponseCurve SCurve has no formula (§11.6)';
      return `a ${type} ResponseCurve on a vector is not defined per component or on the magnitude (§11.6)`;
    }
    case 'AxisInvert': return (v) => v.map((c, i) => ((i === 0 && p.InvertX) || (i === 1 && p.InvertY) ? -c : c));
    case 'AxisScale': {
      const s = [p.ScaleX ?? 1, p.ScaleY ?? 1, p.ScaleZ ?? 1];
      return (v) => v.map((c, i) => c * s[i]);
    }
    case 'AxisSwizzle': {
      const order = String(p.SwizzleOrder ?? 'XYZ');
      if ([...order].sort().join('') !== 'XYZ') return `SwizzleOrder "${order}" is not an order of X, Y and Z`;
      const from = [...order].map((c) => 'XYZ'.indexOf(c));
      // out[i] = in[from[i]] and its inverse agree only when the order swaps at most one pair.
      if (from.some((f, i) => from[f] !== i)) return `SwizzleOrder "${order}": §11.6 does not say whether it names sources or destinations`;
      // The value is padded with zeros to three components, then cut back (§11.6 "One-Component Values").
      return (v) => from.slice(0, dims).map((f) => v[f] ?? 0);
    }
    case 'RadialScaling': {
      const r = p.MaxRadius ?? 1;
      return (v) => (Math.hypot(...v) > r ? toLength(v, r) : v);
    }
    case 'Normalize': return (v) => toLength(v, 1);
    case 'TriggerThreshold': return 'a TriggerThreshold on a vector is not defined (§11.6)';
    case 'Clamp':
      if (p.Min === undefined && p.Max === undefined) return (v) => v;
      return 'a Clamp on a vector is not defined per component or on the magnitude (§11.6)';
  }
  return `${m.Type} is not implemented`;
}

/**
 * A modifier as a scalar step (§11.6 "One-Component Values"), for the value of a Digital or Axis1D
 * binding, with the §11.6 parameter defaults. Undefined
 * for a modifier this runtime does not implement there: `Custom`, and a `ResponseCurve` of type `SCurve`.
 */
export function modifierStep(m: { Name: string; Type: string; Params?: Record<string, any> }): Step | undefined {
  const p = m.Params ?? {};
  switch (m.Type) {
    case 'DeadZone': {
      const inner = p.InnerThreshold ?? 0, outer = p.OuterThreshold ?? 1;
      return (v) => (Math.abs(v) < inner ? 0 : Math.abs(v) > outer ? Math.sign(v) : v);
    }
    case 'Sensitivity': return (v) => v * (p.Multiplier ?? 1);
    case 'ResponseCurve': {
      const type = p.CurveType ?? 'Linear';
      if (type === 'Linear') return (v) => v;
      if (type === 'Exponential') return (v) => Math.sign(v) * Math.abs(v) ** (p.Exponent ?? 1);
      if (type === 'Custom') {
        const pts = [...(p.CurvePoints ?? [])].sort((a: any, b: any) => a.In - b.In) as { In: number; Out: number }[];
        return (v) => {
          if (!pts.length) return v;
          if (v <= pts[0].In) return pts[0].Out;
          for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i];
            if (v <= b.In) return b.In === a.In ? b.Out : a.Out + ((v - a.In) / (b.In - a.In)) * (b.Out - a.Out);
          }
          return pts[pts.length - 1].Out;
        };
      }
      break;
    }
    case 'AxisInvert': return (v) => (p.InvertX ? -v : v);
    case 'AxisScale': return (v) => v * (p.ScaleX ?? 1);
    // The value is (v, 0, 0): X takes the component named first.
    case 'AxisSwizzle': return (v) => (String(p.SwizzleOrder ?? 'X')[0] === 'X' ? v : 0);
    case 'RadialScaling': { const r = p.MaxRadius ?? 1; return (v) => clamp(v, -r, r); }
    case 'Normalize': return (v) => Math.sign(v);
    case 'TriggerThreshold': return (v) => (Math.abs(v) > (p.PressThreshold ?? 0.5) ? 1 : 0);
    case 'Clamp': return (v) => clamp(v, p.Min ?? -Infinity, p.Max ?? Infinity);
  }
  return undefined;
}

/** A binding the runtime left out (compare refused grants, §4.3); its action never turns on through it. */
export interface RefusedBinding {
  readonly set: string;
  /** Absent when a whole mapping is refused (a repeated `ActionSet` and `Platform` pair). */
  readonly action?: string;
  /** The binding's first input, when it has one. */
  readonly input?: string;
  /** `not-implemented`: this runtime lacks a feature; `data-refused`: the data names something unknown. */
  readonly code: 'not-implemented' | 'data-refused';
  readonly reason: string;
}

/**
 * Resolves raw device inputs to Actions through the game's Action Sets and PC mappings, following
 * §11.10: input changes are processed in call order, every edge triggers, several bindings of an
 * Action are alternatives and several `Inputs` of one Digital binding are a chord.
 *
 * A Digital or Axis1D binding's `Modifiers` process each input value; the input counts as on when
 * the result is nonzero (§11.6, §11.10 rule 2). An on binding of a `ConsumeInput` action hides its
 * inputs from the bindings of other actions with a lower binding `Priority` (§11.2, §11.5). A binding
 * so hidden is off and stays off until its own value returns to zero; an action turned off by hiding
 * emits no `OnReleased` (§11.10 "A hidden Action"). A binding with `HoldThreshold` turns on at its
 * press time plus the threshold, if it stayed on and not hidden until then (§11.10 "Hold
 * thresholds"): the world calls `processHolds` at that exact instant (`nextHold`). A hold is
 * ordered like a wait that began at its press: it takes an ordering key when it starts, from the
 * `order` given at creation (the world's group sequence). A hold of a set that became active while
 * its input was held never starts: off until release (§11.10 rule 5). Buffering
 * (§11.7) is done by the world, from the set named on each trigger.
 *
 * Within a set, the bindings of the PC mapping come first, then those of the mapping with no
 * `Platform`, each in declaration order (§11.5). A repeated (`ActionSet`, `Platform`) pair gives no
 * bindings. A binding the router cannot honour (an unimplemented or unknown modifier) or a repeated
 * pair is left out and listed by `refusedBindings()`; the world is still created.
 *
 * An Axis2D or Axis3D binding carries a vector (§11.5 "Axis binding", "Composite binding"); its
 * `Modifiers` process the vector (`vectorModifierStep`) and it is on when a component is nonzero.
 * `OnTap` triggers on the release edge when it comes no later than `TapThreshold` after the action
 * turned on; an action turned off without a release (hiding, its set stopping) gives no tap.
 *
 * Not implemented: `OnDoubleTap` (its bindings are refused), rebinding (§11.8), more than one
 * local player (§11.9).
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
  /** Actions currently on -> the tick time they turned on, for `OnTap`. */
  private readonly onSince = new Map<string, number>();
  /**
   * Actions whose input was held when a set made them available (§11.10 rule 5): they stay off
   * until their bindings are all off, then the next press turns them on.
   */
  private readonly latched = new Set<string>();
  /** Bindings that have been hidden (§11.10 "A hidden Action"): off until their value is zero. */
  private readonly hiddenLatch = new Set<Binding>();
  /** Hold bindings whose value is on and not hidden -> the instant their hold completes and its ordering key. */
  private readonly holdDue = new Map<Binding, { due: number; key: number }>();
  /** Hold bindings held when their set became active (§11.10 rule 5): no hold until their value is zero. */
  private readonly holdLatch = new Set<Binding>();
  /** While a hold is processed: the key of the last hold that may complete at `now`. */
  private holdLimit = -Infinity;
  private readonly order: () => number;
  /** Bindings on after the last evaluation. */
  private onBindings = new Set<Binding>();
  /** The tick time of the last evaluation. */
  private now = 0;
  /** Names of the active sets as last seen, to tell a set change from an input change. */
  private lastSets: string | undefined;
  private readonly refused: RefusedBinding[] = [];
  /** Actions with a binding in a mapping that applies, refused or not. */
  private readonly declared = new Set<string>();

  /** `holdOrder`: ordering keys for holds (§10.7 "began waiting"); the world passes its group's sequence. */
  constructor(game: Game, holdOrder?: () => number) {
    let n = 0;
    this.order = holdOrder ?? (() => n++);
    for (const a of Object.values(game.byType.input_action ?? {})) {
      this.actions.set(a.Name, {
        name: a.Name, valueType: a.ValueType, trigger: a.TriggerBehavior ?? 'OnPressed', consume: a.ConsumeInput !== false,
        tapThreshold: a.TapThreshold ?? 0.2,
      });
    }
    for (const s of Object.values(game.byType.input_action_set ?? {})) {
      this.sets.push({
        name: s.Name, actions: [...(s.Actions ?? [])], priority: s.Priority ?? 0, exclusive: s.Exclusive === true,
        requiredTags: s.ActivationTags?.RequiredTags ?? [], blockedTags: s.ActivationTags?.BlockedTags ?? [],
        ...(s.InputBuffer?.Enabled === true && {
          buffer: { window: s.InputBuffer.BufferWindow ?? 0.15, max: s.InputBuffer.MaxBufferSize ?? 3 },
        }),
      });
    }
    const modifiers = game.byType.input_modifier ?? {};
    let order = 0;
    const applying: any[] = [];
    for (const [set, perSet] of mappingPairs(game)) {
      for (const [platform, mappings] of perSet) {
        if (mappings.length < 2) continue;
        const name = platform === undefined ? 'no Platform' : `Platform ${platform}`;
        this.refused.push({ set, code: 'data-refused', reason: `${mappings.length} mappings for set "${set}" with ${name}: none applies` });
      }
      // Platform filtering (§11.5): the PC mapping first, then the one with no Platform.
      for (const platform of [PLATFORM, undefined]) {
        const mappings = perSet.get(platform) ?? [];
        if (mappings.length === 1) applying.push(mappings[0]);
      }
    }
    for (const entity of applying) {
      const perSet = this.bindings.get(entity.ActionSet) ?? new Map<string, Binding[]>();
      this.bindings.set(entity.ActionSet, perSet);
      for (const b of entity.Bindings ?? []) {
        const list = perSet.get(b.Action) ?? [];
        // §11.5, §11.10 rule 2: the `Inputs` of a Digital binding are a chord. For an Axis1D Action,
        // or a composite of one, the binding is on when one input is. An Axis2D or Axis3D binding
        // composes a vector, on when a component is nonzero after its modifiers.
        const digital = this.actions.get(b.Action)?.valueType === 'Digital';
        const first = (b.Inputs?.[0] ?? Object.values(b.CompositeInputs ?? {})[0]) as { Input: string } | undefined;
        const refuse = (code: RefusedBinding['code'], reason: string) => {
          this.refused.push({ set: entity.ActionSet, action: b.Action, ...(first && { input: first.Input }), code, reason });
        };
        const valueType = this.actions.get(b.Action)?.valueType;
        const oneComponent = digital || valueType === 'Axis1D';
        const dims = valueType === 'Axis2D' ? 2 : valueType === 'Axis3D' ? 3 : undefined;
        perSet.set(b.Action, list);
        this.declared.add(b.Action);
        if (this.actions.get(b.Action)?.trigger === 'OnDoubleTap') {
          refuse('not-implemented', `action "${b.Action}": TriggerBehavior OnDoubleTap is not implemented (§11.2 does not say what the DoubleTapWindow measures)`);
          continue;
        }
        const steps: Step[] = [];
        const vsteps: VectorStep[] = [];
        let refusedHere = false;
        for (const n of oneComponent || dims ? (b.Modifiers ?? []) as string[] : []) {
          const m = modifiers[n] as any;
          if (!m) { refuse('data-refused', `unknown modifier "${n}"`); refusedHere = true; break; }
          if (dims) {
            const step = vectorModifierStep(m, dims);
            if (typeof step === 'string') { refuse('not-implemented', `modifier "${n}" on a ${valueType} binding: ${step}`); refusedHere = true; break; }
            vsteps.push(step);
            continue;
          }
          const step = modifierStep(m);
          if (!step) {
            refuse('not-implemented', `modifier "${n}": ${m.Type}${m.Type === 'ResponseCurve' ? ` ${m.Params?.CurveType}` : ''} is not implemented on a ${valueType} binding`);
            refusedHere = true;
            break;
          }
          steps.push(step);
        }
        if (refusedHere) continue;
        const priority = b.Priority ?? 0;
        const hold = typeof b.HoldThreshold === 'number' ? { hold: b.HoldThreshold as number } : {};
        let inputs: string[] = (b.Inputs ?? []).map((i: { Input: string }) => i.Input);
        const compositeSlots = b.CompositeInputs ?? {};
        let composite = (Object.values(compositeSlots) as { Input: string }[]).map((c) => c.Input);
        let vector: Binding['vector'];
        if (dims) {
          // §11.5 "Axis binding": one input per component, or one input that reports the vector.
          if (inputs.length === 1 && dims === 2 && VECTOR_INPUTS.has(inputs[0])) {
            const [x, y] = [`${inputs[0]}.X`, `${inputs[0]}.Y`];
            inputs = [inputs[0], x, y];
            vector = { read: (get) => [get(x), get(y)], steps: vsteps };
          } else if (inputs.length === dims) {
            const own = inputs;
            vector = { read: (get) => own.map(get), steps: vsteps };
          } else if (inputs.length) {
            const custom = (b.Inputs ?? []).some((i: { Device?: string }) => i.Device === 'Custom');
            refuse(custom ? 'not-implemented' : 'data-refused', `a ${valueType} binding needs ${dims} single-axis inputs or one input that reports a ${dims}D vector (§11.5)${custom ? '; this runtime reads no vector from a Custom device' : ''}`);
            inputs = [];
          }
          const slots = Object.keys(compositeSlots);
          if (composite.length && (dims === 3 || slots.some((s) => s === 'Forward' || s === 'Backward'))) {
            refuse('not-implemented', `a ${valueType} composite with slots ${slots.join(', ')}: §11.5 does not say which component each slot drives`);
            composite = [];
          }
        }
        if (inputs.length) list.push({ inputs, chord: digital, priority, order: order++, steps, ...hold, ...(vector && { vector }) });
        if (composite.length) {
          const slot = (s: string) => (compositeSlots[s] as { Input: string } | undefined)?.Input;
          const [up, down, left, right] = ['Up', 'Down', 'Left', 'Right'].map(slot);
          // §11.5 "Composite binding": Right minus Left is X, Up minus Down is Y, normalised when longer than 1.
          const read = (get: (input: string) => number) => {
            const v = [(right ? get(right) : 0) - (left ? get(left) : 0), (up ? get(up) : 0) - (down ? get(down) : 0)];
            return Math.hypot(...v) > 1 ? toLength(v, 1) : v;
          };
          list.push({ inputs: composite, chord: false, priority, order: order++, steps, ...hold, ...(dims && { vector: { read, steps: vsteps } }) });
        }
      }
    }
  }

  /** Bindings left out at creation, in mapping order. */
  refusedBindings(): readonly RefusedBinding[] {
    return this.refused;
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

  /**
   * Each action's state at `this.now` (§11.10 rule 2): `raw`, whether the value of a binding of its
   * winning set is nonzero after modifiers; `on`, whether one of those bindings is on; `hiddenOff`,
   * whether a binding that was on became hidden. Bindings are taken by `Priority`, highest first; an
   * on binding of a consuming action hides its inputs from the strictly lower bindings of other
   * actions (§11.2). Equal priorities hide nothing; a binding that is not on hides nothing. Updates
   * the per-binding hidden latches and hold timers. Ignores the rule 5 latch.
   */
  private states(active: ActionSetDefinition[], byInput: boolean): Map<string, { raw: boolean; on: boolean; hiddenOff: boolean }> {
    const isOn = (i: string, b: Binding) => {
      const v = this.raw.get(i) ?? 0;
      return v !== 0 && b.steps.reduce((x, f) => f(x), v) !== 0;
    };
    const all: { action: string; b: Binding; value: boolean; set: ActionSetDefinition }[] = [];
    const out = new Map<string, { raw: boolean; on: boolean; hiddenOff: boolean }>();
    for (const a of this.actions.values()) {
      const set = this.winningSet(a.name, active);
      let raw = false;
      for (const b of (set && this.bindings.get(set.name)?.get(a.name)) || []) {
        const value = b.vector ? this.vectorOf(b, this.get).some((c) => c !== 0)
          : b.chord ? b.inputs.every((i) => isOn(i, b)) : b.inputs.some((i) => isOn(i, b));
        raw ||= value;
        all.push({ action: a.name, b, value, set: set! });
      }
      out.set(a.name, { raw, on: false, hiddenOff: false });
    }
    all.sort((x, y) => y.b.priority - x.b.priority || x.b.order - y.b.order);
    /** Input -> the priority and action of the bindings that consumed it. */
    const consumed = new Map<string, { priority: number; action: string }[]>();
    const seen = new Set<Binding>();
    const on = new Set<Binding>();
    const started: { b: Binding; set: ActionSetDefinition }[] = [];
    for (const { action, b, value, set } of all) {
      seen.add(b);
      const state = out.get(action)!;
      if (!value) {
        this.hiddenLatch.delete(b);
        this.holdDue.delete(b);
        this.holdLatch.delete(b);
        continue;
      }
      if (b.inputs.some((i) => consumed.get(i)?.some((c) => c.priority > b.priority && c.action !== action))) {
        // Hidden: off until its value returns to zero; a hold is interrupted.
        this.hiddenLatch.add(b);
        this.holdDue.delete(b);
        if (this.onBindings.has(b)) state.hiddenOff = true;
        continue;
      }
      if (this.hiddenLatch.has(b)) continue;
      if (b.hold !== undefined) {
        if (this.holdLatch.has(b)) continue;
        const hold = this.holdDue.get(b);
        if (hold === undefined) {
          // Held when its set became active: no hold until release (§11.10 rule 5).
          if (!byInput) this.holdLatch.add(b);
          else started.push({ b, set });
          continue;
        }
        // Due at `now`: completes only at its place among the waits, never in an input call.
        if (this.now < hold.due || (this.now === hold.due && hold.key > this.holdLimit)) continue;
      }
      on.add(b);
      state.on = true;
      if (this.actions.get(action)!.consume === false) continue;
      for (const i of b.inputs) {
        const list = consumed.get(i) ?? [];
        list.push({ priority: b.priority, action });
        consumed.set(i, list);
      }
    }
    // A binding outside the winning sets is not evaluated: it starts afresh when it is again.
    for (const b of this.hiddenLatch) if (!seen.has(b)) this.hiddenLatch.delete(b);
    for (const b of this.holdDue.keys()) if (!seen.has(b)) this.holdDue.delete(b);
    for (const b of this.holdLatch) if (!seen.has(b)) this.holdLatch.delete(b);
    // Holds started together take their keys in Action order: sets by descending Priority, then
    // Name, then binding declaration order.
    started.sort((x, y) => y.set.priority - x.set.priority || (x.set.name < y.set.name ? -1 : x.set.name > y.set.name ? 1 : 0) || x.b.order - y.b.order);
    for (const { b } of started) this.holdDue.set(b, { due: this.now + b.hold!, key: this.order() });
    this.onBindings = on;
    for (const st of out.values()) if (st.on) st.hiddenOff = false;
    return out;
  }

  /** A raw value as the router has processed it. */
  private readonly get = (input: string) => this.raw.get(input) ?? 0;

  /** The value of an Axis2D or Axis3D binding after its modifiers (§11.5, §11.6), from `get`. */
  private vectorOf(b: Binding, get: (input: string) => number): number[] {
    return b.vector!.steps.reduce((v, f) => f(v), b.vector!.read(get));
  }

  /**
   * The value of an Axis2D or Axis3D action after modifiers, given the active sets: the value of its
   * highest-`Priority` binding in its winning set whose value is nonzero, the first declared on a
   * tie (pinned `input_mapping.json`, `Priority`: "the highest priority binding that is satisfiable
   * wins"), else zeros. `get` reads raw values; by default as the router has processed them. Hiding,
   * holds and the rule 5 latch are not applied: this is the value of the inputs, not whether the
   * action is on. Undefined for an action that is not an axis of 2 or 3 components or that no
   * applying mapping binds; zeros when its bindings were all refused.
   */
  vectorValue(action: string, active: ActionSetDefinition[], get: (input: string) => number = this.get): number[] | undefined {
    const a = this.actions.get(action);
    const dims = a?.valueType === 'Axis2D' ? 2 : a?.valueType === 'Axis3D' ? 3 : 0;
    if (!dims || !this.declared.has(action)) return undefined;
    const set = this.winningSet(action, active);
    const list = [...((set && this.bindings.get(set.name)?.get(action)) || [])].filter((b) => b.vector);
    list.sort((x, y) => y.priority - x.priority || x.order - y.order);
    for (const b of list) {
      const v = this.vectorOf(b, get);
      if (v.some((c) => c !== 0)) return v;
    }
    return new Array<number>(dims).fill(0);
  }

  /** The next hold not yet completed, if any (§11.10): the earliest due, then the lowest key. */
  nextHold(): { due: number; key: number } | undefined {
    let next: { due: number; key: number } | undefined;
    for (const [b, h] of this.holdDue) {
      if (!this.onBindings.has(b) && (!next || h.due < next.due || (h.due === next.due && h.key < next.key))) next = h;
    }
    return next && { ...next };
  }

  /**
   * Re-evaluates every action at `now`, a hold instant between updates or at one (§11.10 "Hold
   * thresholds"): the holds due at `now` with a key up to `key` complete, each turning its action
   * on, with its edges, as an input call would.
   */
  processHolds(now: number, key: number, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void): void {
    this.now = now;
    const active = activeSets();
    const turnedOn = new Set<string>();
    this.settleSets(active, emit, turnedOn);
    this.holdLimit = key;
    try {
      this.evaluate(active, true, emit, turnedOn);
    } finally {
      this.holdLimit = -Infinity;
    }
  }

  /**
   * Re-evaluates every action, in action declaration order. `byInput`: after an input call, whose
   * edges trigger (rule 3). Otherwise after a change of the active sets: an action that would turn
   * on is latched off (rule 5), and one that turns off emits its held change only (rule 6).
   * `turnedOn` collects the actions that turned on.
   */
  private evaluate(active: ActionSetDefinition[], byInput: boolean, emit: (edge: ActionEdge) => void, turnedOn: Set<string>): void {
    const states = this.states(active, byInput);
    for (const a of this.callOrder(active)) {
      const { raw, on: bound, hiddenOff } = states.get(a.name)!;
      if (!raw) this.latched.delete(a.name);
      const was = this.held.has(a.name);
      if (bound && !was && (!byInput || this.latched.has(a.name))) {
        this.latched.add(a.name);
        continue;
      }
      if (bound === was) continue;
      if (bound) this.held.add(a.name);
      else this.held.delete(a.name);
      const since = this.onSince.get(a.name);
      if (bound) this.onSince.set(a.name, this.now);
      else this.onSince.delete(a.name);
      emit({ kind: 'held', action: a.name, held: bound });
      if (bound) turnedOn.add(a.name);
      // An action turned off by hiding emits no OnReleased (§11.10 "A hidden Action"), nor OnTap.
      if (!byInput || (!bound && hiddenOff)) continue;
      const set = this.winningSet(a.name, active)?.name;
      const trigger: ActionEdge = { kind: 'trigger', action: a.name, ...(set !== undefined && { set }), byInput: true };
      if (bound && (a.trigger === 'OnPressed' || a.trigger === 'WhileHeld')) emit(trigger);
      if (!bound && a.trigger === 'OnReleased') emit(trigger);
      // OnTap (§11.2): a release no later than `TapThreshold` after the action turned on.
      if (!bound && a.trigger === 'OnTap' && since !== undefined && this.now <= since + a.tapThreshold!) emit(trigger);
    }
  }

  /**
   * The actions in the order their edges trigger within one call (§11.10 "One call, several
   * Actions"): by winning set, descending `Priority` then `Name`, then by the declaration order of
   * the action's first binding in that set. Actions with no winning set or no binding come last, in
   * declaration order.
   */
  private callOrder(active: ActionSetDefinition[]): ActionDefinition[] {
    const keyed = [...this.actions.values()].map((a, i) => {
      const set = this.winningSet(a.name, active);
      const first = set && this.bindings.get(set.name)?.get(a.name)?.[0];
      return { a, i, set: first ? set : undefined, order: first ? first.order : 0 };
    });
    keyed.sort((x, y) => {
      if (!x.set || !y.set) return (x.set ? 0 : 1) - (y.set ? 0 : 1) || x.i - y.i;
      return y.set.priority - x.set.priority
        || (x.set.name < y.set.name ? -1 : x.set.name > y.set.name ? 1 : 0)
        || x.order - y.order || x.i - y.i;
    });
    return keyed.map((k) => k.a);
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
    now = this.now,
  ): void {
    this.now = now;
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
