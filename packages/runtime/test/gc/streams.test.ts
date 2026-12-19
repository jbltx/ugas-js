// Execution Calculations and random streams on their holders (§9.5, §9.5.1, §13.8.3, §14.3.6):
// the controller stream, activation streams derived from it at Commit, and the effect stream the
// applier draws for each application of an effect with `Executions`.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import type { ExecutionCalculation, ModifierResult } from '../../src/gc/executions.ts';
import { DeterministicRng } from '../../src/gc/rng.ts';
import { PredictionClient } from '../../src/gc/prediction.ts';
import { captureController, restoreController } from '../../src/persistence.ts';

const mod = (attribute: string, operation: string, magnitude: number) => ({ Attribute: attribute, Operation: operation, Magnitude: magnitude });
/** `Roll`: draws NextInt(1, 7) and subtracts it from Health. */
const roll: ExecutionCalculation = { execute: (_s, _t, c) => [{ Attribute: 'Health', Operation: 'Add', Magnitude: -c.rng.nextInt(1, 7) }] };
const exec = (...names: string[]) => names.map((n) => ({ CalculatorClass: n }));
const effects = [
  { Name: 'Hit', DurationPolicy: 'Instant', Executions: exec('Roll') },
  { Name: 'Guarded', DurationPolicy: 'Instant', ApplicationRequiredTags: ['State.Open'], Executions: exec('Roll') },
  { Name: 'Bleed', DurationPolicy: 'Infinite', Period: { Period: 1 }, Executions: exec('Roll') },
  { Name: 'Chain', DurationPolicy: 'HasDuration', Duration: 2, Period: { Period: 1 }, ExecutionPolicy: 'RunInSequence', Executions: exec('Roll') },
  { Name: 'Merge', DurationPolicy: 'HasDuration', Duration: 2, Period: { Period: 1 }, ExecutionPolicy: 'RunInMerge', Executions: exec('Roll') },
  { Name: 'Plain', DurationPolicy: 'HasDuration', Duration: 2, Period: { Period: 1 }, Modifiers: [mod('Health', 'Add', -1)] },
  { Name: 'Cost', DurationPolicy: 'Instant', Modifiers: [mod('Mana', 'Add', -1)] },
  { Name: 'BlockedCost', DurationPolicy: 'Instant', ApplicationBlockedTags: ['State.Silenced'], Modifiers: [mod('Mana', 'Add', -1)] },
  { Name: 'Silence', DurationPolicy: 'Infinite', GrantedTags: ['State.Silenced'] },
];
const abilities = [
  { Name: 'Strike', Cost: 'Cost', Tasks: [{ Type: 'ApplyEffectToOwner', Params: { EffectClass: 'Hit' } }] },
  { Name: 'Doomed', Cost: 'BlockedCost', Tasks: [{ Type: 'ApplyEffectToOwner', Params: { EffectClass: 'Hit' } }] },
];

function make(seed = '42', calculations: Record<string, ExecutionCalculation> = { Roll: roll }, extra: unknown[] = []) {
  return new GameplayController({
    group: new ControllerGroup({ calculations }), seed, effects: [...effects, ...extra], abilities,
    attributes: [{ Name: 'Health', BaseValue: 1000 }, { Name: 'Mana', BaseValue: 10 }, { Name: 'Armor', BaseValue: 5 }, { Name: 'Power', BaseValue: 3 }],
  });
}
const sets = [{ name: 'Stats', attributes: ['Health', 'Mana', 'Armor', 'Power'] }];

describe('the effect stream of an application (§9.5 rule 3)', () => {
  test('controller stream -> derived seed (two words, high then low) -> effect stream -> NextInt: the exact words', () => {
    const gc = make('42');
    const controller = new DeterministicRng('42', 0);
    const seed = controller.deriveSeed();
    const effect = new DeterministicRng(seed, 0);
    const want = effect.nextInt(1, 7);
    gc.applyEffect('Hit');
    expect(gc.baseValue('Health')).toBe(1000 - want);
    expect(gc.controllerStreamState()).toEqual(controller.save());
    expect(gc.controllerStreamState().draws).toBe(2);
  });

  test('an effect without Executions draws nothing: the controller stream does not move', () => {
    const gc = make();
    const before = gc.controllerStreamState();
    gc.applyEffect('Plain'); gc.applyEffect('Cost'); gc.advance(3);
    expect(gc.controllerStreamState()).toEqual(before);
  });

  test('a failed application has drawn its seed (§9.1)', () => {
    const gc = make();
    expect(gc.applyEffect('Guarded').outcome).toBe('rejected');
    expect(gc.controllerStreamState().draws).toBe(2);
    expect(gc.baseValue('Health')).toBe(1000);
  });

  test('a periodic instance continues one stream over its executions', () => {
    const gc = make('7');
    const effect = new DeterministicRng('7', 0).derive();
    const h = gc.applyEffect('Bleed').handle!;
    gc.advance(3);
    const rolls = [effect.nextInt(1, 7), effect.nextInt(1, 7), effect.nextInt(1, 7)];
    expect(gc.baseValue('Health')).toBe(1000 - rolls.reduce((a, b) => a + b));
    expect(gc.effectStream(h)!.save()).toEqual(effect.save());
  });

  test('a queued instance keeps the stream it was given when applied, and draws from it when it runs', () => {
    const gc = make('9');
    const controller = new DeterministicRng('9', 0);
    const first = controller.derive();
    const second = controller.derive();
    gc.applyEffect('Chain');
    const queued = gc.applyEffect('Chain');
    expect(queued.outcome).toBe('queued');
    expect(gc.effectStream(queued.handle!)!.save()).toEqual(second.save());
    gc.advance(4);
    const rolls = [first.nextInt(1, 7), first.nextInt(1, 7), second.nextInt(1, 7), second.nextInt(1, 7)];
    expect(gc.baseValue('Health')).toBe(1000 - rolls.reduce((a, b) => a + b));
  });

  test('a merged application draws a seed it does not use; the instance keeps its first stream', () => {
    const gc = make('11');
    const controller = new DeterministicRng('11', 0);
    const first = controller.derive();
    const h = gc.applyEffect('Merge').handle!;
    expect(gc.applyEffect('Merge')).toEqual({ outcome: 'merged', handle: h });
    controller.deriveSeed();
    expect(gc.controllerStreamState()).toEqual(controller.save());
    expect(gc.effectStream(h)!.save()).toEqual(first.save());
  });
});

describe('activation streams (§9.5 rule 3, §8.4)', () => {
  test('a Commit with no PredictionKey derives the activation stream; its task takes the effect seed from it', () => {
    const gc = make('5');
    const controller = new DeterministicRng('5', 0);
    const activation = controller.derive();
    const effect = activation.derive();
    expect(gc.tryActivateAbility(gc.grantAbility('Strike')).activated).toBe(true);
    expect(gc.baseValue('Health')).toBe(1000 - effect.nextInt(1, 7));
    expect(gc.controllerStreamState()).toEqual(controller.save());
  });

  test('a Commit that fails and rolls back gives the seed back; an attempt that fails its checks draws nothing', () => {
    const gc = make('5');
    const before = gc.controllerStreamState();
    gc.applyEffect('Silence');
    const r = gc.tryActivateAbility(gc.grantAbility('Doomed'));
    expect(r).toEqual({ activated: false, failed: 'Commit' });
    expect(gc.controllerStreamState()).toEqual(before);
    expect(gc.tryActivateAbility(null).activated).toBe(false);
    expect(gc.controllerStreamState()).toEqual(before);
  });

  test('a given activation stream (a PredictionKey) is used as is: the controller stream does not move', () => {
    const gc = make('5');
    const before = gc.controllerStreamState();
    const given = new DeterministicRng('42', 54);
    const effect = new DeterministicRng('42', 54).derive();
    gc.tryActivateAbility(gc.grantAbility('Strike'), undefined, { stream: given });
    expect(gc.baseValue('Health')).toBe(1000 - effect.nextInt(1, 7));
    expect(gc.controllerStreamState()).toEqual(before);
  });
});

describe('order inside one execution: evaluate, then write (§9.4.2, §9.5)', () => {
  test('a calculation sees the value from before the execution; its result is written after the Modifiers', () => {
    const seen: number[] = [];
    const calc: ExecutionCalculation = {
      targetCaptures: [{ attribute: 'Health', captureTime: 'OnExecution' }],
      execute: (_s, t) => { seen.push(t.get('Health')); return [{ Attribute: 'Health', Operation: 'Override', Magnitude: t.get('Health') + 1 }, { Attribute: 'Mana', Operation: 'Add', Magnitude: t.get('Health') }]; },
    };
    const gc = make('1', { Roll: roll, Read: calc }, [{ Name: 'Both', DurationPolicy: 'Instant', Modifiers: [mod('Health', 'Add', -10)], Executions: exec('Read') }]);
    gc.applyEffect('Both');
    expect(seen).toEqual([1000]);
    expect(gc.baseValue('Health')).toBe(1001); // Modifiers wrote 990, then the result overrode it
    expect(gc.baseValue('Mana')).toBe(1010);
  });

  test('the Modifiers and the results of one execution are one Base Value write: one clamp around all of them (§5.2)', () => {
    const minus: ExecutionCalculation = { execute: () => [{ Attribute: 'Shield', Operation: 'Add', Magnitude: -60 }] };
    const gc = new GameplayController({
      group: new ControllerGroup({ calculations: { Minus: minus } }), seed: '1',
      effects: [{ Name: 'Swing', DurationPolicy: 'Instant', Modifiers: [mod('Shield', 'Add', 50)], Executions: exec('Minus') }],
      attributes: [{ Name: 'Shield', BaseValue: 100, Clamping: { Min: 0, Max: 100 } }],
    });
    gc.applyEffect('Swing');
    expect(gc.baseValue('Shield')).toBe(90); // 100 + 50 - 60, clamped once; a clamp between them would give 40
  });

  test('a Multiply result on a periodic effect scales the Base Value at each execution', () => {
    const half: ExecutionCalculation = { execute: () => [{ Attribute: 'Health', Operation: 'Multiply', Magnitude: 0.5 }] };
    const gc = make('1', { Roll: roll, Half: half }, [{ Name: 'Grow', DurationPolicy: 'Infinite', Period: { Period: 1 }, Executions: exec('Half') }]);
    gc.applyEffect('Grow');
    gc.advance(2);
    expect(gc.baseValue('Health')).toBe(2250);
    expect(gc.currentValue('Health')).toBe(2250);
  });

  test('calculations run in declaration order and draw from one stream in that order', () => {
    const order: string[] = [];
    const tagged = (name: string): ExecutionCalculation => ({ execute: (_s, _t, c) => { order.push(`${name}:${c.rng.nextInt(0, 1000)}`); return []; } });
    const gc = make('3', { Roll: roll, A: tagged('A'), B: tagged('B') }, [{ Name: 'AB', DurationPolicy: 'Instant', Executions: exec('B', 'A') }]);
    gc.applyEffect('AB');
    const s = new DeterministicRng('3', 0).derive();
    expect(order).toEqual([`B:${s.nextInt(0, 1000)}`, `A:${s.nextInt(0, 1000)}`]);
  });
});

describe('captures (§9.5)', () => {
  test('OnApplication is taken at the application, OnExecution at each execution', () => {
    const seen: [number, number][] = [];
    const calc: ExecutionCalculation = {
      targetCaptures: [{ attribute: 'Armor', captureTime: 'OnApplication' }, { attribute: 'Power', captureTime: 'OnExecution' }],
      execute: (_s, t) => { seen.push([t.get('Armor'), t.get('Power')]); return []; },
    };
    const gc = make('1', { Roll: roll, C: calc }, [
      { Name: 'Watch', DurationPolicy: 'Infinite', Period: { Period: 1 }, Executions: exec('C') },
      { Name: 'Up', DurationPolicy: 'Instant', Modifiers: [mod('Armor', 'Add', 10), mod('Power', 'Add', 10)] },
    ]);
    gc.applyEffect('Watch');
    gc.applyEffect('Up');
    gc.advance(1);
    expect(seen).toEqual([[5, 13]]);
  });

  test('a capture of an Attribute the side does not register fails the application (§9.1 test 3), after its seed is drawn', () => {
    const calc: ExecutionCalculation = { targetCaptures: [{ attribute: 'Nope', captureTime: 'OnExecution' }], execute: () => [] };
    const gc = make('1', { Roll: roll, C: calc }, [{ Name: 'Bad', DurationPolicy: 'Instant', Executions: exec('C') }]);
    expect(gc.applyEffect('Bad').outcome).toBe('rejected');
    expect(gc.controllerStreamState().draws).toBe(2);
  });
});

describe('the seam (§15.5)', () => {
  test('an effect naming a calculation nobody registered is refused: unknown-calculation', () => {
    let code: string | undefined;
    try { make('1', {}); } catch (e) { code = errorCode(e); }
    expect(code).toBe('unknown-calculation');
  });

  test('a request whose ability applies a calculation that cannot be predicted goes to the authority unpredicted (§9.5 rule 4)', () => {
    const group = new ControllerGroup({ monotonicClock: 'host', calculations: { Roll: { ...roll, predictable: false } } });
    const gc = new GameplayController({ group, effects, abilities, attributes: [{ Name: 'Health', BaseValue: 1000 }, { Name: 'Mana', BaseValue: 10 }] });
    gc.grantAbility('Strike');
    const client = new PredictionClient(gc, { epoch: 1, owner: 'p' });
    const before = gc.captureState();
    client.submit({ base: 1, seed: '42', nodes: [{ sub: 0, parent: null, ability: 'Strike' }] });
    expect(client.events).toEqual([{ type: 'authority', base: 1 }, { type: 'send', base: 1 }]);
    expect(gc.captureState()).toEqual(before);
  });

  test('applied under a speculation no request owns (a host setting it itself), it throws not-implemented once its seed is drawn', () => {
    const gc = make('1', { Roll: { ...roll, predictable: false } });
    gc.speculation = { overlay: () => {} };
    let code: string | undefined;
    try { gc.applyEffect('Hit'); } catch (e) { code = errorCode(e); }
    expect(code).toBe('not-implemented');
    // The seed is drawn before the find (§9.5 rule 3); nothing else.
    const one = new DeterministicRng('1', 0);
    one.derive();
    expect(gc.controllerStreamState()).toEqual(one.save());
  });

  test('the default Seed is the controller number in its group', () => {
    const group = new ControllerGroup();
    const a = new GameplayController({ group, attributes: [] });
    const b = new GameplayController({ group, attributes: [] });
    expect(a.controllerStreamState()).toEqual(new DeterministicRng('0', 0).save());
    expect(b.controllerStreamState()).toEqual(new DeterministicRng('1', 0).save());
  });
});

describe('streams survive checkpoints and saves (§13.8.3, §14.3.6)', () => {
  test('checkpoint and restore continue with the same words: controller, effect and activation streams', () => {
    const gc = make('21');
    gc.applyEffect('Bleed');
    gc.advance(1.5);
    const cp = gc.captureState();
    gc.advance(2);
    gc.applyEffect('Hit');
    const after = gc.baseValue('Health');
    const stream = gc.controllerStreamState();
    gc.restoreState(cp);
    gc.advance(2);
    gc.applyEffect('Hit');
    expect(gc.baseValue('Health')).toBe(after);
    expect(gc.controllerStreamState()).toEqual(stream);
  });

  test('save and load continue with the same words; the controller stream is always written', () => {
    const plain = make('33');
    plain.applyEffect('Bleed');
    plain.advance(1.5);
    const s = JSON.parse(JSON.stringify(captureController(plain, { ownerActorId: 'me', attributeSets: sets })));
    expect(s.Stream).toMatchObject({ Profile: 'ugas-pcg32-v1', Draws: 2 });
    expect(s.ActiveEffects[0].Stream.Draws).toBeGreaterThan(0);
    plain.advance(2);
    plain.applyEffect('Hit');
    const loaded = make('99');
    loaded.advance(1.5);
    restoreController(loaded, s, { ownerActorId: 'me', attributeSets: sets });
    loaded.advance(2);
    loaded.applyEffect('Hit');
    expect(loaded.baseValue('Health')).toBe(plain.baseValue('Health'));
    expect(loaded.controllerStreamState()).toEqual(plain.controllerStreamState());
  });

  test('a record without Stream on an effect with Executions is content-mismatch', () => {
    const gc = make();
    gc.applyEffect('Bleed');
    const s = JSON.parse(JSON.stringify(captureController(gc, { ownerActorId: 'me', attributeSets: sets })));
    delete s.ActiveEffects[0].Stream;
    let code: string | undefined;
    try { restoreController(make(), s, { ownerActorId: 'me', attributeSets: sets }); } catch (e) { code = errorCode(e); }
    expect(code).toBe('content-mismatch');
  });

  test('a malformed stream refuses the checkpoint and changes nothing', () => {
    const gc = make();
    gc.applyEffect('Bleed');
    const cp = gc.captureState();
    cp.effects[0]!.stream = { ...cp.effects[0]!.stream!, increment: '2' };
    let code: string | undefined;
    try { gc.restoreState(cp); } catch (e) { code = errorCode(e); }
    expect(code).toBe('checkpoint-unresolved');
    expect(gc.captureState().effects[0]!.stream!.increment).toBe('1');
  });
});

export type { ModifierResult };
