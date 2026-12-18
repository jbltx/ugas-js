import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { runCoreScenario } from '../../conformance/adapter.ts';
import { compareCore } from '../../conformance/compare.ts';
import { CurveTable, curveValue } from '../../src/gc/curves.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { normalizeEffect } from '../../src/gc/effects.ts';
import { controllerFromConfig, loadGame } from '../../src/index.ts';
import type { CoreScenario } from '../../src/scenario/types.ts';

const damage = { Name: 'DamageByLevel', Points: [{ In: 1, Out: 25 }, { In: 5, Out: 60 }, { In: 10, Out: 90 }] };
const power = { Name: 'Power', Points: [{ In: 1, Out: 10 }, { In: 3, Out: 30 }] };
const curve = (name: string, value?: number) => ({ Type: 'ScalableFloat', Curve: name, ...(value !== undefined && { Value: value }) });
const add = (attribute: string, magnitude: unknown) => ({ Attribute: attribute, Operation: 'Add', Magnitude: magnitude });

describe('curve rules (§9.4.2)', () => {
  test('a point, between points, outside them, one point', () => {
    const pts = damage.Points;
    expect([1, 3, 5, 7, 10].map((x) => curveValue(pts, x))).toEqual([25, 42.5, 60, 72, 90]);
    expect([0, -4, 40].map((x) => curveValue(pts, x))).toEqual([25, 25, 90]);
    expect([1, 4, 20].map((x) => curveValue([{ In: 4, Out: 7 }], x))).toEqual([7, 7, 7]);
  });

  test('refuses points out of order and every curve of a repeated name; the rest load', () => {
    const table = new CurveTable([
      { Name: 'Falling', Points: [{ In: 5, Out: 1 }, { In: 1, Out: 2 }] },
      { Name: 'Same', Points: [{ In: 1, Out: 1 }, { In: 1, Out: 2 }] },
      { Name: 'Twice', Points: [{ In: 1, Out: 3 }] },
      { Name: 'Twice', Points: [{ In: 1, Out: 4 }] },
      damage,
    ]);
    expect(table.refused().map((r) => [r.curve, r.code])).toEqual([
      ['Falling', 'data-refused'], ['Same', 'data-refused'], ['Twice', 'data-refused'], ['Twice', 'data-refused'],
    ]);
    expect(table.refused()[0]!.reason).toMatch(/strictly ascending/);
    expect(table.refused()[2]!.reason).toMatch(/another curve/);
    expect(['Falling', 'Same', 'Twice'].map((n) => table.points(n))).toEqual([undefined, undefined, undefined]);
    expect(table.points('DamageByLevel')).toEqual(damage.Points);
  });

  test('normalizes a curve magnitude on a modifier and on Duration, and no curve on Period', () => {
    const def = normalizeEffect({ Name: 'E', DurationPolicy: 'HasDuration', Duration: curve('D'), Modifiers: [add('H', curve('C', 2))] });
    expect(def.duration).toEqual({ type: 'Curve', curve: 'D' });
    expect(def.modifiers[0]!.magnitude).toEqual({ type: 'Curve', curve: 'C', value: 2 });
    expect(() => normalizeEffect({ Name: 'E', DurationPolicy: 'Infinite', Period: { Period: curve('P') } })).toThrow(/Period\.Period: reads no curve/);
    expect(() => normalizeEffect({ Name: 'E', DurationPolicy: 'Instant', Modifiers: [add('H', { ...curve('C'), CurveInput: 'X' })] }))
      .toThrow(/CurveInput/);
  });
});

describe('curves on a controller', () => {
  const make = (effects: unknown[], curves: unknown[] = [damage, power], attrs = [{ Name: 'Health', BaseValue: 200 }, { Name: 'Power', BaseValue: 100 }]) =>
    new GameplayController({ attributes: attrs, effects, curves });

  test('Curve(level) and Value × Curve(level); default level 1; refusedCurves', () => {
    const gc = make([{ Name: 'Hit', DurationPolicy: 'Instant', Modifiers: [add('Health', curve('DamageByLevel', -1))] }],
      [damage, { Name: 'Bad', Points: [{ In: 2, Out: 0 }, { In: 1, Out: 0 }] }]);
    gc.applyEffect('Hit');
    gc.applyEffect('Hit', { level: 3 });
    expect(gc.baseValue('Health')).toBe(200 - 25 - 42.5);
    expect(gc.refusedCurves().map((r) => r.curve)).toEqual(['Bad']);
    expect(() => gc.applyEffect('Hit', { level: 0 })).toThrow(/integer >= 1/);
    expect(() => gc.applyEffect('Hit', { level: 1.5 })).toThrow(/integer >= 1/);
  });

  test('an unknown or refused curve fails the whole application (§9.1)', () => {
    const gc = make([
      { Name: 'Cursed', DurationPolicy: 'HasDuration', Duration: 5, GrantedTags: ['State.Cursed'],
        Modifiers: [add('Power', -5), add('Health', curve('NoSuchCurve'))] },
      { Name: 'Drop', DurationPolicy: 'Instant', Modifiers: [add('Health', curve('Bad'))] },
      { Name: 'Long', DurationPolicy: 'HasDuration', Duration: curve('NoSuchCurve') },
    ], [{ Name: 'Bad', Points: [{ In: 1, Out: 1 }] }, { Name: 'Bad', Points: [{ In: 1, Out: 1 }] }]);
    expect(gc.applyEffect('Cursed').outcome).toBe('rejected');
    expect(gc.applyEffect('Drop').outcome).toBe('rejected');
    expect(gc.applyEffect('Long').outcome).toBe('rejected');
    expect([gc.currentValue('Power'), gc.baseValue('Health'), gc.tagCount('State.Cursed')]).toEqual([100, 200, 0]);
  });

  test('a modifier on an attribute the controller lacks is skipped before its curve is read', () => {
    const gc = make([{ Name: 'E', DurationPolicy: 'Instant', Modifiers: [add('Mana', curve('NoSuchCurve')), add('Health', -1)] }]);
    expect(gc.applyEffect('E').outcome).toBe('applied');
    expect(gc.baseValue('Health')).toBe(199);
  });

  test('a Duration read from a curve; one that comes out 0 fails', () => {
    const gc = make([{ Name: 'Root', DurationPolicy: 'HasDuration', Duration: curve('Fuse'), GrantedTags: ['State.Rooted'] }],
      [{ Name: 'Fuse', Points: [{ In: 1, Out: 0 }, { In: 3, Out: 4 }] }]);
    expect(gc.applyEffect('Root').outcome).toBe('rejected');
    expect(gc.applyEffect('Root', { level: 2 }).outcome).toBe('applied');
    gc.advance(1.9);
    expect(gc.tagCount('State.Rooted')).toBe(1);
    gc.advance(0.1);
    expect(gc.tagCount('State.Rooted')).toBe(0);
  });

  test('RunInParallel: each instance keeps its own level', () => {
    const gc = make([{ Name: 'Might', DurationPolicy: 'HasDuration', Duration: 10, Modifiers: [add('Power', curve('Power'))] }]);
    gc.applyEffect('Might', { level: 1 });
    gc.advance(1);
    gc.applyEffect('Might', { level: 3 });
    expect(gc.currentValue('Power')).toBe(140);
    gc.advance(9);
    expect(gc.currentValue('Power')).toBe(130);
  });

  test('RunInMerge: the latest level replaces the magnitude, also for later executions', () => {
    const gc = make([
      { Name: 'Might', DurationPolicy: 'HasDuration', Duration: 8, ExecutionPolicy: 'RunInMerge', Modifiers: [add('Power', curve('Power'))] },
      { Name: 'Burn', DurationPolicy: 'HasDuration', Duration: 4, Period: { Period: 1 }, ExecutionPolicy: 'RunInMerge',
        Modifiers: [add('Health', curve('Power', -1))] },
    ]);
    gc.applyEffect('Might', { level: 1 });
    gc.applyEffect('Burn', { level: 1 });
    gc.advance(1);
    expect([gc.currentValue('Power'), gc.baseValue('Health')]).toEqual([110, 190]);
    expect(gc.applyEffect('Might', { level: 3 }).outcome).toBe('merged');
    expect(gc.applyEffect('Burn', { level: 3 }).outcome).toBe('merged');
    expect(gc.currentValue('Power')).toBe(130);
    gc.applyEffect('Might', { level: 2 });
    expect(gc.currentValue('Power')).toBe(120);
    gc.advance(1);
    expect(gc.baseValue('Health')).toBe(160);
  });

  test('RunInMerge: a merge does not make the instance the last applied (Override tie)', () => {
    const gc = make([
      { Name: 'Brand', DurationPolicy: 'HasDuration', Duration: 8, ExecutionPolicy: 'RunInMerge', Modifiers: [{ Attribute: 'Power', Operation: 'Override', Magnitude: curve('Power') }] },
      { Name: 'Seal', DurationPolicy: 'Infinite', Modifiers: [{ Attribute: 'Power', Operation: 'Override', Magnitude: 70 }] },
    ]);
    gc.applyEffect('Brand');
    const seal = gc.applyEffect('Seal').handle!;
    gc.applyEffect('Brand', { level: 3 });
    expect(gc.currentValue('Power')).toBe(70);
    gc.removeEffect(seal);
    expect(gc.currentValue('Power')).toBe(30);
  });

  test('RunInSequence: a queued instance keeps its level', () => {
    const gc = make([{ Name: 'Guard', DurationPolicy: 'HasDuration', Duration: 2, ExecutionPolicy: 'RunInSequence', Modifiers: [add('Power', curve('Power'))] }]);
    gc.applyEffect('Guard', { level: 1 });
    gc.advance(1);
    expect(gc.applyEffect('Guard', { level: 3 }).outcome).toBe('queued');
    expect(gc.currentValue('Power')).toBe(110);
    gc.advance(1);
    expect(gc.currentValue('Power')).toBe(130);
  });

  test('curves given to a group are shared by its members', () => {
    const group = new ControllerGroup({ curves: [damage] });
    const a = new GameplayController({ attributes: [{ Name: 'Health', BaseValue: 100 }], group,
      effects: [{ Name: 'Hit', DurationPolicy: 'Instant', Modifiers: [add('Health', curve('DamageByLevel', -1))] }] });
    a.applyEffect('Hit', { level: 5 });
    expect(a.baseValue('Health')).toBe(40);
    expect(a.refusedCurves()).toEqual([]);
  });
});

describe('levels from an ability grant (§9.9)', () => {
  const effects = [
    { Name: 'Cost', DurationPolicy: 'Instant', Modifiers: [add('Mana', curve('Power', -1))] },
    { Name: 'CD', DurationPolicy: 'HasDuration', Duration: curve('Power'), GrantedTags: ['Cooldown.A'] },
    { Name: 'Hit', DurationPolicy: 'Instant', Modifiers: [add('Health', curve('DamageByLevel', -1))] },
  ];
  const make = () => new GameplayController({
    attributes: [{ Name: 'Mana', BaseValue: 50 }, { Name: 'Health', BaseValue: 200 }], effects, curves: [damage, power],
    abilities: [{ Name: 'A', Cost: 'Cost', Cooldown: 'CD', Tasks: [{ Type: 'ApplyEffectToOwner', Params: { EffectClass: 'Hit' } }] }],
  });

  test('Cost, Cooldown and task effects are applied at the grant level', () => {
    const gc = make();
    const h = gc.grantAbility('A', { level: 3 });
    expect(gc.canAfford('Cost', 3)).toBe(true);
    expect(gc.tryActivateAbility(h).activated).toBe(true);
    expect([gc.baseValue('Mana'), gc.baseValue('Health')]).toEqual([20, 200 - 42.5]);
    gc.advance(29.9);
    expect(gc.tagCount('Cooldown.A')).toBe(1);
    gc.advance(0.1);
    expect(gc.tagCount('Cooldown.A')).toBe(0);
    // At level 3 the cost is 30 and only 20 Mana is left.
    expect(gc.tryActivateAbility(h)).toEqual({ activated: false, failed: 'Cost' });
  });

  test('a grant level that is not an integer >= 1 is refused', () => {
    const gc = make();
    expect(gc.grantAbility('A', { level: 0 })).toBeNull();
    expect(gc.refusedGrants()[0]!.reason).toMatch(/level must be an integer >= 1/);
  });
});

describe('levels of startup effects (§9.9)', () => {
  const yaml = (level: string) => `$schema: https://ugas.jbltx.com/v1.0.0-draft.17/schemas/gameplay_controller.json
Name: Hero
OwnerActor:
  ActorType: Hero
AttributeSets:
  - Name: Stats
ActiveEffects:
  - EffectClass: Buff${level}
---
$schema: https://ugas.jbltx.com/v1.0.0-draft.17/schemas/attribute_set.json
Name: Stats
Attributes:
  - Name: Power
    DefaultBaseValue: 100
---
$schema: https://ugas.jbltx.com/v1.0.0-draft.17/schemas/gameplay_effect.json
Name: Buff
DurationPolicy: Infinite
Modifiers:
  - Attribute: Power
    Operation: Add
    Magnitude:
      Type: ScalableFloat
      Curve: Power
`;
  const hero = (level: string) => {
    const { game, issues } = loadGame([{ path: 'hero.yaml', text: yaml(level) }]);
    expect(issues).toEqual([]);
    return controllerFromConfig(game, 'Hero', { group: new ControllerGroup({ curves: [power] }) });
  };

  test("a configuration's entry is applied at its Level, 1 when none", () => {
    expect(hero('').currentValue('Power')).toBe(110);
    expect(hero('\n    Level: 3').currentValue('Power')).toBe(130);
  });
});

/**
 * Scenarios of spec main whose expectation this runtime does not produce, by id, with what it
 * produces and the section read. Each still plays, and its test asserts the listed difference, so
 * the list documents a disagreement instead of hiding it. E17 to E36 (scenes, regions and
 * movement, jbltx/ugas#196) were derived by hand and first executed here: none disagrees.
 */
const KNOWN_DISAGREEMENTS: Record<string, string[]> = {};

describe("spec main's series M, X22, X23 and E09 to E36 (copies, see fixtures/README.md)", () => {
  const dir = new URL('../fixtures/spec-main/', import.meta.url);
  const scenarios = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as CoreScenario & { model?: string })
    .filter((s) => s.model === undefined); // behaviour fixtures (N9) play in prediction-spec-main.test.ts

  test('there are 44', () => expect(scenarios.length).toBe(44));
  // E28 and the waits only tell runtimes apart at large and small steps (conformance/engine/README.md).
  test.each(scenarios.flatMap((s) => [Infinity, 0.1].map((step) => [s.id, step, s] as const)))('%s at step %s', (_id, step, s) => {
    const observations = runCoreScenario(s, step);
    if (typeof observations === 'symbol') throw new Error('unsupported');
    expect(compareCore(s, observations)).toEqual(KNOWN_DISAGREEMENTS[s.id] ?? []);
  });
});
