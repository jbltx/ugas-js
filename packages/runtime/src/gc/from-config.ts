// A Gameplay Controller created from a `gameplay_controller` configuration (§4.3, §4.6, §6.2).
import { errorCode, isDataErrorCode, rethrown, UgasError } from '../errors.ts';
import { gameCurves, longEntry, type Entity, type Game } from '../game.ts';
import type { AttributeDefinition } from './attributes.ts';
import { GameplayController, type ControllerOptions } from './controller.ts';

export interface ControllerFromConfigOptions {
  /** Base Values applied after the configuration's own. */
  baseValues?: Readonly<Record<string, number>>;
  /** Default true: apply the configuration's `StartupEffects` at t = 0, in declared order, each at its `Level`. */
  startupEffects?: boolean;
  /**
   * Effect definitions to register instead of the game's own (raw entities or normalised).
   * Without it, the game's `gameplay_effect` entities are looked up by `Name` when first applied.
   */
  effects?: readonly unknown[];
  /** Looks up an effect missing from `effects` (used with `effects`; without `effects` the game's own are looked up). */
  resolveEffect?: (name: string) => unknown;
  /** Default true: grant the configuration's `GrantedAbilities`, in declared order, with their `Level` and `InputID`. */
  grantAbilities?: boolean;
  /** Restrict the controller to these attributes. A bound on a dropped attribute throws. */
  attributes?: readonly string[];
  /**
   * Passed to the controller: its group, anchor and `Team` (§9.3 rule 4, §17.1, §17.2). A `team`
   * given here replaces the configuration's `Team` (§17.2 "Team model" rule 1).
   */
  /** Without a group, the controller reads the game's `curve` entities (§9.4.2); a group brings its own. */
  group?: ControllerOptions['group'];
  anchor?: ControllerOptions['anchor'];
  /** Passed to the controller: its anchor's orientation (§17.1). */
  orientation?: ControllerOptions['orientation'];
  team?: string;
  /** The Seed of the controller stream (§9.5 rule 5, `ControllerOptions.seed`). */
  seed?: string;
}

const isObj = (v: unknown): v is Entity => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Builds a controller from the configuration named `controllerName` (§4.3):
 * 1. its attributes are those of the attribute sets it registers, in set then declaration order, at
 *    the set's `DefaultBaseValue` unless the configuration gives a `BaseValue`, with the set's
 *    `Clamping`;
 * 2. its `OwnedTags` are one grant of a generated Infinite effect (§9.7);
 * 3. its `StartupEffects` are applied at t = 0, in declared order, each at its entry's `Level`
 *    (1 when none, §4.6, §9.9);
 * 4. its `GrantedAbilities` are granted in declared order, keeping `Level` and `InputID` on the
 *    grant; the game's `gameplay_ability` entities are looked up by `AbilityClass`. An ability this
 *    runtime refuses (an extension task type, §10.7; a cost or cooldown of the wrong kind, §8.3; an
 *    `AbilityClass` the game does not define) does not stop the initialisation: the controller
 *    is created without it and lists it in `refusedGrants()` (§4.3);
 * 5. the `GrantedAbilities` of each game effect that grants are read: an entry whose ability the
 *    runtime refuses is listed in `refusedGrants()` once, with its `effect` (§9.8 rule 7).
 * Throws on anything it cannot resolve, naming the configuration.
 */
export function controllerFromConfig(game: Game, controllerName: string, options: ControllerFromConfigOptions = {}): GameplayController {
  const where = `controller ${JSON.stringify(controllerName)}`;
  const fail = (why: string, cause?: unknown): never => {
    throw cause === undefined ? new UgasError('data-refused', `${where}: ${why}`) : rethrown(`${where}: ${why}`, cause);
  };
  const config = game.byType.gameplay_controller?.[controllerName];
  if (!config) return fail('no gameplay_controller configuration with this Name');
  const sets = game.byType.attribute_set ?? {};

  const attributes = new Map<string, AttributeDefinition>();
  const registrations: unknown = config.AttributeSets ?? [];
  if (!Array.isArray(registrations)) return fail('AttributeSets must be a list');
  // §4.6: a string entry is its long form, so every check below is the long form's.
  registrations.forEach((short: unknown, i) => {
    const reg = longEntry(short, 'Name');
    if (!isObj(reg) || typeof reg.Name !== 'string') return fail(`AttributeSets[${i}] names no set`);
    const set = sets[reg.Name];
    if (!set) return fail(`AttributeSets[${i}]: no attribute_set named ${JSON.stringify(reg.Name)}`);
    for (const dep of (set.Dependencies ?? []) as string[])
      if (!sets[dep]) fail(`attribute set ${JSON.stringify(reg.Name)} depends on unknown set ${JSON.stringify(dep)} (§6.4)`);
    const own = new Set<string>();
    for (const a of set.Attributes as Entity[]) {
      if (attributes.has(a.Name)) fail(`attribute ${JSON.stringify(a.Name)} is declared by two registered sets`);
      const def: AttributeDefinition = { Name: a.Name, BaseValue: a.DefaultBaseValue };
      if (a.Clamping) def.Clamping = { ...a.Clamping };
      attributes.set(a.Name, def);
      own.add(a.Name);
    }
    const overrides: unknown = reg.Attributes ?? [];
    if (!Array.isArray(overrides)) return fail(`AttributeSets[${i}].Attributes must be a list`);
    for (const o of overrides) {
      if (!isObj(o) || typeof o.Name !== 'string') return fail(`AttributeSets[${i}].Attributes: an entry names no attribute`);
      if (!own.has(o.Name)) fail(`AttributeSets[${i}] sets ${JSON.stringify(o.Name)}, which set ${JSON.stringify(reg.Name)} does not declare`);
      if (o.BaseValue !== undefined) {
        if (typeof o.BaseValue !== 'number' || !Number.isFinite(o.BaseValue)) fail(`${o.Name}: BaseValue must be a finite number`);
        attributes.get(o.Name)!.BaseValue = o.BaseValue;
      }
    }
  });

  for (const [name, value] of Object.entries(options.baseValues ?? {})) {
    const def = attributes.get(name);
    if (!def) fail(`baseValues names unknown attribute ${JSON.stringify(name)}`);
    def!.BaseValue = value;
  }

  let list = [...attributes.values()];
  if (options.attributes) {
    const keep = new Set(options.attributes);
    for (const n of keep) if (!attributes.has(n)) fail(`attributes names unknown attribute ${JSON.stringify(n)}`);
    list = list.filter((a) => keep.has(a.Name));
    for (const a of list)
      for (const b of [a.Clamping?.Min, a.Clamping?.Max])
        if (typeof b === 'string' && !keep.has(b))
          fail(`attribute ${JSON.stringify(a.Name)} is bounded by ${JSON.stringify(b)}, which the restriction drops`);
  }

  // §4.6: startup effects are `StartupEffects`; the old `ActiveEffects` key is refused, not read.
  if (config.ActiveEffects !== undefined) fail('ActiveEffects is not a configuration field: startup effects are StartupEffects (§4.6)');

  const ownedTags: unknown = config.OwnedTags ?? [];
  if (!Array.isArray(ownedTags) || !ownedTags.every((t) => typeof t === 'string')) return fail('OwnedTags must be a list of tags');

  // §4.6, §17.2: the configuration's `Team`, unless the creator names another. The controller
  // checks it is a non-empty string.
  const team: unknown = options.team ?? config.Team;
  if (team !== undefined && typeof team !== 'string') return fail(`Team must be a non-empty string, got ${JSON.stringify(team)}`);

  const effects = game.byType.gameplay_effect ?? {};
  const abilities = game.byType.gameplay_ability ?? {};
  const gc = new GameplayController({
    attributes: list,
    ownedTags,
    ...(options.effects
      ? { effects: options.effects, ...(options.resolveEffect && { resolveEffect: options.resolveEffect }) }
      : { resolveEffect: (name: string) => (Object.hasOwn(effects, name) ? effects[name] : undefined) }),
    resolveAbility: (name: string) => (Object.hasOwn(abilities, name) ? abilities[name] : undefined),
    ...(options.group ? { group: options.group } : { curves: gameCurves(game) }),
    ...(options.anchor && { anchor: options.anchor }),
    ...(options.orientation && { orientation: options.orientation }),
    ...(team !== undefined && { team }),
    ...(options.seed !== undefined && { seed: options.seed }),
  });

  if (options.grantAbilities ?? true) {
    const granted: unknown = config.GrantedAbilities ?? [];
    if (!Array.isArray(granted)) return fail('GrantedAbilities must be a list');
    granted.forEach((short: unknown, i) => {
      const entry = longEntry(short, 'AbilityClass');
      if (!isObj(entry) || typeof entry.AbilityClass !== 'string') return fail(`GrantedAbilities[${i}] names no AbilityClass`);
      const level = entry.Level ?? 1;
      if (typeof level !== 'number' || !Number.isFinite(level)) fail(`GrantedAbilities[${i}].Level must be a number`);
      if (entry.InputID !== undefined && typeof entry.InputID !== 'string') fail(`GrantedAbilities[${i}].InputID must be a string`);
      // A refusal returns null and is recorded on the controller; only a programming error throws.
      try {
        gc.grantAbility(entry.AbilityClass, { level: level as number, ...(entry.InputID !== undefined && { inputId: entry.InputID as string }) });
      } catch (e) {
        fail(`GrantedAbilities[${i}] (${entry.AbilityClass}): ${e instanceof Error ? e.message : String(e)}`, e);
      }
    });
    // The state the controller is created with holds these grants (§4.3 step 4): a group's run
    // trace records it again once they are made.
    if (granted.length) options.group?.observer?.created(gc);
  }

  // §9.8 rule 7: an effect entry whose ability the runtime refuses is reported once, at load, and
  // left out of every application. Each game effect that grants is read now; one this runtime
  // cannot read is refused when it is applied, as before.
  if (!options.effects)
    for (const [name, raw] of Object.entries(effects)) {
      if ((raw as { GrantedAbilities?: unknown }).GrantedAbilities === undefined) continue;
      try {
        gc.checkEffectGrants(name);
      } catch (e) {
        if (!isDataErrorCode(errorCode(e))) throw e;
      }
    }

  if (options.startupEffects ?? true) {
    const startup: unknown = config.StartupEffects ?? [];
    if (!Array.isArray(startup)) return fail('StartupEffects must be a list');
    startup.forEach((short: unknown, i) => {
      const entry = longEntry(short, 'EffectClass');
      if (!isObj(entry) || typeof entry.EffectClass !== 'string') return fail(`StartupEffects[${i}] names no EffectClass`);
      const level = entry.Level ?? 1;
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 1) fail(`StartupEffects[${i}].Level must be an integer >= 1 (§9.9)`);
      try {
        // Spec gap: one with an `Area` is self-applied and queries now (§17.3 rules 1 and 3), so it
        // finds only the controllers of the group created before this one.
        gc.applyEffect(entry.EffectClass, { level: level as number });
      } catch (e) {
        fail(`StartupEffects[${i}] (${entry.EffectClass}): ${e instanceof Error ? e.message : String(e)}`, e);
      }
    });
  }
  return gc;
}
