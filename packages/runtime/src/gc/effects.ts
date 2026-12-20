// Gameplay Effect definitions (§9), normalised from the entity-schema field names.
import { UgasError, type RuntimeErrorCode } from '../errors.ts';
import type { Operation } from './attributes.ts';

export type DurationPolicy = 'Instant' | 'HasDuration' | 'Infinite';
export type ExecutionPolicy = 'RunInParallel' | 'RunInSequence' | 'RunInMerge';
/** What an application at `MaxInstances` does (§9.6 "At the cap"). */
export type OverflowPolicy = 'Reject' | 'RefreshDuration' | 'ReplaceOldest';

/**
 * An `AttributeBased` magnitude (§9.4.2): `(AttributeValue + preMultiplyAdditive) × coefficient +
 * postMultiplyAdditive`, where `AttributeValue` is the backing attribute's clamped Current Value.
 */
export interface AttributeBasedMagnitude {
  type: 'AttributeBased';
  backingAttribute: string;
  /** Which GC the backing attribute is read from: `Source` the instigator (default), `Target` the GC the effect is on. */
  source: 'Source' | 'Target';
  coefficient: number;
  preMultiplyAdditive: number;
  postMultiplyAdditive: number;
  /** True: evaluated once when the instance starts. False (default): live on a durational modifier. */
  snapshot: boolean;
}

/**
 * A `ScalableFloat` that reads a curve (§9.4.2): `Curve(Level)`, or `value × Curve(Level)` when
 * `value` is given, at the Level of the application (§9.9). Resolved to a number when the
 * application is made, from the curves of the controller the effect is on.
 */
export interface CurveMagnitude {
  type: 'Curve';
  curve: string;
  value?: number;
}

/** A static number, an `AttributeBased` magnitude, or a curve read at the application's level. */
export type Magnitude = number | AttributeBasedMagnitude | CurveMagnitude;

export interface EffectModifier {
  attribute: string;
  operation: Operation;
  magnitude: Magnitude;
  channel?: string;
}

/** §9.4.2's formula, given the backing attribute's value. */
export function evaluateAttributeBased(m: AttributeBasedMagnitude, attributeValue: number): number {
  return (attributeValue + m.preMultiplyAdditive) * m.coefficient + m.postMultiplyAdditive;
}

/** An effect with every default filled in; magnitudes are numbers or `AttributeBased`. */
export interface EffectDefinition {
  name: string;
  durationPolicy: DurationPolicy;
  /**
   * Only for HasDuration. A static number, or an `AttributeBased` magnitude evaluated once, when
   * the effect is applied (§9.4.2); its `Snapshot` flag has no effect there.
   */
  duration?: Magnitude;
  /** Only for a periodic durational effect. */
  period?: { period: number; executeOnApplication: boolean };
  modifiers: EffectModifier[];
  grantedTags: string[];
  requiredTags: string[];
  blockedTags: string[];
  executionPolicy: ExecutionPolicy;
  maxInstances?: number;
  /** `OverflowPolicy` (§9.6): absent means `Reject`. Only written with `maxInstances`. */
  overflowPolicy?: Exclude<OverflowPolicy, 'Reject'>;
  priority: number;
  /** `EffectTags` (§9.1): describe the effect, never granted; read to match a removal on application. Absent when none. */
  effectTags?: readonly string[];
  /** `RemoveEffectsWithTags` (§9.1 "Removal on application"); absent when the effect lists none. */
  removeEffectsWithTags?: readonly string[];
  /**
   * `ExpirationEffects` (§9.2 "Expiration effects"): the names of the effects applied to the target
   * when an instance expires, in listed order, a name listed twice kept twice. HasDuration only;
   * absent when the effect lists none. A name is resolved at the expiry, not here.
   */
  expirationEffects?: readonly string[];
  /** `EffectTags` lists `Gameplay.Effect.AuthoritativeOnly`: never applied speculatively (§13.7, §13.8.4). */
  authoritativeOnly?: boolean;
  /** `GameplayCues` (§12.2): cue tags, presentation only; absent when the effect lists none. */
  cues?: readonly string[];
  /** `GrantedAbilities` (§9.8): one grant per entry while an instance runs; absent when the effect lists none. */
  grantedAbilities?: readonly EffectAbilityGrant[];
  /**
   * `Executions` (§9.5): the `CalculatorClass` of each calculation, in declaration order; absent
   * when the effect lists none. The host registers the code of each name (`ControllerGroup.registerCalculation`).
   */
  executions?: readonly string[];
  /** `Area` (§17.3): the effect is applied to every anchor its query returns; absent for a single-target effect. */
  area?: AreaDefinition;
}

/** An effect's `Area` (§17.3, schema §9), with its defaults filled in. */
export interface AreaDefinition {
  shape: 'Sphere' | 'Cone';
  /** Sphere radius or cone range, evaluated once at application (§17.3 rule 2). */
  radius: Magnitude;
  /** Cone half-angle in degrees, 0 to 180; only for a Cone. */
  halfAngleDeg?: number;
  requireTags: readonly string[];
  excludeTags: readonly string[];
  /** Relative to the instigator (§17.3 rule 4). Default `ExcludeSelf`. */
  affiliation: 'Any' | 'Allied' | 'Hostile' | 'Neutral' | 'SelfOnly' | 'ExcludeSelf';
  /** 0: unbounded. */
  maxTargets: number;
}

/** One `GrantedAbilities` entry of an effect (§9.8 `AbilityGrant`), its `Level` defaulted to 1. */
export interface EffectAbilityGrant { ability: string; level: number; inputId?: string }

/** The `EffectTags` entry marking an effect only the server applies (§13.7). */
export const AUTHORITATIVE_ONLY_TAG = 'Gameplay.Effect.AuthoritativeOnly';

type Raw = Record<string, unknown>;

const IGNORED = new Set(['$schema', 'Metadata']);
const KNOWN = new Set(['Area', 'Name', 'DurationPolicy', 'Duration', 'Period', 'Modifiers', 'GrantedTags',
  'ApplicationRequiredTags', 'ApplicationBlockedTags', 'ExecutionPolicy', 'MaxInstances', 'OverflowPolicy', 'Priority', 'EffectTags', 'RemoveEffectsWithTags', 'ExpirationEffects', 'GameplayCues', 'GrantedAbilities', 'Executions']);
const OPERATIONS = new Set<Operation>(['Add', 'Multiply', 'AddPost', 'Override']);
const DURATION_POLICIES = new Set<DurationPolicy>(['Instant', 'HasDuration', 'Infinite']);
const EXECUTION_POLICIES = new Set<ExecutionPolicy>(['RunInParallel', 'RunInSequence', 'RunInMerge']);

const AB_FIELDS = new Set(['Type', 'BackingAttribute', 'Source', 'Coefficient', 'PreMultiplyAdditive', 'PostMultiplyAdditive', 'Snapshot']);

const SF_FIELDS = new Set(['Type', 'Value', 'Curve', 'CurveInput']);

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Converts an effect in entity-schema form (or the conformance corpus's simplified form) to an
 * `EffectDefinition`. A `Duration` or `Period` is a number or a `ScalableFloat` with a static
 * `Value`; a `Duration` or a modifier `Magnitude` may also be `AttributeBased` or a `ScalableFloat`
 * that reads a `Curve` (§9.4.2); a `Period` reads no curve. Anything this runtime
 * cannot express (`SetByCaller`, `CustomCalculation`, ...) throws, naming
 * the effect and the field.
 */
export function normalizeEffect(raw: unknown): EffectDefinition {
  if (!isObj(raw)) throw new UgasError('data-refused', `effect must be an object, got ${JSON.stringify(raw)}`);
  const name = raw.Name;
  if (typeof name !== 'string' || !name) throw new UgasError('data-refused', `effect has no Name: ${JSON.stringify(raw)}`);
  const fail = (field: string, why: string, code: RuntimeErrorCode = 'data-refused'): never => {
    throw new UgasError(code, `effect ${JSON.stringify(name)}: ${field}: ${why}`);
  };
  for (const key of Object.keys(raw)) {
    if (!IGNORED.has(key) && !KNOWN.has(key)) fail(key, 'unknown field');
  }

  const scalar = (v: unknown, field: string): number => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : fail(field, 'must be finite');
    if (!isObj(v)) return fail(field, `expected a number or a magnitude definition, got ${JSON.stringify(v)}`);
    if (v.Type !== 'ScalableFloat') return fail(field, `magnitude type ${JSON.stringify(v.Type)} is not supported here`, 'not-implemented');
    if ('Curve' in v) return fail(field, 'reads no curve (§9.4.2)');
    for (const k of Object.keys(v)) if (k !== 'Type' && k !== 'Value') fail(`${field}.${k}`, 'not supported on a static ScalableFloat', 'not-implemented');
    if (typeof v.Value !== 'number' || !Number.isFinite(v.Value)) return fail(field, 'ScalableFloat needs a finite Value');
    return v.Value;
  };
  const magnitude = (v: unknown, field: string): Magnitude => {
    if (isObj(v) && v.Type === 'ScalableFloat' && 'Curve' in v) {
      for (const k of Object.keys(v))
        if (!SF_FIELDS.has(k)) fail(`${field}.${k}`, 'not supported on a ScalableFloat', 'not-implemented');
      if ((v.CurveInput ?? 'Level') !== 'Level') fail(`${field}.CurveInput`, `only Level is supported, got ${JSON.stringify(v.CurveInput)}`, 'not-implemented');
      if (typeof v.Curve !== 'string' || !v.Curve) return fail(`${field}.Curve`, 'must be a curve name');
      if (v.Value !== undefined && (typeof v.Value !== 'number' || !Number.isFinite(v.Value))) fail(`${field}.Value`, 'must be a finite number');
      return { type: 'Curve', curve: v.Curve, ...(v.Value !== undefined && { value: v.Value as number }) };
    }
    if (!isObj(v) || v.Type !== 'AttributeBased') return scalar(v, field);
    for (const k of Object.keys(v))
      if (!AB_FIELDS.has(k)) fail(`${field}.${k}`, 'not a field of an AttributeBased magnitude');
    if (typeof v.BackingAttribute !== 'string' || !v.BackingAttribute) return fail(`${field}.BackingAttribute`, 'must be an attribute name');
    const num = (k: string, dflt: number): number => {
      const x = v[k] ?? dflt;
      return typeof x === 'number' && Number.isFinite(x) ? x : fail(`${field}.${k}`, 'must be a finite number');
    };
    const source = v.Source ?? 'Source';
    if (source !== 'Source' && source !== 'Target') fail(`${field}.Source`, `unknown value ${JSON.stringify(v.Source)}`);
    const snapshot = v.Snapshot ?? false;
    if (typeof snapshot !== 'boolean') fail(`${field}.Snapshot`, 'must be a boolean');
    return {
      type: 'AttributeBased', backingAttribute: v.BackingAttribute, source: source as 'Source' | 'Target',
      coefficient: num('Coefficient', 1), preMultiplyAdditive: num('PreMultiplyAdditive', 0),
      postMultiplyAdditive: num('PostMultiplyAdditive', 0), snapshot: snapshot as boolean,
    };
  };
  const tags = (field: string): string[] => {
    const v = raw[field] ?? [];
    if (!Array.isArray(v) || !v.every((t) => typeof t === 'string')) return fail(field, 'must be a list of tags');
    return v as string[];
  };

  const durationPolicy = raw.DurationPolicy as DurationPolicy;
  if (!DURATION_POLICIES.has(durationPolicy)) fail('DurationPolicy', `unknown value ${JSON.stringify(raw.DurationPolicy)}`);
  const executionPolicy = (raw.ExecutionPolicy ?? 'RunInParallel') as ExecutionPolicy;
  if (!EXECUTION_POLICIES.has(executionPolicy)) fail('ExecutionPolicy', `unknown value ${JSON.stringify(raw.ExecutionPolicy)}`);

  const def: EffectDefinition = {
    name, durationPolicy, executionPolicy, modifiers: [],
    grantedTags: tags('GrantedTags'),
    requiredTags: tags('ApplicationRequiredTags'),
    blockedTags: tags('ApplicationBlockedTags'),
    priority: 0,
  };
  const cues = tags('GameplayCues');
  if (cues.length) def.cues = [...new Set(cues)];
  const effectTags = tags('EffectTags');
  if (effectTags.length) def.effectTags = effectTags;
  if (effectTags.includes(AUTHORITATIVE_ONLY_TAG)) def.authoritativeOnly = true;
  const removes = tags('RemoveEffectsWithTags');
  if (removes.length) def.removeEffectsWithTags = removes;
  if (raw.ExpirationEffects !== undefined) {
    const list = raw.ExpirationEffects;
    if (!Array.isArray(list) || !list.every((n) => typeof n === 'string' && n.length > 0)) fail('ExpirationEffects', 'must be a list of effect names');
    // The schema allows the field on a HasDuration effect only (§9.2).
    if (durationPolicy !== 'HasDuration') fail('ExpirationEffects', 'only a HasDuration effect lists ExpirationEffects (§9.2)');
    if ((list as string[]).length) def.expirationEffects = [...(list as string[])];
  }
  if (raw.Priority !== undefined) {
    if (typeof raw.Priority !== 'number' || !Number.isFinite(raw.Priority)) fail('Priority', 'must be a number');
    def.priority = raw.Priority as number;
  }

  if (durationPolicy === 'HasDuration') {
    if (raw.Duration === undefined) fail('Duration', 'required for HasDuration');
    const duration = magnitude(raw.Duration, 'Duration');
    if (typeof duration === 'number' && duration <= 0) fail('Duration', 'must be positive');
    def.duration = duration;
  }
  if (raw.Period !== undefined && durationPolicy !== 'Instant') {
    const p = raw.Period;
    if (!isObj(p)) return fail('Period', 'must be an object');
    const period = scalar(p.Period, 'Period.Period');
    if (period <= 0) fail('Period.Period', 'must be positive');
    const eoa = p.ExecuteOnApplication ?? false;
    if (typeof eoa !== 'boolean') fail('Period.ExecuteOnApplication', 'must be a boolean');
    def.period = { period, executeOnApplication: eoa as boolean };
  }
  if (raw.MaxInstances !== undefined) {
    const n = raw.MaxInstances;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) fail('MaxInstances', 'must be a positive integer');
    def.maxInstances = n as number;
  }
  if (raw.OverflowPolicy !== undefined) {
    const o = raw.OverflowPolicy;
    if (o !== 'Reject' && o !== 'RefreshDuration' && o !== 'ReplaceOldest') fail('OverflowPolicy', `unknown value ${JSON.stringify(o)}`);
    // The schema requires MaxInstances with it (§9.6).
    if (raw.MaxInstances === undefined) fail('OverflowPolicy', 'requires MaxInstances');
    if (o !== 'Reject') def.overflowPolicy = o as Exclude<OverflowPolicy, 'Reject'>;
  }

  if (raw.GrantedAbilities !== undefined) {
    // An Instant effect is never active, so it cannot grant (§9.8); the schema refuses the key.
    if (durationPolicy === 'Instant') fail('GrantedAbilities', 'an Instant effect grants no ability (§9.8)');
    const list = raw.GrantedAbilities;
    if (!Array.isArray(list)) return fail('GrantedAbilities', 'must be a list');
    const grants = list.map((g: unknown, i): EffectAbilityGrant => {
      const field = `GrantedAbilities[${i}]`;
      if (!isObj(g)) return fail(field, 'must be an object');
      for (const k of Object.keys(g)) if (k !== 'AbilityClass' && k !== 'Level' && k !== 'InputID') fail(`${field}.${k}`, 'unknown field');
      if (typeof g.AbilityClass !== 'string' || !g.AbilityClass) return fail(`${field}.AbilityClass`, 'must be an ability Name');
      const level = g.Level ?? 1;
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 1) fail(`${field}.Level`, 'must be an integer >= 1');
      if (g.InputID !== undefined && typeof g.InputID !== 'string') fail(`${field}.InputID`, 'must be a string');
      return { ability: g.AbilityClass, level: level as number, ...(g.InputID !== undefined && { inputId: g.InputID as string }) };
    });
    if (grants.length) def.grantedAbilities = grants;
  }

  if (raw.Executions !== undefined) {
    const list = raw.Executions;
    if (!Array.isArray(list)) return fail('Executions', 'must be a list');
    const names = list.map((x: unknown, i): string => {
      if (!isObj(x)) return fail(`Executions[${i}]`, 'must be an object');
      for (const k of Object.keys(x)) if (k !== 'CalculatorClass') fail(`Executions[${i}].${k}`, 'unknown field');
      if (typeof x.CalculatorClass !== 'string' || !x.CalculatorClass) return fail(`Executions[${i}].CalculatorClass`, 'must be a calculation name');
      return x.CalculatorClass;
    });
    if (names.length) def.executions = names;
  }

  if (raw.Area !== undefined) def.area = area(raw.Area, magnitude, fail);

  const mods = raw.Modifiers ?? [];
  if (!Array.isArray(mods)) return fail('Modifiers', 'must be a list');
  mods.forEach((m: unknown, i) => {
    const field = `Modifiers[${i}]`;
    if (!isObj(m)) return fail(field, 'must be an object');
    if (typeof m.Attribute !== 'string') fail(`${field}.Attribute`, 'must be a string');
    if (!OPERATIONS.has(m.Operation as Operation)) fail(`${field}.Operation`, `unknown operation ${JSON.stringify(m.Operation)}`);
    if (m.Channel !== undefined && typeof m.Channel !== 'string') fail(`${field}.Channel`, 'must be a string');
    const mod: EffectModifier = {
      attribute: m.Attribute as string,
      operation: m.Operation as Operation,
      magnitude: magnitude(m.Magnitude, `${field}.Magnitude`),
    };
    if (m.Channel !== undefined) mod.channel = m.Channel as string;
    def.modifiers.push(mod);
  });
  return def;
}

const TAG = /^[A-Z][a-zA-Z0-9]*(\.[A-Z][a-zA-Z0-9]*)*$/;
const AREA_FIELDS = new Set(['Shape', 'Radius', 'HalfAngleDeg', 'RequireTags', 'ExcludeTags', 'Affiliation', 'MaxTargets']);
const AFFILIATIONS = new Set(['Any', 'Allied', 'Hostile', 'Neutral', 'SelfOnly', 'ExcludeSelf']);

/** An effect's `Area` (§17.3), with every check the schema makes. */
function area(a: unknown, magnitude: (v: unknown, field: string) => Magnitude, fail: (field: string, why: string) => never): AreaDefinition {
  if (!isObj(a)) return fail('Area', 'must be an object');
  for (const k of Object.keys(a)) if (!AREA_FIELDS.has(k)) fail(`Area.${k}`, 'unknown field');
  const shape = a.Shape;
  if (shape !== 'Sphere' && shape !== 'Cone') return fail('Area.Shape', `must be Sphere or Cone, got ${JSON.stringify(shape)}`);
  if (a.Radius === undefined) fail('Area.Radius', `required for a ${shape}`);
  // The schema puts a positive minimum on a static radius, and on the Value of a ScalableFloat.
  if (isObj(a.Radius) && a.Radius.Value !== undefined && typeof a.Radius.Value === 'number' && !(a.Radius.Value > 0)) fail('Area.Radius.Value', 'must be positive');
  const radius = magnitude(a.Radius, 'Area.Radius');
  if (typeof radius === 'number' && !(radius > 0)) fail('Area.Radius', 'must be positive');
  const tags = (k: string): string[] => {
    const v = a[k] ?? [];
    if (!Array.isArray(v) || !v.every((t) => typeof t === 'string' && TAG.test(t))) return fail(`Area.${k}`, 'must be a list of tags');
    return v as string[];
  };
  const affiliation = a.Affiliation ?? 'ExcludeSelf';
  if (typeof affiliation !== 'string' || !AFFILIATIONS.has(affiliation)) fail('Area.Affiliation', `unknown value ${JSON.stringify(a.Affiliation)}`);
  const maxTargets = a.MaxTargets ?? 0;
  if (typeof maxTargets !== 'number' || !Number.isInteger(maxTargets) || maxTargets < 0) fail('Area.MaxTargets', 'must be an integer >= 0');
  const def: AreaDefinition = {
    shape, radius, requireTags: tags('RequireTags'), excludeTags: tags('ExcludeTags'),
    affiliation: affiliation as AreaDefinition['affiliation'], maxTargets: maxTargets as number,
  };
  if (shape === 'Cone') {
    const h = a.HalfAngleDeg;
    if (h === undefined) fail('Area.HalfAngleDeg', 'required for a Cone');
    if (typeof h !== 'number' || !(h >= 0 && h <= 180)) return fail('Area.HalfAngleDeg', 'must be a number from 0 to 180');
    def.halfAngleDeg = h;
  } else if (a.HalfAngleDeg !== undefined) {
    // The schema allows it on a Sphere ("Cone shape only" is a description); a Sphere does not read it.
    const h = a.HalfAngleDeg;
    if (typeof h !== 'number' || !(h >= 0 && h <= 180)) fail('Area.HalfAngleDeg', 'must be a number from 0 to 180');
  }
  return def;
}
