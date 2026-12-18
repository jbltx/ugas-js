// AttributeBased magnitudes (§9.4.2) on one self-applied controller.
import { describe, expect, test } from 'vitest';
import { GameplayController, normalizeEffect } from '../../src/index.ts';

const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ Type: 'AttributeBased', BackingAttribute: backing, ...extra });
const mod = (attribute: string, operation: string, magnitude: unknown) => ({ Attribute: attribute, Operation: operation, Magnitude: magnitude });

describe('normalizeEffect: AttributeBased', () => {
  test('fills the defaults of §9.4.2', () => {
    const def = normalizeEffect({ Name: 'E', DurationPolicy: 'Infinite', Modifiers: [mod('A', 'Add', ab('S'))] });
    expect(def.modifiers[0]!.magnitude).toEqual({
      type: 'AttributeBased', backingAttribute: 'S', source: 'Source',
      coefficient: 1, preMultiplyAdditive: 0, postMultiplyAdditive: 0, snapshot: false,
    });
  });

  test.each([
    [ab('S', { Coefficient: 'x' }), /Magnitude\.Coefficient: must be a finite number/],
    [ab('S', { Source: 'Other' }), /Magnitude\.Source: unknown value/],
    [ab('S', { Snapshot: 1 }), /Magnitude\.Snapshot: must be a boolean/],
    [{ Type: 'AttributeBased' }, /Magnitude\.BackingAttribute/],
  ])('refuses a malformed magnitude: %j', (magnitude, error) => {
    expect(() => normalizeEffect({ Name: 'E', DurationPolicy: 'Instant', Modifiers: [mod('A', 'Add', magnitude)] })).toThrow(error);
  });
});

describe('GameplayController: AttributeBased', () => {
  const attrs = () => [
    { Name: 'Strength', BaseValue: 50, Clamping: { Min: 0, Max: 80 } },
    { Name: 'Damage', BaseValue: 10 },
    { Name: 'Gold', BaseValue: 0 },
  ];
  const strength = (n: number) => ({ Name: `Str${n}`, DurationPolicy: 'Infinite', Modifiers: [mod('Strength', 'Add', n)] });

  test('(value + PreMultiplyAdditive) × Coefficient + PostMultiplyAdditive, on the clamped Current Value', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(100), { Name: 'Derive', DurationPolicy: 'Infinite',
        Modifiers: [mod('Damage', 'AddPost', ab('Strength', { PreMultiplyAdditive: -20, Coefficient: 0.5, PostMultiplyAdditive: 3 }))] }],
    });
    gc.applyEffect('Derive');
    expect(gc.currentValue('Damage')).toBe(10 + (50 - 20) * 0.5 + 3);
    gc.applyEffect('Str100'); // Strength 150, clamped to 80
    expect(gc.currentValue('Damage')).toBe(10 + (80 - 20) * 0.5 + 3);
  });

  test('a durational modifier is live: it follows the backing attribute (§6.4)', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(10), { Name: 'MainStat', DurationPolicy: 'Infinite', Modifiers: [mod('Damage', 'Multiply', ab('Strength', { Coefficient: 0.01 }))] }],
    });
    gc.applyEffect('MainStat');
    expect(gc.currentValue('Damage')).toBeCloseTo(15, 12);
    const h = gc.applyEffect('Str10').handle!;
    expect(gc.currentValue('Damage')).toBeCloseTo(16, 12);
    gc.removeEffect(h);
    expect(gc.currentValue('Damage')).toBeCloseTo(15, 12);
    expect(gc.baseValue('Damage')).toBe(10);
  });

  test('Snapshot: true captures the value at application', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(10), { Name: 'Snap', DurationPolicy: 'Infinite', Modifiers: [mod('Damage', 'Add', ab('Strength', { Snapshot: true }))] }],
    });
    gc.applyEffect('Snap');
    gc.applyEffect('Str10');
    expect(gc.currentValue('Strength')).toBe(60);
    expect(gc.currentValue('Damage')).toBe(60);
  });

  test('an Instant effect and each periodic execution evaluate the magnitude then', () => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [strength(10), { Name: 'Bonus', DurationPolicy: 'Instant', Modifiers: [mod('Gold', 'Add', ab('Strength'))] },
        { Name: 'Income', DurationPolicy: 'Infinite', Period: { Period: 1 }, Modifiers: [mod('Gold', 'Add', ab('Strength', { Coefficient: 0.1 }))] }],
    });
    gc.applyEffect('Bonus');
    expect(gc.baseValue('Gold')).toBe(50);
    gc.applyEffect('Income');
    gc.advance(1);
    expect(gc.baseValue('Gold')).toBe(55);
    gc.applyEffect('Str10');
    gc.advance(1);
    expect(gc.baseValue('Gold')).toBe(61);
  });

  test('a periodic execution reads the backing attribute before writing, so it may target it', () => {
    // GE_Thermoregulation in the survival-crafting pack: BodyTemperature moves 10% towards 37.
    const gc = new GameplayController({
      attributes: [{ Name: 'BodyTemperature', BaseValue: 47 }],
      effects: [{ Name: 'Thermo', DurationPolicy: 'Infinite', Period: { Period: 1 },
        Modifiers: [mod('BodyTemperature', 'Add', ab('BodyTemperature', { Source: 'Target', PreMultiplyAdditive: -37, Coefficient: -0.1 }))] }],
    });
    gc.applyEffect('Thermo');
    gc.advance(1);
    expect(gc.baseValue('BodyTemperature')).toBeCloseTo(46, 12);
    gc.advance(1);
    expect(gc.baseValue('BodyTemperature')).toBeCloseTo(45.1, 12);
  });

  test('the cost check evaluates the magnitude at its current value (§8.3)', () => {
    const gc = new GameplayController({
      attributes: [{ Name: 'Mana', BaseValue: 30, Clamping: { Min: 0 } }, { Name: 'CostMul', BaseValue: 1 }],
      effects: [{ Name: 'Cost', DurationPolicy: 'Instant', Modifiers: [mod('Mana', 'Add', ab('CostMul', { Coefficient: -25 }))] },
        { Name: 'Pricey', DurationPolicy: 'Infinite', Modifiers: [mod('CostMul', 'Add', 1)] }],
    });
    expect(gc.canAfford('Cost')).toBe(true);
    gc.applyEffect('Pricey');
    expect(gc.canAfford('Cost')).toBe(false);
  });

  test.each(['Instant', 'Infinite'])('%s: an unknown backing attribute fails the application (§9.1 test 3)', (policy) => {
    const gc = new GameplayController({
      attributes: attrs(),
      effects: [{ Name: 'E', DurationPolicy: policy, GrantedTags: policy === 'Instant' ? [] : ['T'], Modifiers: [mod('Gold', 'Add', 5), mod('Damage', 'Add', ab('Nope'))] }],
    });
    expect(gc.applyEffect('E')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'E' });
    expect([gc.baseValue('Gold'), gc.currentValue('Gold'), gc.tagCount('T')]).toEqual([0, 0, 0]);
    expect(gc.activeEffects()).toEqual([]);
  });

  test('a live dependency cycle is rejected (§9.1 test 4) and the application changes nothing', () => {
    const gc = new GameplayController({
      attributes: [{ Name: 'A', BaseValue: 1 }, { Name: 'B', BaseValue: 1 }],
      effects: [
        { Name: 'AfromB', DurationPolicy: 'Infinite', Modifiers: [mod('A', 'Add', ab('B'))], GrantedTags: ['T.A'] },
        { Name: 'BfromA', DurationPolicy: 'Infinite', Modifiers: [mod('B', 'Add', ab('A'))], GrantedTags: ['T.B'] },
      ],
    });
    gc.applyEffect('AfromB');
    expect(gc.applyEffect('BfromA')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'BfromA' });
    expect(gc.tagCount('T.B')).toBe(0);
    expect([gc.currentValue('A'), gc.currentValue('B')]).toEqual([2, 1]);
  });
});
