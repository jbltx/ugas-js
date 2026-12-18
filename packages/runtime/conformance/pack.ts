// The `pack` world of a core conformance scenario (conformance/core/README.md, "pack"): the
// controller is built from a genre pack's real entity files. The corpus-only conversions live
// here; the runtime itself (controllerFromConfig, normalizeEffect) never drops behaviour.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fileUrl } from '@ugas/spec';
import { loadGame, type Entity, type Game } from '../src/game.ts';
import type { ControllerOptions, GameplayController } from '../src/gc/controller.ts';
import { controllerFromConfig } from '../src/gc/from-config.ts';
import type { CoreScenario } from './adapter.ts';

export interface PackSpec {
  name: string;
  controller: string;
  attributes?: string[];
  base_values?: Record<string, number>;
  startup_effects?: boolean;
}

/** Fields converted to the neutral shape, and fields that cannot change one controller's attribute or tag state. */
const CONVERTED = new Set(['Name', 'DurationPolicy', 'Duration', 'Period', 'Modifiers', 'GrantedTags',
  'ApplicationRequiredTags', 'ApplicationBlockedTags', 'ExecutionPolicy', 'MaxInstances', 'Priority']);
const INERT = new Set(['$schema', 'EffectTags', 'GameplayCues', 'Metadata']);
const ATTRIBUTE_BASED = new Set(['Type', 'BackingAttribute', 'Source', 'Coefficient',
  'PreMultiplyAdditive', 'PostMultiplyAdditive', 'Snapshot']);

const packs = new Map<string, Game>();

/** Every document of every `genres/<name>/entities/*.yaml` file, through the runtime's loader. */
export function loadPack(name: string): Game {
  const cached = packs.get(name);
  if (cached) return cached;
  const dir = fileURLToPath(fileUrl(`genres/${name}/entities`));
  const files = readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort()
    .map((f) => ({ path: `genres/${name}/entities/${f}`, text: readFileSync(`${dir}/${f}`, 'utf8') }));
  const { game, issues } = loadGame(files);
  if (issues.length) throw new Error(`genre pack ${JSON.stringify(name)}: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  const seen = new Set<string>();
  for (const { entity } of game.entities) {
    if (typeof entity.Name !== 'string') continue;
    const key = `${entity.$schema}#${entity.Name}`;
    if (seen.has(key)) throw new Error(`genre pack ${JSON.stringify(name)}: two entities of ${entity.$schema} named ${JSON.stringify(entity.Name)}`);
    seen.add(key);
  }
  packs.set(name, game);
  return game;
}

/** What the driver gives a controller it creates: its group, anchor and `team` (engine part "Several controllers"). */
export type PackPlacement = Pick<ControllerOptions, 'group' | 'anchor' | 'team'>;

/**
 * Builds one of the scenario's controllers from its pack, applying the README's rules: the single
 * `pack` controller, or one `pack.controllers` entry given as `spec`. Throws on what the reference
 * adapter refuses.
 */
export function packController(s: CoreScenario, spec: PackSpec = s.pack as unknown as PackSpec, placement: PackPlacement = {}): GameplayController {
  const where = `${s.id}: pack ${JSON.stringify(spec.name)}`;
  const fail = (why: string): never => {
    throw new Error(`${where}: ${why}`);
  };
  const game = loadPack(s.pack!.name);
  const config = game.byType.gameplay_controller?.[spec.controller] ?? fail(`no controller named ${JSON.stringify(spec.controller)}`);
  const startupEffects = spec.startup_effects ?? true;
  const options = {
    ...(spec.attributes ? { attributes: spec.attributes } : {}),
    ...(spec.base_values ? { baseValues: spec.base_values } : {}),
  };

  // The attributes in scope, with their bounds and Base Values, from the runtime itself (it also
  // checks that a restriction is closed).
  const probe = controllerFromConfig(game, spec.controller, { ...options, startupEffects: false, grantAbilities: false, effects: [] });
  const scope = new Set(probe.attributeNames);

  const used = new Set<string>();
  if (startupEffects)
    for (const entry of (config.ActiveEffects ?? []) as Entity[]) {
      if (typeof entry?.EffectClass !== 'string') fail(`startup effect entry ${JSON.stringify(entry)} names no EffectClass`);
      used.add(entry.EffectClass);
    }
  for (const e of s.timeline) if (e.apply !== undefined) used.add(e.apply);
  for (const e of s.expect) if (e.check === 'affordable') used.add(e.cost);

  const effects = [...used].sort().map((name) => {
    const doc = game.byType.gameplay_effect?.[name] ?? fail(`no effect named ${JSON.stringify(name)}`);
    const refused = Object.keys(doc).filter((k) => !CONVERTED.has(k) && !INERT.has(k)).sort();
    if (refused.length)
      fail(`effect ${JSON.stringify(name)} uses ${refused.join(', ')}, which a core scenario cannot model (an engine seam or a multi-controller feature)`);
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
        fail(`${at}: cannot model AttributeBased magnitude ${JSON.stringify(mag)} (backing attribute must be in the scenario's attributes)`);
      if (written.has(mag.BackingAttribute))
        fail(`${at}: backing attribute ${JSON.stringify(mag.BackingAttribute)} is modified by an effect of this scenario; a live magnitude is not pinned by the corpus`);
      const clamp = registeredClamping(game, config, mag.BackingAttribute) ?? {};
      if (typeof clamp.Min === 'string' || typeof clamp.Max === 'string')
        fail(`${at}: backing attribute ${JSON.stringify(mag.BackingAttribute)} has an attribute-referenced bound`);
    }

  // An ability's cost, cooldown and task effects (series E, "Ability activation") are the pack's
  // own entities, looked up when first applied: the runtime throws only on what it applies.
  const effectDocs = game.byType.gameplay_effect ?? {};
  const activates = s.timeline.some((e) => e.activate !== undefined);
  return controllerFromConfig(game, spec.controller, {
    ...options, ...placement, startupEffects, effects,
    ...(activates && { resolveEffect: (name: string) => (Object.hasOwn(effectDocs, name) ? effectDocs[name] : undefined) }),
  });
}

/** The `Clamping` of an attribute, from the registered set that declares it. */
function registeredClamping(game: Game, config: Entity, attribute: string): { Min?: unknown; Max?: unknown } | undefined {
  for (const reg of (config.AttributeSets ?? []) as Entity[])
    for (const a of (game.byType.attribute_set?.[reg.Name]?.Attributes ?? []) as Entity[])
      if (a.Name === attribute) return a.Clamping;
  return undefined;
}
