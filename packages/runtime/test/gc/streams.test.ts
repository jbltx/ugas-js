// Random streams on their holders (§9.5 rule 3, §13.8.3): an effect instance's stream in checkpoints and at executions.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { GameplayController } from '../../src/gc/controller.ts';
import { DeterministicRng } from '../../src/gc/rng.ts';

const Tick = { Name: 'Tick', DurationPolicy: 'Infinite', Period: { Period: 1, ExecuteOnApplication: false }, Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: 1 }] };

function make(draws: number[]) {
  const gc = new GameplayController({
    attributes: [{ Name: 'Mana', BaseValue: 0 }], effects: [Tick],
    onExecution: (x) => { draws.push(x.rng.next()); },
  });
  return gc;
}

describe('effect streams', () => {
  test('an instance given a stream draws from it at each execution; checkpoints keep its position', () => {
    const draws: number[] = [];
    const gc = make(draws);
    const h = gc.applyEffect('Tick', { stream: new DeterministicRng('7', 0) }).handle!;
    gc.advance(2);
    expect(draws).toHaveLength(2);
    const cp = gc.captureState();
    expect(cp.effects[0]!.stream).toMatchObject({ draws: 2, increment: '1' });
    gc.advance(1);
    const third = draws[2];
    gc.restoreState(cp);
    gc.advance(1);
    expect(draws[3]).toBe(third);
    expect(gc.effectStream(h)!.draws).toBe(3);
  });

  test('an instance without a stream runs no calculation; a checkpoint written before streams restores', () => {
    const draws: number[] = [];
    const gc = make(draws);
    const h = gc.applyEffect('Tick').handle!;
    gc.advance(3);
    expect(draws).toEqual([]);
    expect(gc.effectStream(h)).toBeUndefined();
    const cp = gc.captureState();
    expect('stream' in cp.effects[0]!).toBe(false);
    gc.restoreState(cp);
    expect(gc.currentValue('Mana')).toBe(3);
  });

  test('a malformed stream refuses the checkpoint and changes nothing', () => {
    const gc = make([]);
    gc.applyEffect('Tick', { stream: new DeterministicRng('7', 0) });
    const cp = gc.captureState();
    cp.effects[0]!.stream = { ...cp.effects[0]!.stream!, increment: '2' };
    let code: string | undefined;
    try { gc.restoreState(cp); } catch (e) { code = errorCode(e); }
    expect(code).toBe('checkpoint-unresolved');
    expect(gc.captureState().effects[0]!.stream!.increment).toBe('1');
  });
});
