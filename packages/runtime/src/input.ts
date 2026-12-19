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

/** A raw input value: a number, or the components of a vector Device Input (§11.10 "Vector inputs"). */
export type RawValue = number | readonly number[];

/** The component inputs of a vector value: `Gamepad.LeftStick`, [x, y] -> `.X` x, `.Y` y. */
export function rawComponents(input: string, value: RawValue): [string, number][] {
  if (typeof value === 'number') return [[input, value]];
  return value.map((c, i): [string, number] => [`${input}.${'XYZ'[i]}`, c]);
}

/** Throws unless `value` is a finite number or an array of 2 or 3 finite numbers. */
export function checkRawValue(value: unknown, where: string): asserts value is RawValue {
  const finite = (c: unknown) => typeof c === 'number' && Number.isFinite(c);
  if (finite(value)) return;
  if (Array.isArray(value) && (value.length === 2 || value.length === 3) && value.every(finite)) return;
  throw new Error(`${where}: value must be a finite number or an array of 2 or 3 finite numbers`);
}

/** Seam 2: raw input values by name ('Key.W' -> 1). A vector sets its `.X`, `.Y` (and `.Z`) inputs. */
export class RawInput {
  readonly values = new Map<string, number>();

  set(input: string, value: RawValue): void {
    for (const [name, c] of rawComponents(input, value)) {
      if (c === 0) this.values.delete(name);
      else this.values.set(name, c);
    }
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
  /** `TapThreshold` in seconds (schema default 0.2): the longest press a tap counts, inclusive (§11.2 "Taps"). */
  tapThreshold?: number;
  /** `DoubleTapWindow` in seconds (schema default 0.3): first tap's release to second tap's press, inclusive. */
  doubleTapWindow?: number;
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
  /** Its mapping, its index there, and `i` (its `Inputs`) or `c` (its `CompositeInputs`). */
  key: string;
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

/** `sign(c)`, with `sign(0)` `0` (§11.6 "Vector Values"). */
const sign = (c: number) => (c > 0 ? 1 : c < 0 ? -1 : 0);

/** `sign(c) × k`, with no negative zero. */
const signed = (c: number, k: number) => (k === 0 ? 0 : sign(c) * k);

/** The §11.6 `DeadZone` rescale of a length `a` from 0: 0 at or below `inner`, 1 at or above `outer`, linear between. */
const deadZoneScale = (a: number, inner: number, outer: number) =>
  a <= inner ? 0 : inner >= outer || a >= outer ? 1 : (a - inner) / (outer - inner);

/**
 * The §11.6 `Custom` curve of `CurvePoints`, read in ascending `In` whatever their written order:
 * linear between the two points around `t`, the first `Out` at or below the first `In`, the last
 * `Out` at or above the last `In`; one point is a constant. A string for an authoring error: a
 * point without numeric `In` and `Out`, or two points with the same `In`.
 */
function customCurve(points: readonly any[]): ((t: number) => number) | string {
  if (!points.every((q) => typeof q?.In === 'number' && typeof q?.Out === 'number')) return 'a CurvePoints point lacks a numeric In or Out (§11.6)';
  const pts = [...points].sort((a, b) => a.In - b.In) as { In: number; Out: number }[];
  for (let i = 1; i < pts.length; i++) if (pts[i].In === pts[i - 1].In) return `two CurvePoints have In ${pts[i].In} (§11.6)`;
  return (t) => {
    if (t <= pts[0].In) return pts[0].Out;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (t < b.In) return a.Out + ((t - a.In) / (b.In - a.In)) * (b.Out - a.Out);
    }
    return pts[pts.length - 1].Out;
  };
}

/**
 * The §11.6 response curve `f` of a non-negative length (`Custom` with no points is `Linear`); a
 * string for an authoring error in `CurvePoints`, undefined for an unknown `CurveType`.
 */
function responseCurve(p: Record<string, any>): ((t: number) => number) | string | undefined {
  const type = p.CurveType ?? 'Linear';
  if (type === 'Linear') return (t) => t;
  if (type === 'Exponential') { const e = p.Exponent ?? 1; return (t) => t ** e; }
  if (type === 'SCurve') return (t) => { const u = Math.min(t, 1); return u * u * (3 - 2 * u); };
  if (type === 'Custom') return (p.CurvePoints ?? []).length ? customCurve(p.CurvePoints) : (t) => t;
  return undefined;
}

/** The valid `SwizzleOrder` strings (§11.6 "Vector Values"); `XY` and `YX` are `XYZ` and `YXZ`. */
const SWIZZLES = new Set(['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX', 'XY', 'YX']);

/**
 * A modifier as a step on the vector of an Axis2D (`dims` 2) or Axis3D (`dims` 3) binding (§11.6
 * "Vector Values"), with the §11.6 parameter defaults; `m` is the length over all components. A
 * string instead for what §11.6 does not define on a vector, or this runtime does not implement
 * there: the reason it is refused, and whether the data is at fault.
 */
export function vectorModifierStep(m: { Name: string; Type: string; Params?: Record<string, any> }, dims: 2 | 3): VectorStep | string {
  const p = m.Params ?? {};
  switch (m.Type) {
    case 'DeadZone': {
      const inner = p.InnerThreshold ?? 0, outer = p.OuterThreshold ?? 1;
      if ((p.DeadZoneShape ?? 'Axial') === 'Axial') return (v) => v.map((c) => signed(c, deadZoneScale(Math.abs(c), inner, outer)));
      // Radial: on the length of the whole vector, direction kept.
      return (v) => toLength(v, deadZoneScale(Math.hypot(...v), inner, outer));
    }
    case 'Sensitivity': {
      const k = p.Multiplier ?? 1;
      const ks = [p.MultiplierX ?? k, p.MultiplierY ?? k, p.MultiplierZ ?? k];
      return (v) => v.map((c, i) => c * ks[i]);
    }
    case 'ResponseCurve': {
      const f = responseCurve(p);
      if (!f) return `a ${p.CurveType} ResponseCurve is not implemented`;
      if (typeof f === 'string') return `data:${f}`;
      // On the length, direction kept: v × f(m) / m; the zero vector stays zero.
      return (v) => toLength(v, f(Math.hypot(...v)));
    }
    case 'AxisInvert': return (v) => v.map((c, i) => ((i === 0 && p.InvertX) || (i === 1 && p.InvertY) ? -c : c));
    case 'AxisScale': {
      const s = [p.ScaleX ?? 1, p.ScaleY ?? 1, p.ScaleZ ?? 1];
      return (v) => v.map((c, i) => c * s[i]);
    }
    case 'AxisSwizzle': {
      const order = String(p.SwizzleOrder ?? 'XYZ');
      if (!SWIZZLES.has(order)) return `data:SwizzleOrder "${order}" is not one of ${[...SWIZZLES].join(', ')} (§11.6)`;
      const full = order.length === 2 ? `${order}Z` : order;
      // Letter i names the source of output i; a component the value lacks gives 0.
      const from = [...full].slice(0, dims).map((c) => 'XYZ'.indexOf(c));
      return (v) => from.map((f) => v[f] ?? 0);
    }
    case 'RadialScaling': {
      const r = p.MaxRadius ?? 1;
      return (v) => (Math.hypot(...v) > r ? toLength(v, r) : v);
    }
    case 'Normalize': return (v) => toLength(v, 1);
    case 'TriggerThreshold': {
      const t = p.PressThreshold ?? 0.5;
      return (v) => v.map((c) => (Math.abs(c) > t ? sign(c) : 0));
    }
    case 'Clamp': {
      const lo = p.Min ?? -Infinity, hi = p.Max ?? Infinity;
      return (v) => v.map((c) => clamp(c, lo, hi));
    }
  }
  return `${m.Type} is not implemented`;
}

/**
 * A modifier as a scalar step (§11.6 "One-Component Values", "Vector Values"), for the value of a
 * Digital or Axis1D binding, with the §11.6 parameter defaults. Undefined for a modifier this
 * runtime does not implement there: `Custom`. A string `data:<reason>` for an authoring error in
 * the modifier's data (`CurvePoints`).
 */
export function modifierStep(m: { Name: string; Type: string; Params?: Record<string, any> }): Step | string | undefined {
  const p = m.Params ?? {};
  switch (m.Type) {
    // Axial and Radial are the same on one component.
    case 'DeadZone': {
      const inner = p.InnerThreshold ?? 0, outer = p.OuterThreshold ?? 1;
      return (v) => signed(v, deadZoneScale(Math.abs(v), inner, outer));
    }
    case 'Sensitivity': return (v) => v * (p.Multiplier ?? 1);
    case 'ResponseCurve': {
      const f = responseCurve(p);
      if (typeof f === 'string') return `data:${f}`;
      // sign(c) × f(|c|); zero stays zero.
      if (f) return (v) => (v === 0 ? 0 : signed(v, f(Math.abs(v))));
      break;
    }
    case 'AxisInvert': return (v) => (p.InvertX ? -v : v);
    case 'AxisScale': return (v) => v * (p.ScaleX ?? 1);
    // The value is (v, 0, 0): X takes the component named first.
    case 'AxisSwizzle': return (v) => (String(p.SwizzleOrder ?? 'X')[0] === 'X' ? v : 0);
    case 'RadialScaling': { const r = p.MaxRadius ?? 1; return (v) => clamp(v, -r, r); }
    case 'Normalize': return (v) => sign(v);
    case 'TriggerThreshold': return (v) => (Math.abs(v) > (p.PressThreshold ?? 0.5) ? sign(v) : 0);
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
 * One remapped input of a binding (§11.8), as plain data a host can store and give back. The binding
 * is named by its mapping (`set`, and `platform`: the mapping's `Platform`, or null for the mapping
 * that names none) and its index in that mapping's `Bindings`; `slot` is the input's index in
 * `Inputs`, or its `CompositeInputs` slot name. `input` replaces the authored `Input` there.
 */
export interface BindingOverride {
  readonly set: string;
  readonly platform: string | null;
  readonly binding: number;
  readonly slot: number | string;
  readonly input: string;
}

/** A binding of an applying mapping as it is now, overrides included (§11.8 `GetBindingsForAction`). */
export interface BindingInfo {
  readonly set: string;
  readonly platform: string | null;
  readonly binding: number;
  readonly action: string;
  /** `bIsRebindable` (default true): only these are accepted by a remap. */
  readonly rebindable: boolean;
  readonly inputs: readonly { readonly slot: number | string; readonly input: string }[];
}

/** Another binding of the same Action Set that used the new input of a remap (§11.8). */
export interface BindingConflict {
  readonly set: string;
  readonly platform: string | null;
  readonly binding: number;
  readonly action: string;
  readonly slot: number | string;
  readonly input: string;
}

export interface RemapOptions {
  /** Only the bindings of this Action Set; by default every applying binding of the action that uses the old input. */
  set?: string;
  /** `warn` (default): remap and report the conflicts; `swap`: each conflicting input takes the old input (§11.8). */
  conflict?: 'warn' | 'swap';
}

/** An applying binding as authored: where it is, its action and its input slots with their default inputs. */
interface BindingSource {
  set: string;
  platform: string | null;
  binding: number;
  action: string;
  rebindable: boolean;
  slots: (number | string)[];
  defaults: Map<string, string>;
  /** Left out at creation: never remapped, not listed. */
  refused: boolean;
}

const bindingKey = (set: string, platform: string | null, binding: number) => `${set}\u0000${platform ?? ''}\u0000${platform === null ? 0 : 1}\u0000${binding}`;

/** The router state of one local player (§11.9): its raw input, its actions, holds and latches. */
interface PlayerState {
  /** Raw values as the router has processed them (lags RawInput until the next advance). */
  raw: Map<string, number>;
  /** Actions currently on. */
  held: Set<string>;
  /** Actions currently on -> the tick time they turned on, for `OnTap`. */
  onSince: Map<string, number>;
  /**
   * Actions whose input was held when a set made them available (§11.10 rule 5): they stay off
   * until their bindings are all off, then the next press turns them on.
   */
  latched: Set<string>;
  /** Bindings that have been hidden (§11.10 "A hidden Action"): off until their value is zero. */
  hiddenLatch: Set<Binding>;
  /** Hold bindings whose value is on and not hidden -> the instant their hold completes and its ordering key. */
  holdDue: Map<Binding, { due: number; key: number }>;
  /** Hold bindings held when their set became active (§11.10 rule 5): no hold until their value is zero. */
  holdLatch: Set<Binding>;
  /** While a hold is processed: the key of the last hold that may complete at `now`. */
  holdLimit: number;
  /** Bindings on after the last evaluation. */
  onBindings: Set<Binding>;
  /** The tick time of the last evaluation. */
  now: number;
  /** Names of the active sets as last seen, to tell a set change from an input change. */
  lastSets: string | undefined;
  /** Actions that turned on during the current update. */
  turnedOn: Set<string>;
  /** `OnDoubleTap` actions with a pending first tap -> the tick time of its release (§11.2 "Taps"). */
  firstTap: Map<string, number>;
}

const newPlayerState = (): PlayerState => ({
  raw: new Map(), held: new Set(), onSince: new Map(), latched: new Set(), hiddenLatch: new Set(), holdDue: new Map(),
  holdLatch: new Set(), holdLimit: -Infinity, onBindings: new Set(), now: 0, lastSets: undefined, turnedOn: new Set(),
  firstTap: new Map(),
});

/** A local player number (§11.9 rule 1): an integer from 0. */
export function checkPlayer(player: number, where: string): void {
  if (!Number.isInteger(player) || player < 0) throw new Error(`${where}: player must be an integer from 0, got ${player}`);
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
 * Remapping (§11.8): `planRemap`, `planReset` and `planOverrides` check a change and return the
 * overrides it gives; `applyOverrides` makes the bindings follow them, and `rebound` settles each
 * player's actions after it. Overrides are one table for every local player.
 *
 * Local players (§11.9): each player has its own state (raw input, actions on, holds, latches);
 * every method that reads or changes it takes the player, 0 by default.
 *
 * `OnDoubleTap` triggers at the release that completes a second tap (§11.2 "Taps"); its pending
 * first tap is per player and dropped when the action turns off without a release or is rebound.
 */
export class InputRouter {
  readonly actions = new Map<string, ActionDefinition>();
  readonly sets: ActionSetDefinition[] = [];
  /** Action set name -> action name -> its bindings, from every mapping that applies (§11.5), overrides in effect included. */
  private bindings = new Map<string, Map<string, Binding[]>>();
  private readonly players = new Map<number, PlayerState>();
  private readonly order: () => number;
  private readonly refused: RefusedBinding[] = [];
  /** Actions with a binding in a mapping that applies, refused or not. */
  private readonly declared = new Set<string>();
  /** The mappings that apply, PC first then no `Platform` within a set, sets in order of their first mapping. */
  private readonly applying: any[] = [];
  private readonly modifiers: Record<string, any>;
  /** Every binding of an applying mapping, in compile order. */
  private readonly sources: BindingSource[] = [];
  /** The overrides last asked for (§11.8); `effective` are those the bindings follow now. */
  private latest: readonly BindingOverride[] = [];
  private effective: readonly BindingOverride[] = [];
  /** Actions with a binding the last `applyOverrides` changed: `rebound` drops their pending first tap. */
  private reboundActions = new Set<string>();

  /** `holdOrder`: ordering keys for holds (§10.7 "began waiting"); the world passes its group's sequence. */
  constructor(game: Game, holdOrder?: () => number) {
    let n = 0;
    this.order = holdOrder ?? (() => n++);
    for (const a of Object.values(game.byType.input_action ?? {})) {
      this.actions.set(a.Name, {
        name: a.Name, valueType: a.ValueType, trigger: a.TriggerBehavior ?? 'OnPressed', consume: a.ConsumeInput !== false,
        tapThreshold: a.TapThreshold ?? 0.2, doubleTapWindow: a.DoubleTapWindow ?? 0.3,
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
    this.modifiers = game.byType.input_modifier ?? {};
    for (const [set, perSet] of mappingPairs(game)) {
      for (const [platform, mappings] of perSet) {
        if (mappings.length < 2) continue;
        const name = platform === undefined ? 'no Platform' : `Platform ${platform}`;
        this.refused.push({ set, code: 'data-refused', reason: `${mappings.length} mappings for set "${set}" with ${name}: none applies` });
      }
      // Platform filtering (§11.5): the PC mapping first, then the one with no Platform.
      for (const platform of [PLATFORM, undefined]) {
        const mappings = perSet.get(platform) ?? [];
        if (mappings.length === 1) this.applying.push(mappings[0]);
      }
    }
    const base = this.compile([]);
    this.bindings = base.bindings;
    this.refused.push(...base.refused);
    for (const a of base.declared) this.declared.add(a);
    for (const entity of this.applying) {
      (entity.Bindings ?? []).forEach((b: any, i: number) => {
        const platform: string | null = entity.Platform ?? null;
        const defaults = new Map<string, string>();
        (b.Inputs ?? []).forEach((x: { Input: string }, k: number) => defaults.set(String(k), x.Input));
        for (const [s, x] of Object.entries(b.CompositeInputs ?? {})) defaults.set(s, (x as { Input: string }).Input);
        this.sources.push({
          set: entity.ActionSet, platform, binding: i, action: b.Action, rebindable: b.bIsRebindable !== false,
          slots: [...(b.Inputs ?? []).map((_: unknown, k: number) => k), ...Object.keys(b.CompositeInputs ?? {})],
          defaults, refused: base.refusedKeys.has(bindingKey(entity.ActionSet, platform, i)),
        });
      });
    }
  }

  /**
   * Builds the bindings of the applying mappings with `overrides` in place of their authored inputs.
   * `refused` lists the bindings left out, `refusedKeys` names them with their first reason.
   */
  private compile(overrides: readonly BindingOverride[]) {
    const bindings = new Map<string, Map<string, Binding[]>>();
    const refused: RefusedBinding[] = [];
    const refusedKeys = new Map<string, string>();
    const declared = new Set<string>();
    const byBinding = new Map<string, Map<string, string>>();
    for (const o of overrides) {
      const k = bindingKey(o.set, o.platform, o.binding);
      const m = byBinding.get(k) ?? new Map<string, string>();
      m.set(String(o.slot), o.input);
      byBinding.set(k, m);
    }
    const modifiers = this.modifiers;
    let order = 0;
    for (const entity of this.applying) {
      const perSet = bindings.get(entity.ActionSet) ?? new Map<string, Binding[]>();
      bindings.set(entity.ActionSet, perSet);
      const platform: string | null = entity.Platform ?? null;
      (entity.Bindings ?? []).forEach((authored: any, index: number) => {
        const key = bindingKey(entity.ActionSet, platform, index);
        const ov = byBinding.get(key);
        const b = !ov ? authored : {
          ...authored,
          ...(authored.Inputs && { Inputs: authored.Inputs.map((x: any, k: number) => ({ ...x, Input: ov.get(String(k)) ?? x.Input })) }),
          ...(authored.CompositeInputs && {
            CompositeInputs: Object.fromEntries(Object.entries(authored.CompositeInputs).map(([s, x]: [string, any]) => [s, { ...x, Input: ov.get(s) ?? x.Input }])),
          }),
        };
        const list = perSet.get(b.Action) ?? [];
        // §11.5, §11.10 rule 2: the `Inputs` of a Digital binding are a chord. For an Axis1D Action,
        // or a composite of one, the binding is on when one input is. An Axis2D or Axis3D binding
        // composes a vector, on when a component is nonzero after its modifiers.
        const digital = this.actions.get(b.Action)?.valueType === 'Digital';
        const first = (b.Inputs?.[0] ?? Object.values(b.CompositeInputs ?? {})[0]) as { Input: string } | undefined;
        const refuse = (code: RefusedBinding['code'], reason: string) => {
          refused.push({ set: entity.ActionSet, action: b.Action, ...(first && { input: first.Input }), code, reason });
          if (!refusedKeys.has(key)) refusedKeys.set(key, reason);
        };
        const valueType = this.actions.get(b.Action)?.valueType;
        const oneComponent = digital || valueType === 'Axis1D';
        const dims = valueType === 'Axis2D' ? 2 : valueType === 'Axis3D' ? 3 : undefined;
        perSet.set(b.Action, list);
        declared.add(b.Action);
        const steps: Step[] = [];
        const vsteps: VectorStep[] = [];
        let refusedHere = false;
        for (const n of oneComponent || dims ? (b.Modifiers ?? []) as string[] : []) {
          const m = modifiers[n] as any;
          if (!m) { refuse('data-refused', `unknown modifier "${n}"`); refusedHere = true; break; }
          if (dims) {
            const step = vectorModifierStep(m, dims);
            if (typeof step === 'string') {
              const data = step.startsWith('data:');
              refuse(data ? 'data-refused' : 'not-implemented', `modifier "${n}" on a ${valueType} binding: ${data ? step.slice(5) : step}`);
              refusedHere = true;
              break;
            }
            vsteps.push(step);
            continue;
          }
          const step = modifierStep(m);
          if (typeof step === 'string') {
            refuse('data-refused', `modifier "${n}" on a ${valueType} binding: ${step.slice(5)}`);
            refusedHere = true;
            break;
          }
          if (!step) {
            refuse('not-implemented', `modifier "${n}": ${m.Type}${m.Type === 'ResponseCurve' ? ` ${m.Params?.CurveType}` : ''} is not implemented on a ${valueType} binding`);
            refusedHere = true;
            break;
          }
          steps.push(step);
        }
        if (refusedHere) return;
        // A vector Device Input on a one-component binding never gives a value: an authoring error.
        // Its component inputs (`Gamepad.LeftStick.X`) are valid there.
        const vectorInput = oneComponent && [...(b.Inputs ?? []), ...Object.values(b.CompositeInputs ?? {})]
          .map((i: any) => i.Input as string).find((i) => VECTOR_INPUTS.has(i));
        if (vectorInput) {
          refuse('data-refused', `${vectorInput} reports a 2D vector; a ${valueType} binding reads one component, such as ${vectorInput}.X (§11.4, §11.5)`);
          return;
        }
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
          const depth = Object.keys(compositeSlots).filter((s) => s === 'Forward' || s === 'Backward');
          if (composite.length && dims === 2 && depth.length) {
            refuse('data-refused', `an Axis2D composite with slot ${depth.join(', ')}: Forward and Backward are for Axis3D only (§11.5)`);
            composite = [];
          }
        }
        if (inputs.length) list.push({ key: key + '\u0000i', inputs, chord: digital, priority, order: order++, steps, ...hold, ...(vector && { vector }) });
        if (composite.length) {
          const slot = (s: string) => (compositeSlots[s] as { Input: string } | undefined)?.Input;
          const [up, down, left, right, forward, backward] = ['Up', 'Down', 'Left', 'Right', 'Forward', 'Backward'].map(slot);
          // §11.5 "Composite binding": X = Right - Left, Y = Up - Down, Z = Forward - Backward (Axis3D),
          // scaled to length 1 when longer. A slot is 1 while its input is held (nonzero), else 0.
          const read = (get: (input: string) => number) => {
            const held = (i: string | undefined) => (i !== undefined && get(i) !== 0 ? 1 : 0);
            const v = [held(right) - held(left), held(up) - held(down), held(forward) - held(backward)].slice(0, dims);
            return Math.hypot(...v) > 1 ? toLength(v, 1) : v;
          };
          list.push({ key: key + '\u0000c', inputs: composite, chord: false, priority, order: order++, steps, ...hold, ...(dims && { vector: { read, steps: vsteps } }) });
        }
      });
    }
    return { bindings, refused, refusedKeys, declared };
  }

  /** Bindings left out at creation, in mapping order. */
  refusedBindings(): readonly RefusedBinding[] {
    return this.refused;
  }

  // ---------------------------------------------------------------- remapping (§11.8)

  /** The input of a binding slot under `table` (binding key + slot -> input), else its default. */
  private inputOf(table: Map<string, string>, s: BindingSource, slot: number | string): string {
    return table.get(`${bindingKey(s.set, s.platform, s.binding)}\u0000${slot}`) ?? s.defaults.get(String(slot))!;
  }

  private tableOf(overrides: readonly BindingOverride[]): Map<string, string> {
    return new Map(overrides.map((o) => [`${bindingKey(o.set, o.platform, o.binding)}\u0000${o.slot}`, o.input]));
  }

  /** `table` as overrides in binding order, without the entries equal to the default input. */
  private overridesOf(table: Map<string, string>): BindingOverride[] {
    const out: BindingOverride[] = [];
    for (const s of this.sources) {
      for (const slot of s.slots) {
        const input = this.inputOf(table, s, slot);
        if (input !== s.defaults.get(String(slot))) out.push({ set: s.set, platform: s.platform, binding: s.binding, slot, input });
      }
    }
    return out;
  }

  /** Throws unless the bindings built with `overrides` leave out exactly the bindings left out at creation. */
  private checkCompiles(overrides: readonly BindingOverride[], where: string): void {
    const { refusedKeys } = this.compile(overrides);
    const base = new Set(this.sources.filter((s) => s.refused).map((s) => bindingKey(s.set, s.platform, s.binding)));
    for (const [k, reason] of refusedKeys) {
      if (!base.has(k)) throw new Error(`${where}: the remapped binding would be refused: ${reason}`);
    }
  }

  /** The bindings of `action` in the mappings that apply, with the overrides last asked for (§11.8). Refused bindings are not listed. */
  bindingsForAction(action: string): BindingInfo[] {
    const table = this.tableOf(this.latest);
    return this.sources.filter((s) => s.action === action && !s.refused).map((s) => ({
      set: s.set, platform: s.platform, binding: s.binding, action: s.action, rebindable: s.rebindable,
      inputs: s.slots.map((slot) => ({ slot, input: this.inputOf(table, s, slot) })),
    }));
  }

  /** The overrides last asked for, in binding order (§11.8): plain data a host can store and give back. */
  bindingOverrides(): BindingOverride[] {
    return this.latest.map((o) => ({ ...o }));
  }

  /**
   * Plans `RemapBinding` (§11.8): every rebindable binding of `action` (in `options.set` only, when
   * given) that uses `oldInput` uses `newInput` instead. Throws, changing nothing, when no binding of
   * the action uses `oldInput`, when none of those is rebindable, when `newInput` is not a non-empty
   * string, when the binding would be refused, or for a swap with a conflict that is not rebindable.
   * Returns the overrides to apply (`applyOverrides`) and the conflicts: other bindings of the same
   * set that use `newInput`.
   */
  planRemap(action: string, oldInput: string, newInput: string, options: RemapOptions = {}): { overrides: BindingOverride[]; conflicts: BindingConflict[] } {
    const where = `remapBinding("${action}", "${oldInput}", "${newInput}")`;
    if (typeof newInput !== 'string' || newInput === '') throw new Error(`${where}: the new input must be a non-empty input name`);
    const mode = options.conflict ?? 'warn';
    if (mode !== 'warn' && mode !== 'swap') throw new Error(`${where}: conflict must be "warn" or "swap"`);
    if (options.set !== undefined && !this.sets.some((s) => s.name === options.set)) throw new Error(`${where}: unknown Action Set "${options.set}"`);
    const table = this.tableOf(this.latest);
    const matches: { s: BindingSource; slot: number | string }[] = [];
    for (const s of this.sources) {
      if (s.action !== action || s.refused || (options.set !== undefined && s.set !== options.set)) continue;
      for (const slot of s.slots) if (this.inputOf(table, s, slot) === oldInput) matches.push({ s, slot });
    }
    if (!matches.length) throw new Error(`${where}: no binding of the action uses "${oldInput}"`);
    const remapped = matches.filter((m) => m.s.rebindable);
    if (!remapped.length) throw new Error(`${where}: the binding is not rebindable (bIsRebindable: false, §11.8)`);
    const conflicts: { s: BindingSource; slot: number | string }[] = [];
    const sets = new Set(remapped.map((m) => m.s.set));
    for (const s of this.sources) {
      if (!sets.has(s.set) || s.refused || remapped.some((m) => m.s === s)) continue;
      for (const slot of s.slots) if (this.inputOf(table, s, slot) === newInput) conflicts.push({ s, slot });
    }
    const key = (s: BindingSource, slot: number | string) => `${bindingKey(s.set, s.platform, s.binding)}\u0000${slot}`;
    for (const m of remapped) table.set(key(m.s, m.slot), newInput);
    if (mode === 'swap') {
      for (const c of conflicts) {
        if (!c.s.rebindable) throw new Error(`${where}: cannot swap with action "${c.s.action}" of set "${c.s.set}": it is not rebindable`);
        table.set(key(c.s, c.slot), oldInput);
      }
    }
    const overrides = this.overridesOf(table);
    this.checkCompiles(overrides, where);
    this.latest = overrides;
    return {
      overrides,
      conflicts: conflicts.map((c) => ({ set: c.s.set, platform: c.s.platform, binding: c.s.binding, action: c.s.action, slot: c.slot, input: newInput })),
    };
  }

  /** Plans `ResetToDefaults` (§11.8): the overrides with none left in `set`. Throws on an unknown set. */
  planReset(set: string): BindingOverride[] {
    if (!this.sets.some((s) => s.name === set)) throw new Error(`resetBindings: unknown Action Set "${set}"`);
    this.latest = this.latest.filter((o) => o.set !== set);
    return this.bindingOverrides();
  }

  /**
   * Plans giving back a stored list of overrides, in place of the current ones. Throws, changing
   * nothing, when an entry names no binding of an applying mapping, a refused or non-rebindable
   * binding, a slot the binding does not have, a slot twice, an input that is not a non-empty string,
   * or makes a binding that would be refused. Entries equal to the default input are dropped.
   */
  planOverrides(list: readonly BindingOverride[]): BindingOverride[] {
    if (!Array.isArray(list)) throw new Error('setBindingOverrides: expected an array of overrides');
    const table = new Map<string, string>();
    list.forEach((o, i) => {
      const where = `setBindingOverrides[${i}]`;
      const s = this.sources.find((x) => o && x.set === o.set && x.platform === (o.platform ?? null) && x.binding === o.binding);
      if (!s) throw new Error(`${where}: no binding ${o?.binding} in an applying mapping of set "${o?.set}"`);
      if (s.refused) throw new Error(`${where}: the binding was refused at creation`);
      if (!s.rebindable) throw new Error(`${where}: the binding is not rebindable (bIsRebindable: false, §11.8)`);
      const slot = s.slots.find((x) => String(x) === String(o.slot) && typeof x === typeof o.slot);
      if (slot === undefined) throw new Error(`${where}: the binding has no input slot ${JSON.stringify(o.slot)}`);
      if (typeof o.input !== 'string' || o.input === '') throw new Error(`${where}: input must be a non-empty input name`);
      const k = `${bindingKey(s.set, s.platform, s.binding)}\u0000${slot}`;
      if (table.has(k)) throw new Error(`${where}: slot ${JSON.stringify(o.slot)} is given twice`);
      table.set(k, o.input);
    });
    const overrides = this.overridesOf(table);
    this.checkCompiles(overrides, 'setBindingOverrides');
    this.latest = overrides;
    return this.bindingOverrides();
  }

  /**
   * Makes the bindings follow `overrides` (planned by `planRemap`, `planReset` or `planOverrides`).
   * A binding whose inputs did not change keeps its state; a changed one is a new binding, whose
   * hold, hidden and set latches start empty. Call `rebound` for each player after it.
   */
  applyOverrides(overrides: readonly BindingOverride[]): void {
    const next = this.compile(overrides);
    const changed = new Set<string>();
    const old = new Map<string, Binding>();
    for (const perSet of this.bindings.values()) for (const list of perSet.values()) for (const b of list) old.set(b.key, b);
    for (const perSet of next.bindings.values()) {
      for (const [action, list] of perSet) {
        perSet.set(action, list.map((b) => {
          const o = old.get(b.key);
          if (o && o.inputs.length === b.inputs.length && o.inputs.every((x, i) => x === b.inputs[i])) return o;
          changed.add(action);
          return b;
        }));
      }
    }
    this.bindings = next.bindings;
    this.effective = overrides.map((o) => ({ ...o }));
    this.reboundActions = changed;
  }

  /** The overrides the bindings follow now. */
  effectiveOverrides(): BindingOverride[] {
    return this.effective.map((o) => ({ ...o }));
  }

  // ---------------------------------------------------------------- per player

  private state(player: number): PlayerState {
    let st = this.players.get(player);
    if (!st) this.players.set(player, (st = newPlayerState()));
    return st;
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
   * Each action's state at `st.now` (§11.10 rule 2): `raw`, whether the value of a binding of its
   * winning set is nonzero after modifiers; `on`, whether one of those bindings is on; `hiddenOff`,
   * whether a binding that was on became hidden. Bindings are taken by `Priority`, highest first; an
   * on binding of a consuming action hides its inputs from the strictly lower bindings of other
   * actions (§11.2). Equal priorities hide nothing; a binding that is not on hides nothing. Updates
   * the per-binding hidden latches and hold timers. Ignores the rule 5 latch. `read`: a dry
   * evaluation for `vectorValue`, on these raw values, of a copy of the state: no hold starts, and a
   * hold binding is on only if its hold has already completed.
   */
  private states(st: PlayerState, active: ActionSetDefinition[], byInput: boolean, read?: (input: string) => number): Map<string, { raw: boolean; on: boolean; hiddenOff: boolean }> {
    const get = read ?? ((input: string) => st.raw.get(input) ?? 0);
    const completed = st.onBindings;
    const isOn = (i: string, b: Binding) => {
      const v = get(i);
      return v !== 0 && b.steps.reduce((x, f) => f(x), v) !== 0;
    };
    const all: { action: string; b: Binding; value: boolean; set: ActionSetDefinition }[] = [];
    const out = new Map<string, { raw: boolean; on: boolean; hiddenOff: boolean }>();
    for (const a of this.actions.values()) {
      const set = this.winningSet(a.name, active);
      let raw = false;
      for (const b of (set && this.bindings.get(set.name)?.get(a.name)) || []) {
        const value = b.vector ? this.vectorOf(b, get).some((c) => c !== 0)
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
        st.hiddenLatch.delete(b);
        st.holdDue.delete(b);
        st.holdLatch.delete(b);
        continue;
      }
      if (b.inputs.some((i) => consumed.get(i)?.some((c) => c.priority > b.priority && c.action !== action))) {
        // Hidden: off until its value returns to zero; a hold is interrupted.
        st.hiddenLatch.add(b);
        st.holdDue.delete(b);
        if (st.onBindings.has(b)) state.hiddenOff = true;
        continue;
      }
      if (st.hiddenLatch.has(b)) continue;
      if (b.hold !== undefined) {
        if (st.holdLatch.has(b)) continue;
        // A dry evaluation: on only once its hold has completed.
        if (read && !completed.has(b)) continue;
        const hold = st.holdDue.get(b);
        if (!read && hold === undefined) {
          // Held when its set became active: no hold until release (§11.10 rule 5).
          if (!byInput) st.holdLatch.add(b);
          else started.push({ b, set });
          continue;
        }
        // Due at `now`: completes only at its place among the waits, never in an input call.
        if (!read && (st.now < hold!.due || (st.now === hold!.due && hold!.key > st.holdLimit))) continue;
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
    for (const b of st.hiddenLatch) if (!seen.has(b)) st.hiddenLatch.delete(b);
    for (const b of st.holdDue.keys()) if (!seen.has(b)) st.holdDue.delete(b);
    for (const b of st.holdLatch) if (!seen.has(b)) st.holdLatch.delete(b);
    // Holds started together take their keys in Action order: sets by descending Priority, then
    // Name, then binding declaration order.
    started.sort((x, y) => y.set.priority - x.set.priority || (x.set.name < y.set.name ? -1 : x.set.name > y.set.name ? 1 : 0) || x.b.order - y.b.order);
    if (!read) for (const { b } of started) st.holdDue.set(b, { due: st.now + b.hold!, key: this.order() });
    st.onBindings = on;
    for (const s of out.values()) if (s.on) s.hiddenOff = false;
    return out;
  }

  /** The value of an Axis2D or Axis3D binding after its modifiers (§11.5, §11.6), from `get`. */
  private vectorOf(b: Binding, get: (input: string) => number): number[] {
    return b.vector!.steps.reduce((v, f) => f(v), b.vector!.read(get));
  }

  /**
   * The value of an Axis2D or Axis3D action after modifiers, given the active sets (§11.10 "One value
   * per Action"): the value of its highest-`Priority` binding in its winning set that is on, the
   * first declared on a tie, else zeros. A binding is on as for the action's edges, with `player`'s
   * state: a hidden binding, one latched until release (rule 5, or hidden then released), and one
   * whose `HoldThreshold` has not been reached give no value. `get` reads raw values, by default as
   * the router has processed them; values not yet routed are read as if routed now, with no hold
   * started. Undefined for an action that is not an axis of 2 or 3 components or that no applying
   * mapping binds; zeros when its bindings were all refused.
   */
  vectorValue(action: string, active: ActionSetDefinition[], get?: (input: string) => number, player = 0): number[] | undefined {
    const a = this.actions.get(action);
    const dims = a?.valueType === 'Axis2D' ? 2 : a?.valueType === 'Axis3D' ? 3 : 0;
    if (!dims || !this.declared.has(action)) return undefined;
    const st = this.state(player);
    const read = get ?? ((input: string) => st.raw.get(input) ?? 0);
    // A dry evaluation on a copy of the player's state: nothing of the router changes.
    const copy: PlayerState = {
      ...st, hiddenLatch: new Set(st.hiddenLatch), holdDue: new Map(st.holdDue), holdLatch: new Set(st.holdLatch),
    };
    const state = this.states(copy, active, true, read).get(action)!;
    // Rule 5: an action that turns on while latched stays off until its value returns to zero.
    const zero = new Array<number>(dims).fill(0);
    if (!state.on || (!st.held.has(action) && st.latched.has(action))) return zero;
    const set = this.winningSet(action, active);
    const list = [...((set && this.bindings.get(set.name)?.get(action)) || [])].filter((b) => b.vector && copy.onBindings.has(b));
    list.sort((x, y) => y.priority - x.priority || x.order - y.order);
    return list.length ? this.vectorOf(list[0], read) : zero;
  }

  /** The next hold of `player` not yet completed, if any (§11.10): the earliest due, then the lowest key. */
  nextHold(player = 0): { due: number; key: number } | undefined {
    const st = this.state(player);
    let next: { due: number; key: number } | undefined;
    for (const [b, h] of st.holdDue) {
      if (!st.onBindings.has(b) && (!next || h.due < next.due || (h.due === next.due && h.key < next.key))) next = h;
    }
    return next && { ...next };
  }

  /**
   * Re-evaluates every action of `player` at `now`, a hold instant between updates or at one
   * (§11.10 "Hold thresholds"): the holds due at `now` with a key up to `key` complete, each turning
   * its action on, with its edges, as an input call would.
   */
  processHolds(now: number, key: number, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    st.now = now;
    const active = activeSets();
    const turnedOn = new Set<string>();
    this.settleSets(st, active, emit, turnedOn);
    st.holdLimit = key;
    try {
      this.evaluate(st, active, true, emit, turnedOn);
    } finally {
      st.holdLimit = -Infinity;
    }
  }

  /**
   * Re-evaluates every action, in action declaration order. `byInput`: after an input call, whose
   * edges trigger (rule 3). Otherwise after a change of the active sets or of the bindings: an
   * action that would turn on is latched off (rule 5), and one that turns off emits its held change
   * only (rule 6). `turnedOn` collects the actions that turned on.
   */
  private evaluate(st: PlayerState, active: ActionSetDefinition[], byInput: boolean, emit: (edge: ActionEdge) => void, turnedOn: Set<string>): void {
    const states = this.states(st, active, byInput);
    for (const a of this.callOrder(active)) {
      const { raw, on: bound, hiddenOff } = states.get(a.name)!;
      if (!raw) st.latched.delete(a.name);
      const was = st.held.has(a.name);
      if (bound && !was && (!byInput || st.latched.has(a.name))) {
        st.latched.add(a.name);
        continue;
      }
      if (bound === was) continue;
      if (bound) st.held.add(a.name);
      else st.held.delete(a.name);
      const since = st.onSince.get(a.name);
      if (bound) st.onSince.set(a.name, st.now);
      else st.onSince.delete(a.name);
      emit({ kind: 'held', action: a.name, held: bound });
      if (bound) turnedOn.add(a.name);
      // An action turned off by hiding emits no OnReleased (§11.10 "A hidden Action"), nor a tap;
      // turned off without a release, a pending first tap is dropped.
      if (!byInput || (!bound && hiddenOff)) {
        if (!bound) st.firstTap.delete(a.name);
        continue;
      }
      const set = this.winningSet(a.name, active)?.name;
      const trigger: ActionEdge = { kind: 'trigger', action: a.name, ...(set !== undefined && { set }), byInput: true };
      if (bound && (a.trigger === 'OnPressed' || a.trigger === 'WhileHeld')) emit(trigger);
      if (!bound && a.trigger === 'OnReleased') emit(trigger);
      // §11.2 "Taps": a tap is a press and the next release at most `TapThreshold` apart, inclusive.
      if (bound || since === undefined) continue;
      const tap = st.now <= since + a.tapThreshold!;
      if (a.trigger === 'OnTap' && tap) emit(trigger);
      if (a.trigger === 'OnDoubleTap') {
        const first = st.firstTap.get(a.name);
        if (!tap) st.firstTap.delete(a.name);
        else if (first !== undefined && since <= first + a.doubleTapWindow!) {
          // The second tap: triggers, and the count starts again.
          st.firstTap.delete(a.name);
          emit(trigger);
        } else st.firstTap.set(a.name, st.now);
      }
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
  private settleSets(st: PlayerState, active: ActionSetDefinition[], emit: (edge: ActionEdge) => void, turnedOn: Set<string>): void {
    const key = active.map((s) => s.name).join('\n');
    if (key === st.lastSets) return;
    st.lastSets = key;
    this.evaluate(st, active, false, emit, turnedOn);
  }

  /** Starts an update of `player` at `now`: a change of the active sets is applied first. */
  beginUpdate(now: number, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    st.now = now;
    st.turnedOn = new Set();
    this.settleSets(st, activeSets(), emit, st.turnedOn);
  }

  /**
   * One input call of `player` within an update (§11.10 rules 1 to 3). A vector value changes all the
   * components of a vector Device Input in this one call (§11.10 "Vector inputs"): one evaluation,
   * so a diagonal move makes no intermediate value and no extra edge.
   */
  change(input: string, value: RawValue, activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    for (const [name, c] of rawComponents(input, value)) {
      if (c === 0) st.raw.delete(name);
      else st.raw.set(name, c);
    }
    const active = activeSets();
    this.settleSets(st, active, emit, st.turnedOn);
    this.evaluate(st, active, true, emit, st.turnedOn);
  }

  /**
   * After `applyOverrides`, within an update: re-evaluates `player`'s actions as after a change of
   * the active sets. An action on only through a changed binding turns off with no `OnReleased`
   * (rule 6); a changed binding whose new input is already held stays off until it is released
   * (rule 5); its hold starts afresh at the next press.
   */
  rebound(activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    // A changed binding drops its pending tap state, like a pending hold.
    for (const a of this.reboundActions) st.firstTap.delete(a);
    const active = activeSets();
    this.settleSets(st, active, emit, st.turnedOn);
    this.evaluate(st, active, false, emit, st.turnedOn);
  }

  /** Ends an update of `player`: a change of the active sets, then the `WhileHeld` repeats (rule 4). */
  endUpdate(activeSets: () => ActionSetDefinition[], emit: (edge: ActionEdge) => void, player = 0): void {
    const st = this.state(player);
    this.settleSets(st, activeSets(), emit, st.turnedOn);
    for (const a of this.actions.values()) {
      if (a.trigger === 'WhileHeld' && st.held.has(a.name) && !st.turnedOn.has(a.name)) emit({ kind: 'trigger', action: a.name });
    }
  }

  /**
   * One update of `player`: processes the raw changes recorded since the last call, in call order,
   * emitting each edge as it happens (§11.10 rules 1 to 3), then one `WhileHeld` trigger per action
   * still on that did not turn on during this update (rule 4). Before each change and at the end, a
   * change of the active sets is applied first (rules 5, 6): `activeSets` is called each time, as
   * triggers may change the owner's tags.
   */
  process(
    changes: readonly (readonly [string, RawValue])[],
    activeSets: () => ActionSetDefinition[],
    emit: (edge: ActionEdge) => void,
    now?: number,
    player = 0,
  ): void {
    this.beginUpdate(now ?? this.state(player).now, activeSets, emit, player);
    for (const [input, value] of changes) this.change(input, value, activeSets, emit, player);
    this.endUpdate(activeSets, emit, player);
  }
}
