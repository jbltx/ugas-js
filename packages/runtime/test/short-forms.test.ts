// Short forms (§4.6, §9.4.2): a string controller entry, and a number magnitude, are the same
// document as their long form, so the runtime reads them alike.
import { describe, expect, test } from 'vitest';
import { controllerFromConfig, createWorld, GameplayController, loadGame, normalizeEffect, type Game } from '../src/index.ts';
import { attributeSetsOf, captureController } from '../src/persistence.ts';
import { packController } from '../src/scenario/pack.ts';
import type { CoreScenario } from '../src/scenario/types.ts';
import { arenaFiles } from './helpers.ts';

const base = loadGame(arenaFiles()).game;

const regen = { Name: 'GE_Regen', DurationPolicy: 'HasDuration', Duration: 4, Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: 1 }] };
const armor = { Name: 'GE_Armor', DurationPolicy: 'Infinite', Modifiers: [{ Attribute: 'Armor', Operation: 'Add', Magnitude: 2 }] };

/** The arena game, with these controller configurations and two more effects, in memory (no schema check). */
function gameWith(configs: Record<string, unknown>[]): Game {
  const byType = { ...base.byType };
  byType.gameplay_controller = { ...byType.gameplay_controller };
  for (const c of configs) byType.gameplay_controller[c.Name as string] = c;
  byType.gameplay_effect = { ...byType.gameplay_effect, GE_Regen: regen, GE_Armor: armor };
  return { entities: [...base.entities, ...configs.map((entity) => ({ path: 'mem.yaml', entity })),
    { path: 'mem.yaml', entity: regen }, { path: 'mem.yaml', entity: armor }], byType };
}

// controller_short_forms.yaml, on the arena's names: a string and an object entry mixed in each list.
const short = {
  Name: 'Short',
  AttributeSets: ['VitalStatsSet', { Name: 'CombatStatsSet', Attributes: [{ Name: 'Armor', BaseValue: 3 }] }],
  GrantedAbilities: ['FireballAbility', { AbilityClass: 'FireballAbility', Level: 2, InputID: 'Fire' }],
  StartupEffects: ['GE_Regen', { EffectClass: 'GE_Armor', Level: 1 }],
};
const long = {
  Name: 'Long',
  OwnerActor: {},
  AttributeSets: [{ Name: 'VitalStatsSet' }, { Name: 'CombatStatsSet', Attributes: [{ Name: 'Armor', BaseValue: 3 }] }],
  GrantedAbilities: [{ AbilityClass: 'FireballAbility' }, { AbilityClass: 'FireballAbility', Level: 2, InputID: 'Fire' }],
  StartupEffects: [{ EffectClass: 'GE_Regen' }, { EffectClass: 'GE_Armor', Level: 1 }],
};

function observe(game: Game, name: string) {
  const gc = controllerFromConfig(game, name);
  const values = () => gc.attributeNames.map((a) => [a, gc.baseValue(a), gc.currentValue(a)]);
  const at0 = { values: values(), grants: gc.grantedAbilities(), refused: gc.refusedGrants(), active: gc.activeEffects() };
  gc.advance(5);
  const snap = captureController(gc, { ownerActorId: 'x', attributeSets: attributeSetsOf(game, name) });
  return { at0, values: values(), active: gc.activeEffects(), events: gc.events.map((e) => ({ ...e })), snap, sets: attributeSetsOf(game, name) };
}

describe('§4.6: string entries in a controller configuration', () => {
  test('a configuration with string entries and no OwnerActor behaves as its long form', () => {
    const game = gameWith([short, long]);
    const a = observe(game, 'Short');
    const b = observe(game, 'Long');
    expect(a).toEqual(b);
    expect(a.at0.grants.map((g) => [g.ability, g.level])).toEqual([['FireballAbility', 1], ['FireballAbility', 2]]);
    expect(a.at0.active.map((e) => e.effect)).toEqual(expect.arrayContaining(['GE_Regen', 'GE_Armor']));
    expect(a.active.map((e) => e.effect)).not.toContain('GE_Regen'); // expired at 4
    expect(a.sets.map((s) => s.name)).toEqual(['VitalStatsSet', 'CombatStatsSet']);
  });

  test('an unknown set, ability or effect is refused the same way in both spellings', () => {
    const msg = (field: string, s: unknown, l: unknown) => {
      const run = (entry: unknown) => {
        const game = gameWith([{ Name: 'C', AttributeSets: ['VitalStatsSet'], [field]: [entry] }]);
        try { const gc = controllerFromConfig(game, 'C'); return JSON.stringify(gc.refusedGrants()); } catch (e) { return (e as Error).message; }
      };
      const x = run(s);
      expect(x).toBe(run(l));
      return x;
    };
    expect(msg('AttributeSets', 'NoSet', { Name: 'NoSet' })).toMatch(/AttributeSets\[0\]: no attribute_set named "NoSet"/);
    expect(msg('GrantedAbilities', 'GA_None', { AbilityClass: 'GA_None' })).toMatch(/GA_None/);
    expect(msg('StartupEffects', 'GE_None', { EffectClass: 'GE_None' })).toMatch(/StartupEffects\[0\] \(GE_None\)/);
  });

  test('an entry that is neither a string nor an object is still refused', () => {
    const run = (field: string, entry: unknown) => () =>
      controllerFromConfig(gameWith([{ Name: 'C', AttributeSets: field === 'AttributeSets' ? [entry] : ['VitalStatsSet'], [field]: [entry] }]), 'C');
    for (const entry of [7, null]) {
      expect(run('AttributeSets', entry)).toThrow(/AttributeSets\[0\] names no set/);
      expect(run('GrantedAbilities', entry)).toThrow(/GrantedAbilities\[0\] names no AbilityClass/);
      expect(run('StartupEffects', entry)).toThrow(/StartupEffects\[0\] names no EffectClass/);
    }
  });

  test("the core scenario pack reader reads string StartupEffects and AttributeSets entries", () => {
    const game = gameWith([short, long]);
    const scenario = (controller: string) => ({ id: 's', series: 'A', title: '', spec: [], timeline: [], expect: [], pack: { name: 'p', controller } }) as unknown as CoreScenario;
    const run = (name: string) => {
      const gc = packController(scenario(name), game);
      gc.advance(5);
      return { values: gc.attributeNames.map((a) => gc.currentValue(a)), events: gc.events.map((e) => ({ ...e })) };
    };
    expect(run('Short')).toEqual(run('Long'));
  });

  test("a scene placement's StartupEffects entry has the same short form (§18.2)", () => {
    const world = (entries: unknown[]) => createWorld(base, undefined, { scene: { Name: 'S', Placements: [{ Controller: 'Goblin', InstanceId: 'g', StartupEffects: entries }] } });
    const seen = (entries: unknown[]) => {
      const w = world(entries);
      w.advance(1);
      return JSON.parse(JSON.stringify({ snapshot: w.getSnapshot(), save: w.save() }));
    };
    expect(seen(['LavaBurnEffect', { EffectClass: 'LavaBurnEffect', Level: 2 }])).toEqual(seen([{ EffectClass: 'LavaBurnEffect' }, { EffectClass: 'LavaBurnEffect', Level: 2 }]));
    expect(seen(['LavaBurnEffect'])).not.toEqual(seen([]));
    // The same refusal in both spellings, and an entry that is neither is still refused.
    const message = (entries: unknown[]) => { try { world(entries); } catch (e) { return (e as Error).message; } return 'accepted'; };
    expect(message(['Nope'])).toBe(message([{ EffectClass: 'Nope' }]));
    expect(message(['Nope'])).not.toBe('accepted');
    expect(message([7])).toMatch(/StartupEffects\[0\] is not an \{EffectClass, Level\} entry/);
    expect(message([null])).toMatch(/StartupEffects\[0\] is not an \{EffectClass, Level\} entry/);
  });
});

describe('§9.4.2: a number magnitude', () => {
  const sf = (Value: number) => ({ Type: 'ScalableFloat', Value });
  const effect = (d: unknown, m: unknown, r: unknown) => ({
    Name: 'GE_Haste', DurationPolicy: 'HasDuration', Duration: d,
    Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: m }, { Attribute: 'Power', Operation: 'Multiply', Magnitude: m }],
    ...(r !== undefined && { Area: { Shape: 'Sphere', Radius: r } }),
  });

  test('normalizeEffect reads a number Magnitude, Duration and Area.Radius as the ScalableFloat Value', () => {
    expect(normalizeEffect(effect(5, 0.25, 3))).toEqual(normalizeEffect(effect(sf(5), sf(0.25), sf(3))));
  });

  test('applied, both spellings give the same values and events, expiring at the same instant', () => {
    const run = (e: object) => {
      const gc = new GameplayController({ attributes: [{ Name: 'Health', BaseValue: 100 }, { Name: 'Power', BaseValue: 4 }], effects: [e] });
      gc.applyEffect('GE_Haste');
      const mid = [gc.currentValue('Health'), gc.currentValue('Power')];
      gc.advance(6);
      return { mid, end: [gc.currentValue('Health'), gc.currentValue('Power')], events: gc.events.map((x) => `${x.event} ${x.effect}@${x.at}`) };
    };
    const a = run(effect(5, 0.25, undefined));
    expect(a).toEqual(run(effect(sf(5), sf(0.25), undefined)));
    expect(a.events).toContain('expired GE_Haste@5');
  });

  test('a number Duration of 0 or below, or a number Radius of 0, is refused as Value: 0 is', () => {
    const code = (e: object) => { try { normalizeEffect(e); return 'ok'; } catch (x) { return [(x as { code?: string }).code, (x as Error).message]; } };
    for (const d of [0, -1]) expect(code(effect(d, 1, undefined))).toEqual(code(effect(sf(d), 1, undefined)));
    expect(code(effect(0, 1, undefined))).toEqual(['data-refused', 'effect "GE_Haste": Duration: must be positive']);
    const r0 = code(effect(1, 1, 0)) as string[];
    const rv = code(effect(1, 1, sf(0))) as string[];
    expect(r0[0]).toBe('data-refused');
    expect(r0[0]).toBe(rv[0]);
  });

  test("an effect's GrantedAbilities entry has no string short form (§9.8)", () => {
    expect(() => normalizeEffect({ Name: 'GE_B', DurationPolicy: 'Infinite', GrantedAbilities: ['GA_X'] })).toThrow(/GrantedAbilities\[0\]/);
  });

  test('Period is unchanged: a number or a static ScalableFloat', () => {
    const p = (Period: unknown) => normalizeEffect({ Name: 'P', DurationPolicy: 'Infinite', Period: { Period } }).period;
    expect(p(2)).toEqual(p(sf(2)));
  });
});
