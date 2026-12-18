// Asynchronous activation validation, §8.8 Path A, on the GameplayController API.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { GameplayController } from '../../src/gc/controller.ts';

const wait = [{ Type: 'WaitGameplayEvent', Params: { EventTag: 'Event.Go' } }];
const effects = [
  { Name: 'Cost10', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: -10 }] },
  { Name: 'CD', DurationPolicy: 'HasDuration', Duration: 100, GrantedTags: ['Cooldown.Spell'] },
  { Name: 'Silence', DurationPolicy: 'Infinite', GrantedTags: ['State.Silenced'] },
  { Name: 'Drain', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Override', Magnitude: 0 }] },
];
const spell = (name: string) => ({ Name: name, Cost: 'Cost10', Tasks: wait,
  Tags: { ActivationBlockedTags: ['State.Silenced'], ActivationOwnedTags: [`State.Casting.${name}`] } });

function make(options: { maxAttemptIds?: number; mana?: number } = {}) {
  const gc = new GameplayController({
    attributes: [{ Name: 'Mana', BaseValue: options.mana ?? 100 }],
    effects, abilities: [{ ...spell('Spell'), Cooldown: 'CD' }, spell('Other'), spell('Third')],
    asyncValidation: { defaultTimeout: 5, ...(options.maxAttemptIds !== undefined && { maxAttemptIds: options.maxAttemptIds }) },
  });
  const handles = ['Spell', 'Other', 'Third'].map((n) => gc.grantAbility(n)!);
  const trace = () => gc.attemptEvents.map((e) => `${e.event}:${e.attemptId}`);
  return { gc, handles, trace };
}

const thrown = (f: () => unknown) => {
  try { f(); } catch (e) { return errorCode(e); }
  return undefined;
};

describe('asynchronous activation (§8.8 Path A)', () => {
  test('pending consumes nothing; an ok result commits', () => {
    const { gc, handles, trace } = make();
    expect(gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' })).toMatchObject({ phase: 'PendingConfirmation', deadline: 5 });
    expect([gc.currentValue('Mana'), gc.allTagCount('Cooldown.Spell'), gc.isAbilityActive(handles[0]!)]).toEqual([100, 0, false]);
    gc.resolveAsyncValidation('A', true);
    expect(gc.attempts()[0]).toMatchObject({ phase: 'Active', outcome: 'Accepted', holdsOwnedTags: true });
    expect([gc.currentValue('Mana'), gc.allTagCount('Cooldown.Spell'), gc.isAbilityActive(handles[0]!)]).toEqual([90, 1, true]);
    gc.resolveAsyncValidation('A', false); // a later callback changes nothing
    expect(trace()).toEqual(['pending:A', 'accepted:A']);
  });

  test('a failed result rejects and consumes nothing', () => {
    const { gc, trace } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.resolveAsyncValidation('A', false);
    expect(gc.attempts()[0]).toMatchObject({ phase: 'Ended', outcome: 'Rejected', rejected: 'Validation' });
    expect(gc.currentValue('Mana')).toBe(100);
    expect(trace()).toEqual(['pending:A', 'rejected:A']);
  });

  test('the deadline: a result just before commits, the deadline itself rejects, processed or not', () => {
    const { gc } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeout: 1 });
    gc.advance(0.999);
    gc.resolveAsyncValidation('A', true);
    expect(gc.attempts()[0]!.outcome).toBe('Accepted');
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Other', timeout: 1 });
    gc.advanceUntil(gc.time + 1); // the clock is at the deadline; it is not processed yet
    expect(gc.attempts()[1]!.phase).toBe('PendingConfirmation');
    gc.resolveAsyncValidation('B', true);
    expect(gc.attempts()[1]).toMatchObject({ outcome: 'Rejected', rejected: 'Deadline' });
    gc.startAsyncActivation({ attemptId: 'C', ability: 'Third', timeout: 1 });
    gc.advance(1);
    expect(gc.attempts()[2]).toMatchObject({ outcome: 'Rejected', rejected: 'Deadline' });
  });

  test('every requirement is rechecked at commit, the attempt itself excluded', () => {
    const { gc } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.applyEffect('Silence');
    gc.resolveAsyncValidation('A', true);
    expect(gc.attempts()[0]).toMatchObject({ outcome: 'Rejected', rejected: 'BlockedTags' });
    const two = make({ mana: 10 });
    two.gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    two.gc.startAsyncActivation({ attemptId: 'B', ability: 'Other' });
    two.gc.resolveAsyncValidation('B', true);
    two.gc.resolveAsyncValidation('A', true);
    expect(two.gc.attempts().map((s) => s.rejected ?? s.outcome)).toEqual(['Cost', 'Accepted']);
    expect(two.gc.currentValue('Mana')).toBe(0);
  });

  test('a pending attempt blocks another activation of the grant, sync or async', () => {
    const { gc, handles } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(gc.tryActivateAbility(handles[0]!).failed).toBe('ConflictingActivation');
    expect(gc.startAsyncActivation({ attemptId: 'B', ability: 'Spell' }).rejected).toBe('ConflictingActivation');
  });

  test('cancel while pending consumes nothing; a late result is discarded; cancel after commit keeps the cost', () => {
    const { gc, trace } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.cancelAttempt('A');
    gc.resolveAsyncValidation('A', true);
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Spell' });
    gc.resolveAsyncValidation('B', true);
    gc.cancelAttempt('B');
    gc.cancelAttempt('B');
    gc.cancelAttempt('ghost');
    expect(trace()).toEqual(['pending:A', 'cancelled:A', 'pending:B', 'accepted:B', 'ended:B']);
    expect(gc.attempts().map((s) => [s.outcome, s.phase, s.holdsOwnedTags])).toEqual([['Cancelled', 'Ended', false], ['Accepted', 'Ended', false]]);
    expect([gc.currentValue('Mana'), gc.allTagCount('Cooldown.Spell')]).toEqual([90, 1]);
  });

  test('ungrant retires every attempt of the grants in start order, active or pending', () => {
    const { gc, handles, trace } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.resolveAsyncValidation('A', true);
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Third' });
    gc.startAsyncActivation({ attemptId: 'C', ability: 'Other' });
    gc.resolveAsyncValidation('C', true);
    gc.ungrantAbilities([handles[1]!, handles[0]!, handles[2]!]);
    expect(trace().slice(5)).toEqual(['ended:A', 'cancelled:B', 'ended:C']);
    expect(gc.grantedAbilities()).toEqual([]);
    gc.advance(10); // a retired attempt's deadline does nothing
    expect(gc.startAsyncActivation({ attemptId: 'D', ability: 'Spell' }).rejected).toBe('Granted');
  });

  test('a retransmission changes nothing, whatever became of the attempt', () => {
    const { gc, trace } = make();
    gc.applyEffect('Silence');
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeout: 5 })).toMatchObject({ outcome: 'Rejected', rejected: 'BlockedTags' });
    expect(trace()).toEqual(['rejected:A']);
  });

  test('a reused ID with another payload throws, changing nothing', () => {
    const { gc } = make();
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'A', ability: 'Other' }))).toBe('request-identity-reused');
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeout: 7 }))).toBe('request-identity-reused');
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'Z', ability: 'Spell', timeout: 0 }))).toBe('invalid-timeout');
    expect(gc.attempts().length).toBe(1);
  });

  test('the request budget counts every new ID, whatever its outcome; a retransmission adds nothing', () => {
    const { gc } = make({ maxAttemptIds: 2 });
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    gc.startAsyncActivation({ attemptId: 'B', ability: 'Spell' }); // rejected: conflict
    gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell' });
    expect(thrown(() => gc.startAsyncActivation({ attemptId: 'C', ability: 'Other' }))).toBe('request-budget-exhausted');
    expect(gc.attempts().map((s) => s.attemptId)).toEqual(['A', 'B']);
  });

  test('deadlines fire in deadline order then start order, however time is advanced', () => {
    const run = (steps: number[]) => {
      const { gc } = make();
      gc.startAsyncActivation({ attemptId: 'A', ability: 'Spell', timeout: 0.5 });
      gc.startAsyncActivation({ attemptId: 'B', ability: 'Other', timeout: 0.2 });
      gc.startAsyncActivation({ attemptId: 'C', ability: 'Third', timeout: 0.2 });
      for (const dt of steps) gc.advance(dt);
      return gc.attemptEvents.map((e) => ({ ...e }));
    };
    const once = run([0.6]);
    expect(once.map((e) => `${e.event}:${e.attemptId}@${e.at}`).slice(3)).toEqual(['rejected:B@0.2', 'rejected:C@0.2', 'rejected:A@0.5']);
    expect(run(Array.from({ length: 60 }, () => 0.01))).toEqual(once);
    expect(run([0.2, 0.3, 0.1])).toEqual(once);
  });
});
