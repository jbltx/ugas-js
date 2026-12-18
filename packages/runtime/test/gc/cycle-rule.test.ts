// §9.1 test 4 and §9.4.2: an application or a RunInMerge re-application whose live magnitudes
// would close a dependency cycle fails like any other §9.1 failure: rejected, nothing changes.
import { describe, expect, test } from 'vitest';
import { ControllerGroup, GameplayController } from '../../src/index.ts';

const ab = (backing: string, extra: Record<string, unknown> = {}) => ({ Type: 'AttributeBased', BackingAttribute: backing, Source: 'Target', ...extra });
const mod = (attribute: string, operation: string, magnitude: unknown) => ({ Attribute: attribute, Operation: operation, Magnitude: magnitude });
const rejected = { outcome: 'rejected', handle: null };

describe('§9.1 test 4: an application that closes a dependency cycle fails', () => {
  test('a live magnitude backed by the attribute it modifies is a cycle of one', () => {
    const gc = new GameplayController({
      attributes: [{ Name: 'A', BaseValue: 3 }],
      effects: [{ Name: 'Self', DurationPolicy: 'Infinite', GrantedTags: ['T'], Modifiers: [mod('A', 'Add', ab('A'))] }],
    });
    expect(gc.applyEffect('Self')).toEqual(rejected);
    expect(gc.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'Self' });
    expect([gc.currentValue('A'), gc.tagCount('T'), gc.activeEffects().length]).toEqual([3, 0, 0]);
    expect(gc.wouldAccept('Self')).toBe(false);
  });

  test('two attributes on one controller', () => {
    const gc = new GameplayController({
      attributes: [{ Name: 'A', BaseValue: 1 }, { Name: 'B', BaseValue: 1 }],
      effects: [
        { Name: 'AfromB', DurationPolicy: 'Infinite', Modifiers: [mod('A', 'Add', ab('B'))] },
        { Name: 'BfromA', DurationPolicy: 'HasDuration', Duration: 5, Modifiers: [mod('B', 'Add', ab('A'))] },
      ],
    });
    expect(gc.applyEffect('AfromB').outcome).toBe('applied');
    expect(gc.wouldAccept('BfromA')).toBe(false);
    expect(gc.applyEffect('BfromA')).toEqual(rejected);
    expect([gc.currentValue('A'), gc.currentValue('B')]).toEqual([2, 1]);
  });

  test('across two controllers', () => {
    const effects = [{ Name: 'Link', DurationPolicy: 'Infinite', Modifiers: [mod('X', 'Add', ab('X', { Source: 'Source' }))] }];
    const a = new GameplayController({ attributes: [{ Name: 'X', BaseValue: 1 }], effects });
    const b = new GameplayController({ attributes: [{ Name: 'X', BaseValue: 2 }], effects });
    expect(b.applyEffect('Link', { source: a }).outcome).toBe('applied'); // b.X <- a.X
    expect(a.applyEffect('Link', { source: b })).toEqual(rejected); // a.X <- b.X
    expect([a.currentValue('X'), b.currentValue('X')]).toEqual([1, 3]);
  });

  test('through an attribute-referenced bound', () => {
    const gc = new GameplayController({
      attributes: [{ Name: 'Max', BaseValue: 100 }, { Name: 'Health', BaseValue: 50, Clamping: { Max: 'Max' } }],
      effects: [{ Name: 'Grow', DurationPolicy: 'Infinite', Modifiers: [mod('Max', 'Add', ab('Health'))] }],
    });
    expect(gc.applyEffect('Grow')).toEqual(rejected); // Health -> Max (bound) -> Health (live)
    expect(gc.currentValue('Max')).toBe(100);
  });

  test('Snapshot magnitudes, Instant effects and periodic executions create no dependency', () => {
    const gc = new GameplayController({
      attributes: [{ Name: 'A', BaseValue: 1 }, { Name: 'B', BaseValue: 1 }],
      effects: [
        { Name: 'AfromB', DurationPolicy: 'Infinite', Modifiers: [mod('A', 'Add', ab('B'))] },
        { Name: 'Snap', DurationPolicy: 'Infinite', Modifiers: [mod('B', 'Add', ab('A', { Snapshot: true }))] },
        { Name: 'Once', DurationPolicy: 'Instant', Modifiers: [mod('B', 'Add', ab('A'))] },
        { Name: 'Tick', DurationPolicy: 'Infinite', Period: { Period: 1 }, Modifiers: [mod('B', 'Add', ab('A'))] },
        { Name: 'Self', DurationPolicy: 'Instant', Modifiers: [mod('A', 'Add', ab('A'))] },
      ],
    });
    gc.applyEffect('AfromB'); // A = 1 + B
    expect(gc.applyEffect('Snap').outcome).toBe('applied'); // B: 1 + 2 = 3, A = 4
    expect(gc.applyEffect('Once').outcome).toBe('applied'); // B base 1 + 4 = 5
    expect(gc.applyEffect('Tick').outcome).toBe('applied');
    expect(gc.applyEffect('Self').outcome).toBe('applied');
  });

  test('a periodic Multiply stays a Current-Value modifier and does count', () => {
    const gc = new GameplayController({
      attributes: [{ Name: 'A', BaseValue: 1 }],
      effects: [{ Name: 'Tick', DurationPolicy: 'Infinite', Period: { Period: 1 }, Modifiers: [mod('A', 'Multiply', ab('A'))] }],
    });
    expect(gc.applyEffect('Tick')).toEqual(rejected);
  });

  test('a queued instance holds its live dependencies from the moment it is queued until it leaves the queue', () => {
    const effects = [
      { Name: 'Seq', DurationPolicy: 'HasDuration', Duration: 5, ExecutionPolicy: 'RunInSequence', Modifiers: [mod('Armor', 'Add', ab('Power', { Source: 'Source' }))] },
      { Name: 'Attune', DurationPolicy: 'Infinite', Modifiers: [mod('Power', 'Add', ab('Armor', { Source: 'Source' }))] },
    ];
    const attributes = () => [{ Name: 'Power', BaseValue: 1 }, { Name: 'Armor', BaseValue: 0 }];
    const group = new ControllerGroup();
    const [knight, mage, sage] = [0, 1, 2].map(() => new GameplayController({ group, attributes: attributes(), effects }));
    expect(knight!.applyEffect('Seq', { source: mage }).outcome).toBe('applied'); // knight.Armor <- mage.Power
    const queued = knight!.applyEffect('Seq', { source: sage });
    expect(queued.outcome).toBe('queued'); // knight.Armor <- sage.Power, held, no modifier yet
    expect(knight!.currentValue('Armor')).toBe(1);
    expect(sage!.applyEffect('Attune', { source: knight })).toEqual(rejected); // sage.Power <- knight.Armor: closes through the queued one
    expect(sage!.currentValue('Power')).toBe(1);
    knight!.removeEffect(queued.handle!);
    expect(sage!.applyEffect('Attune', { source: knight }).outcome).toBe('applied');
  });

  test('a checkpoint restore holds a queued instance\'s dependencies again', () => {
    const effects = [
      { Name: 'Seq', DurationPolicy: 'HasDuration', Duration: 5, ExecutionPolicy: 'RunInSequence', Modifiers: [mod('Armor', 'Add', ab('Power', { Source: 'Source' }))] },
      { Name: 'Attune', DurationPolicy: 'Infinite', Modifiers: [mod('Power', 'Add', ab('Armor', { Source: 'Source' }))] },
    ];
    const group = new ControllerGroup();
    const [knight, mage, sage] = [0, 1, 2].map(() => new GameplayController({ group, attributes: [{ Name: 'Power', BaseValue: 1 }, { Name: 'Armor', BaseValue: 0 }], effects }));
    knight!.applyEffect('Seq', { source: mage });
    const queued = knight!.applyEffect('Seq', { source: sage });
    const cp = knight!.captureState();
    knight!.removeEffect(queued.handle!);
    knight!.restoreState(cp);
    expect(sage!.applyEffect('Attune', { source: knight })).toEqual(rejected);
  });
});

describe('§9.6: a RunInMerge re-application that closes a cycle fails and leaves the instance as it was', () => {
  const world = () => {
    const effects = [
      { Name: 'Ward', DurationPolicy: 'HasDuration', Duration: 10, ExecutionPolicy: 'RunInMerge', GrantedTags: ['Warded'],
        Modifiers: [mod('Armor', 'Add', ab('Power', { Source: 'Source' })), mod('Armor', 'AddPost', ab('Power', { Source: 'Source', Snapshot: true }))] },
      { Name: 'Attune', DurationPolicy: 'Infinite', Modifiers: [mod('Power', 'Add', ab('Armor', { Source: 'Source' }))] },
    ];
    const attributes = [{ Name: 'Power', BaseValue: 0 }, { Name: 'Armor', BaseValue: 0 }];
    const group = new ControllerGroup();
    const knight = new GameplayController({ group, attributes: attributes.map((a) => ({ ...a })), effects });
    const mage = new GameplayController({ group, attributes: [{ Name: 'Power', BaseValue: 10 }, { Name: 'Armor', BaseValue: 0 }], effects });
    const sage = new GameplayController({ group, attributes: [{ Name: 'Power', BaseValue: 20 }, { Name: 'Armor', BaseValue: 0 }], effects });
    return { knight, mage, sage };
  };

  test('the checkpoint is the same before and after the failed merge', () => {
    const { knight, mage, sage } = world();
    sage.applyEffect('Attune', { source: knight }); // sage.Power <- knight.Armor
    const first = knight.applyEffect('Ward', { source: mage, level: 2 }); // knight.Armor <- mage.Power
    expect(first.outcome).toBe('applied');
    knight.group.advance(2);
    const before = knight.captureState();
    expect(knight.wouldAccept('Ward', { source: sage })).toBe(false);
    expect(knight.applyEffect('Ward', { source: sage, level: 5 })).toEqual(rejected);
    expect(knight.events.at(-1)).toMatchObject({ event: 'rejected', effect: 'Ward', at: 2 });
    expect(knight.captureState()).toEqual(before);
    expect(knight.currentValue('Armor')).toBe(20); // 10 live + 10 captured, still from the mage
    expect(knight.applyEffect('Ward', { source: mage }).outcome).toBe('merged');
  });
});
