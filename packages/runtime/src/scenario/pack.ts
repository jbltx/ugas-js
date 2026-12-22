// The `pack` world of a core conformance scenario (conformance/core/README.md, "pack"): a
// controller built from real entity files, given as a loaded `Game`. The README's conversions live
// here; the runtime itself (controllerFromConfig, normalizeEffect) never drops behaviour.
import { UgasError } from '../errors.ts';
import { longEntry, type Entity, type Game, type Issue } from '../game.ts';
import type { ControllerOptions, GameplayController } from '../gc/controller.ts';
import { controllerFromConfig } from '../gc/from-config.ts';
import { ScenarioError, type CoreScenario } from './types.ts';

export interface PackSpec {
  name: string;
  controller: string;
  attributes?: string[];
  base_values?: Record<string, number>;
  startup_effects?: boolean;
}

/**
 * Fields converted to the neutral shape, and fields that cannot change one controller's attribute or tag state.
 * `Area` is kept: an apply entry of such an effect hits what its query returns, from the entry's
 * target (README, "Several controllers"); the reference adapter's refusal is its own limit.
 */
const CONVERTED = new Set(['Name', 'DurationPolicy', 'Duration', 'Period', 'Modifiers', 'GrantedTags',
  'ApplicationRequiredTags', 'ApplicationBlockedTags', 'ExecutionPolicy', 'MaxInstances', 'OverflowPolicy', 'Priority', 'GrantedAbilities', 'Area',
  // `Executions` names host code (§9.5); one nobody registered is refused when it runs (`unknown-calculation`).
  'Executions',
  // Cue tags (§12.4): notifications only, observed by a `cues` or `active_cues` check.
  'GameplayCues',
  // Removal on application (§9.1): `EffectTags` is never granted, only read to match a removal.
  'EffectTags', 'RemoveEffectsWithTags',
  // Applied at an expiry (§9.2): names of effects of the pack, resolved when the instance expires.
  'ExpirationEffects']);
const INERT = new Set(['$schema', 'Metadata']);
const ATTRIBUTE_BASED = new Set(['Type', 'BackingAttribute', 'Source', 'Coefficient',
  'PreMultiplyAdditive', 'PostMultiplyAdditive', 'Snapshot']);

/** Two entities of one type with one `Name`: the README finds entities by `$schema` and `Name`, so a pack must not have them. */
export function duplicateNames(game: Game): Issue[] {
  const seen = new Set<string>();
  const issues: Issue[] = [];
  for (const { path, entity } of game.entities) {
    if (typeof entity.Name !== 'string') continue;
    const key = `${entity.$schema}#${entity.Name}`;
    if (seen.has(key)) issues.push({ path, message: `two entities of ${entity.$schema} named ${JSON.stringify(entity.Name)}` });
    seen.add(key);
  }
  return issues;
}

/** What the driver gives a controller it creates: its group, anchor, and `team` (engine part "Several controllers"). */
export type PackPlacement = Pick<ControllerOptions, 'group' | 'anchor' | 'team'>;

/**
 * Builds one of the scenario's controllers from `game`, applying the README's rules: the single
 * `pack` controller, or one `pack.controllers` entry given as `spec`. `pack.name` only labels
 * messages. Throws a `ScenarioError` for a name the game does not have, and a `not-implemented`
 * `UgasError` for what the README says the adapter refuses.
 */
export function packController(s: CoreScenario, game: Game, spec: PackSpec = s.pack as unknown as PackSpec,
  placement: PackPlacement = {}): GameplayController {
  const where = `${s.id}: pack ${JSON.stringify(spec.name)}`;
  const missing = (why: string): never => {
    throw new ScenarioError('scenario-missing', `${where}: ${why}`);
  };
  const refuse = (why: string): never => {
    throw new UgasError('not-implemented', `${where}: ${why}`);
  };
  const config = game.byType.gameplay_controller?.[spec.controller] ?? missing(`no controller named ${JSON.stringify(spec.controller)}`);
  const startupEffects = spec.startup_effects ?? true;
  const options = {
    ...(spec.attributes ? { attributes: spec.attributes } : {}),
    ...(spec.base_values ? { baseValues: spec.base_values } : {}),
  };

  // The scenario's attribute names must be the controller's.
  const registered = new Set(controllerFromConfig(game, spec.controller,
    { startupEffects: false, grantAbilities: false, effects: [] }).attributeNames);
  for (const n of [...(spec.attributes ?? []), ...Object.keys(spec.base_values ?? {})])
    if (!registered.has(n)) missing(`controller ${JSON.stringify(spec.controller)} has no attribute ${JSON.stringify(n)}`);

  // The attributes in scope, with their bounds and Base Values, from the runtime itself (it also
  // checks that a restriction is closed).
  const probe = controllerFromConfig(game, spec.controller, { ...options, startupEffects: false, grantAbilities: false, effects: [] });
  const scope = new Set(probe.attributeNames);

  const used = new Set<string>();
  if (startupEffects)
    for (const short of (config.StartupEffects ?? []) as unknown[]) {
      const entry = longEntry(short, 'EffectClass') as Entity | null;
      if (typeof entry?.EffectClass !== 'string')
        throw new UgasError('data-refused', `${where}: startup effect entry ${JSON.stringify(entry)} names no EffectClass`);
      used.add(entry.EffectClass);
    }
  for (const e of s.timeline) if (e.apply !== undefined) used.add(e.apply);
  for (const e of s.expect) if (e.check === 'affordable') used.add(e.cost);

  const effects = [...used].sort().map((name) => {
    const doc = game.byType.gameplay_effect?.[name] ?? missing(`no effect named ${JSON.stringify(name)}`);
    const refused = Object.keys(doc).filter((k) => !CONVERTED.has(k) && !INERT.has(k)).sort();
    if (refused.length)
      refuse(`effect ${JSON.stringify(name)} uses ${refused.join(', ')}, which a core scenario cannot model (an engine seam or a multi-controller feature)`);
    const effect: Entity = Object.fromEntries(Object.entries(doc).filter(([k]) => CONVERTED.has(k)));
    // Modifiers on attributes outside the scope are dropped: bounds are closed over the scope, and
    // AttributeBased backing attributes are checked below, so they cannot reach an in-scope one.
    effect.Modifiers = ((doc.Modifiers ?? []) as Entity[]).filter((m) => scope.has(m.Attribute));
    return effect;
  });

  // The README accepts an AttributeBased magnitude only when it is constant for the whole
  // scenario. The runtime still evaluates it; this only refuses what the corpus cannot pin. It is a
  // limit of the reference adapter, so it does not apply to series E (README, "Engine parts").
  const written = new Set(effects.flatMap((e) => (e.Modifiers as Entity[]).map((m) => m.Attribute as string)));
  for (const e of s.series === 'E' ? [] : effects)
    for (const m of e.Modifiers as Entity[]) {
      const mag = m.Magnitude;
      if (typeof mag !== 'object' || mag === null || mag.Type !== 'AttributeBased') continue;
      const at = `${e.Name} on ${m.Attribute}`;
      const extra = Object.keys(mag).filter((k) => !ATTRIBUTE_BASED.has(k));
      if (extra.length || !scope.has(mag.BackingAttribute))
        refuse(`${at}: cannot model AttributeBased magnitude ${JSON.stringify(mag)} (backing attribute must be in the scenario's attributes)`);
      if (written.has(mag.BackingAttribute))
        refuse(`${at}: backing attribute ${JSON.stringify(mag.BackingAttribute)} is modified by an effect of this scenario; a live magnitude is not pinned by the corpus`);
      const clamp = registeredClamping(game, config, mag.BackingAttribute) ?? {};
      if (typeof clamp.Min === 'string' || typeof clamp.Max === 'string')
        refuse(`${at}: backing attribute ${JSON.stringify(mag.BackingAttribute)} has an attribute-referenced bound`);
    }

  // An ability's cost, cooldown and task effects are the pack's own entities. The runtime reads the
  // cost and cooldown's DurationPolicy and GrantedTags when it grants (§8.3), and normalizes an
  // effect only when it first applies it.
  const effectDocs = game.byType.gameplay_effect ?? {};
  return controllerFromConfig(game, spec.controller, {
    ...options, ...placement, startupEffects, effects,
    resolveEffect: (name: string) => (Object.hasOwn(effectDocs, name) ? effectDocs[name] : undefined),
  });
}

/** The `Clamping` of an attribute, from the registered set that declares it. */
function registeredClamping(game: Game, config: Entity, attribute: string): { Min?: unknown; Max?: unknown } | undefined {
  for (const reg of ((config.AttributeSets ?? []) as unknown[]).map((r) => longEntry(r, 'Name') as Entity))
    for (const a of (game.byType.attribute_set?.[reg.Name]?.Attributes ?? []) as Entity[])
      if (a.Name === attribute) return a.Clamping;
  return undefined;
}
