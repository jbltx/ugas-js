import { describe, expect, test } from 'vitest';
import { GameplayController, normalizeEffect } from '../../src/index.ts';

const hp = [{ Name: 'Health', BaseValue: 100, Clamping: { Min: 0, Max: 100 } }];
const seq = (gc: GameplayController, effect: string) =>
  gc.events.filter((e) => e.effect === effect).map((e) => `${e.event}@${e.at}`);

describe('normalizeEffect', () => {
  test('accepts a ScalableFloat with a static Value and ignores cosmetic fields', () => {
    const def = normalizeEffect({
      Name: 'Lava', DurationPolicy: 'HasDuration', Duration: { Type: 'ScalableFloat', Value: 3 },
      Period: { Period: 1, ExecuteOnApplication: true }, EffectTags: ['DamageType.Fire'], Metadata: { DisplayName: 'x' },
      Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: { Type: 'ScalableFloat', Value: -5 } }],
    });
    expect(def.duration).toBe(3);
    expect(def.modifiers[0]!.magnitude).toBe(-5);
    expect(def.period).toEqual({ period: 1, executeOnApplication: true });
    expect([def.executionPolicy, def.priority]).toEqual(['RunInParallel', 0]);
  });

  test.each([
    [{ Executions: [{ CalculatorClass: '' }] }, /"E": Executions\[0\]\.CalculatorClass/],
    [{ Executions: [{ Calc: 'C' }] }, /"E": Executions\[0\]\.Calc/],
    [{ Area: {} }, /"E": Area/],
    [{ GrantedAbilities: [] }, /"E": GrantedAbilities/],
    [{ Modifiers: [{ Attribute: 'H', Operation: 'Add', Magnitude: { Type: 'ScalableFloat', Value: 1, Curve: 'c', CurveInput: 'Time' } }] }, /Modifiers\[0\]\.Magnitude\.CurveInput/],
    [{ DurationPolicy: 'Infinite', Period: { Period: { Type: 'AttributeBased', BackingAttribute: 'H' } } }, /"E": Period\.Period: magnitude type "AttributeBased"/],
    [{ Modifiers: [{ Attribute: 'H', Operation: 'Add', Magnitude: { Type: 'AttributeBased', BackingAttribute: 'H', Curve: 'c' } }] }, /Modifiers\[0\]\.Magnitude\.Curve/],
    [{ Modifiers: [{ Attribute: 'H', Operation: 'Add', Magnitude: { Type: 'SetByCaller', DataTag: 'D' } }] }, /SetByCaller/],
    [{ Modifiers: [{ Attribute: 'H', Operation: 'Add', Magnitude: { Type: 'CustomCalculation', CalculatorClass: 'C' } }] }, /CustomCalculation/],
  ])('refuses what it cannot express: %j', (extra, error) => {
    expect(() => normalizeEffect({ Name: 'E', DurationPolicy: 'Instant', ...extra })).toThrow(error);
  });
});

describe('GameplayController', () => {
  test('instant writes the base; duration reverts', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { Name: 'Hit', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -30 }] },
      { Name: 'Weak', DurationPolicy: 'HasDuration', Duration: 2, Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -10 }] },
    ] });
    expect(gc.applyEffect('Hit')).toEqual({ outcome: 'applied', handle: 1 }); // an Instant takes a number (§9.9)
    expect(gc.applyEffect('Weak')).toEqual({ outcome: 'applied', handle: 2 });
    expect([gc.currentValue('Health'), gc.baseValue('Health')]).toEqual([60, 70]);
    gc.advance(2);
    expect(gc.currentValue('Health')).toBe(70);
    expect(seq(gc, 'Weak')).toEqual(['applied@0', 'expired@2']);
  });

  test('periodic: floor(D/P) executions plus one on application, independent of the step', () => {
    const effects = [{ Name: 'Poison', DurationPolicy: 'HasDuration', Duration: 0.3, Period: { Period: 0.1, ExecuteOnApplication: true },
      Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -5 }] }];
    for (const steps of [[1], Array(10).fill(0.1), Array(60).fill(1 / 60)]) {
      const gc = new GameplayController({ attributes: hp, effects });
      gc.applyEffect('Poison');
      for (const dt of steps) gc.advance(dt);
      expect(gc.executions('Poison')).toBe(4);
      expect(gc.baseValue('Health')).toBe(80);
      expect(seq(gc, 'Poison').at(-1)).toBe('expired@0.3');
    }
  });

  test('RunInSequence queues, MaxInstances counts the queue, removing a queued instance', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { Name: 'Stun', DurationPolicy: 'HasDuration', Duration: 4, ExecutionPolicy: 'RunInSequence', MaxInstances: 3, GrantedTags: ['State.Stunned'] },
    ] });
    gc.applyEffect('Stun');
    const b = gc.applyEffect('Stun');
    const c = gc.applyEffect('Stun');
    expect([b.outcome, c.outcome, gc.applyEffect('Stun').outcome]).toEqual(['queued', 'queued', 'rejected']);
    expect(gc.removeEffect(b.handle!)).toBe(true);
    expect(gc.tagCount('State.Stunned')).toBe(1);
    gc.advance(8);
    expect(seq(gc, 'Stun')).toEqual(['applied@0', 'queued@0', 'queued@0', 'rejected@0', 'removed@0', 'expired@4', 'applied@4', 'expired@8']);
    expect(gc.removeEffect(c.handle!)).toBe(false);
  });

  test('RunInMerge extends to the later end and returns the existing handle; MaxInstances does not apply', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { Name: 'Haste', DurationPolicy: 'HasDuration', Duration: 5, ExecutionPolicy: 'RunInMerge', MaxInstances: 1 },
    ] });
    const a = gc.applyEffect('Haste');
    gc.advance(3);
    expect(gc.applyEffect('Haste')).toEqual({ outcome: 'merged', handle: a.handle });
    gc.advance(10);
    expect(seq(gc, 'Haste')).toEqual(['applied@0', 'merged@3', 'expired@8']);
  });

  test('RunInParallel stacks modifiers and tags', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { Name: 'Slow', DurationPolicy: 'Infinite', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -10 }], GrantedTags: ['A.B'] },
    ] });
    const a = gc.applyEffect('Slow');
    gc.applyEffect('Slow');
    expect([gc.currentValue('Health'), gc.tagCount('A.B'), gc.allTagCount('A')]).toEqual([80, 2, 2]);
    gc.removeEffect(a.handle!);
    expect([gc.currentValue('Health'), gc.tagCount('A.B')]).toEqual([90, 1]);
  });

  test('required and blocked tags, owned tags', () => {
    const gc = new GameplayController({ attributes: hp, ownedTags: ['State.Alive'], effects: [
      { Name: 'Heal', DurationPolicy: 'Instant', ApplicationRequiredTags: ['State'], ApplicationBlockedTags: ['State.Dead'] },
      { Name: 'Die', DurationPolicy: 'Infinite', GrantedTags: ['State.Dead'] },
    ] });
    expect(gc.applyEffect('Heal').outcome).toBe('applied');
    gc.applyEffect('Die');
    expect(gc.applyEffect('Heal').outcome).toBe('rejected');
    expect(gc.allTagCount('State')).toBe(2);
  });

  test('canAfford: unclamped, against the resolved Min (0 by default)', () => {
    const gc = new GameplayController({ attributes: [{ Name: 'Mana', BaseValue: 20 }, { Name: 'Floor', BaseValue: 5 },
      { Name: 'Rage', BaseValue: 20, Clamping: { Min: 'Floor' } }], effects: [
      { Name: 'Spell', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: -20 }] },
      { Name: 'Big', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: -21 }] },
      { Name: 'Fury', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Rage', Operation: 'Add', Magnitude: -16 }] },
    ] });
    expect([gc.canAfford('Spell'), gc.canAfford('Big'), gc.canAfford('Fury')]).toEqual([true, false, false]);
  });

  test('advanceUntil leaves events due at t for flush, so applications at t come first', () => {
    const gc = new GameplayController({ attributes: [{ Name: 'MaxHealth', BaseValue: 100 }, { Name: 'Health', BaseValue: 100, Clamping: { Max: 'MaxHealth' } }], effects: [
      { Name: 'Vigor', DurationPolicy: 'HasDuration', Duration: 1, Modifiers: [{ Attribute: 'MaxHealth', Operation: 'Add', Magnitude: 50 }] },
      { Name: 'Heal', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: 50 }] },
    ] });
    gc.applyEffect('Vigor');
    gc.advanceUntil(1);
    gc.applyEffect('Heal');
    expect(gc.baseValue('Health')).toBe(150);
    gc.flush();
    expect(gc.currentValue('Health')).toBe(100);
    expect(() => gc.advanceUntil(0.5)).toThrow();
  });

  test('an unknown effect throws', () => {
    expect(() => new GameplayController({ attributes: hp }).applyEffect('Nope')).toThrow(/Nope/);
  });
});

describe('a modifier on an attribute the controller does not register is skipped (§9.1)', () => {
  const mods = [
    { Attribute: 'Mana', Operation: 'Add', Magnitude: { Type: 'AttributeBased', BackingAttribute: 'Nope' } },
    { Attribute: 'Health', Operation: 'Add', Magnitude: -5 },
  ];

  test('Instant: the other modifiers apply, nothing throws', () => {
    const gc = new GameplayController({ attributes: hp, effects: [{ Name: 'Burn', DurationPolicy: 'Instant', Modifiers: mods }] });
    expect(gc.applyEffect('Burn')).toEqual({ outcome: 'applied', handle: 1 });
    expect(gc.baseValue('Health')).toBe(95);
  });

  test('periodic HasDuration: tags, duration and every execution apply as usual', () => {
    const gc = new GameplayController({ attributes: hp, effects: [{
      Name: 'Lava', DurationPolicy: 'HasDuration', Duration: 3, Period: { Period: 1, ExecuteOnApplication: true },
      GrantedTags: ['State.Debuff.Burning'], Modifiers: mods,
    }] });
    expect(gc.applyEffect('Lava').outcome).toBe('applied');
    expect(gc.tagCount('State.Debuff.Burning')).toBe(1);
    expect(gc.baseValue('Health')).toBe(95);
    gc.advance(3);
    expect(gc.baseValue('Health')).toBe(80);
    expect(gc.executions('Lava')).toBe(4);
    expect(gc.tagCount('State.Debuff.Burning')).toBe(0);
    expect(seq(gc, 'Lava').at(-1)).toBe('expired@3');
  });

  test('a durational modifier is skipped and the others stay until removal', () => {
    const gc = new GameplayController({ attributes: hp, effects: [{ Name: 'Aura', DurationPolicy: 'Infinite', GrantedTags: ['A'], Modifiers: mods }] });
    const h = gc.applyEffect('Aura').handle!;
    expect([gc.currentValue('Health'), gc.tagCount('A')]).toEqual([95, 1]);
    gc.removeEffect(h);
    expect([gc.currentValue('Health'), gc.tagCount('A')]).toEqual([100, 0]);
  });

  test('canAfford: a cost on an unregistered attribute is not affordable, though applying it skips the modifier (§8.3)', () => {
    const gc = new GameplayController({ attributes: hp, effects: [
      { Name: 'NoMana', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: -1 }, { Attribute: 'Health', Operation: 'Add', Magnitude: -10 }] },
      { Name: 'Fine', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -10 }] },
      { Name: 'NoBacking', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Health', Operation: 'Add',
        Magnitude: { Type: 'AttributeBased', BackingAttribute: 'Spirit', Coefficient: -1 } }] },
    ] });
    expect(gc.canAfford('Fine')).toBe(true);
    expect(gc.canAfford('NoMana')).toBe(false);
    expect(gc.canAfford('NoBacking')).toBe(false);
    const before = gc.baseValue('Health');
    expect(gc.applyEffect('NoMana').outcome).toBe('applied');
    expect(gc.baseValue('Health')).toBe(before - 10);
  });
});

test('RunInSequence: a Snapshot magnitude is captured when the application is queued (§9.4.2)', () => {
  const gc = new GameplayController({
    attributes: [{ Name: 'Strength', BaseValue: 10 }, { Name: 'Damage', BaseValue: 0 }],
    effects: [
      { Name: 'Snap', DurationPolicy: 'HasDuration', Duration: 2, ExecutionPolicy: 'RunInSequence',
        Modifiers: [{ Attribute: 'Damage', Operation: 'Add', Magnitude: { Type: 'AttributeBased', BackingAttribute: 'Strength', Snapshot: true } }] },
      { Name: 'Str+50', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Strength', Operation: 'Add', Magnitude: 50 }] },
    ],
  });
  gc.applyEffect('Snap'); // 10, runs 0 → 2
  expect(gc.applyEffect('Snap').outcome).toBe('queued'); // 10, captured now
  gc.applyEffect('Str+50');
  gc.advance(1);
  expect(gc.currentValue('Damage')).toBe(10);
  gc.advance(1.5); // the queued instance started at 2, its clock from then
  expect(gc.currentValue('Damage')).toBe(10);
  expect(seq(gc, 'Snap')).toEqual(['applied@0', 'queued@0', 'expired@2', 'applied@2']);
  gc.advance(2);
  expect(gc.currentValue('Damage')).toBe(0);
  expect(seq(gc, 'Snap').at(-1)).toBe('expired@4');
});

describe('effect handles: one sequence, Instant included (§9.1, §9.9)', () => {
  const make = () => new GameplayController({ attributes: hp, effects: [
    { Name: 'Hit', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -1 }] },
    { Name: 'Gated', DurationPolicy: 'Instant', ApplicationRequiredTags: ['State.Never'], Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -1 }] },
    { Name: 'Buff', DurationPolicy: 'Infinite', ExecutionPolicy: 'RunInMerge', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -1 }] },
    { Name: 'Weak', DurationPolicy: 'Infinite', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -1 }] },
  ] });

  test('an Instant takes the next number, between other applications; its event carries it', () => {
    const gc = make();
    expect(gc.applyEffect('Weak').handle).toBe(1);
    expect(gc.applyEffect('Hit')).toEqual({ outcome: 'applied', handle: 2 });
    expect(gc.applyEffect('Weak').handle).toBe(3);
    expect(gc.applyEffect('Hit').handle).toBe(4);
    expect(gc.events.filter((e) => e.effect === 'Hit').map((e) => [e.event, e.handle])).toEqual([['applied', 2], ['applied', 4]]);
    expect(gc.captureState().nextEffectHandle).toBe(5);
  });

  test('a failed Instant takes no number', () => {
    const gc = make();
    expect(gc.applyEffect('Gated')).toEqual({ outcome: 'rejected', handle: null });
    expect(gc.applyEffect('Hit').handle).toBe(1);
  });

  test('a merge returns the merged-into handle and takes no number', () => {
    const gc = make();
    expect(gc.applyEffect('Buff')).toEqual({ outcome: 'applied', handle: 1 });
    expect(gc.applyEffect('Buff')).toEqual({ outcome: 'merged', handle: 1 });
    expect(gc.applyEffect('Hit').handle).toBe(2);
  });

  test("removeEffect on an Instant's handle removes nothing, like a stale or never-issued handle", () => {
    const gc = make();
    const weak = gc.applyEffect('Weak').handle!;
    const hit = gc.applyEffect('Hit').handle!;
    const health = gc.currentValue('Health');
    const events = gc.events.length;
    expect(gc.removeEffect(hit)).toBe(false);
    expect(gc.removeEffect(99)).toBe(false);
    expect(gc.removeEffect(weak)).toBe(true);
    expect(gc.removeEffect(weak)).toBe(false);
    expect(gc.currentValue('Health')).toBe(health + 1);
    expect(gc.events.length).toBe(events + 1);
  });
});
