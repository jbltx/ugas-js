// The owning client's prediction (§13.4, §13.5, §13.8) through PredictionClient's own API.
import { describe, expect, test } from 'vitest';
import { errorCode } from '../../src/errors.ts';
import { ControllerGroup, GameplayController } from '../../src/gc/controller.ts';
import { PredictionClient, type PredictionOptions, type PredictionUpdate } from '../../src/gc/prediction.ts';
import type { ControllerCheckpoint } from '../../src/gc/checkpoint.ts';

const effects: Record<string, unknown> = {
  Cost10: { Name: 'Cost10', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: -10 }] },
  Hit: { Name: 'Hit', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -1 }] },
  HitAO: { Name: 'HitAO', DurationPolicy: 'Instant', EffectTags: ['Gameplay.Effect.AuthoritativeOnly'], Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -1 }] },
};
const wait = { Type: 'WaitGameplayEvent', Params: { EventTag: 'Event.Never' } };
const abilities: Record<string, unknown> = {
  Fire: { Name: 'Fire', Cost: 'Cost10', Tasks: [wait] },
  Bolt: { Name: 'Bolt', Cost: 'Cost10', Tasks: [wait] },
  Strike: { Name: 'Strike', Tasks: [{ Type: 'ApplyEffectToTarget', Params: { EffectClass: 'Hit' } }, wait] },
  StrikeAO: { Name: 'StrikeAO', Tasks: [{ Type: 'ApplyEffectToTarget', Params: { EffectClass: 'HitAO' } }, wait] },
};

function setup(options: Partial<PredictionOptions> = {}) {
  const group = new ControllerGroup({ monotonicClock: 'host' });
  const gc = new GameplayController({
    group, attributes: [{ Name: 'Mana', BaseValue: 100 }],
    resolveEffect: (n) => effects[n], resolveAbility: (n) => abilities[n],
  });
  const enemy = new GameplayController({ group, attributes: [{ Name: 'Health', BaseValue: 100 }] });
  for (const a of Object.keys(abilities)) gc.grantAbility(a);
  const client = new PredictionClient(gc, { epoch: 1, owner: 'p', resolveTarget: () => enemy, ...options });
  const fire = (base: number, ability = 'Fire', seed: string | null = 's') => client.submit({ base, ...(seed !== null && { seed }), nodes: [{ sub: 0, parent: null, ability }] });
  const update = (u: Partial<PredictionUpdate> & { revision: number; state: ControllerCheckpoint }): PredictionUpdate => ({
    epoch: 1, owner: 'p', checkpointFrame: 0, resolvedThrough: 0, outcomes: [], includedBases: [], completeHistory: true, ...u,
  });
  return { group, gc, enemy, client, fire, update, mana: () => gc.currentValue('Mana') };
}

const codeOf = (f: () => void) => {
  try { f(); } catch (e) { return errorCode(e); }
  return undefined;
};

describe('PredictionClient', () => {
  test('predicts a request, then the authority confirms it', () => {
    const { client, fire, update, gc, mana } = setup();
    fire(1);
    expect(mana()).toBe(90);
    expect(client.pending()).toEqual([1]);
    expect(client.journalBases()).toEqual([1]);
    const confirmed = gc.captureState();
    client.step(16, 16);
    expect(client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], checkpointFrame: 1, state: confirmed }))).toEqual({ status: 'applied' });
    expect(mana()).toBe(90);
    expect(client.pending()).toEqual([]);
    expect(client.journalBases()).toEqual([]);
    expect(client.watermark).toBe(1);
    expect(client.revision).toBe(1);
  });

  test('predicts a request, then the authority rejects it and the controller rolls back', () => {
    const { client, fire, update, gc, mana } = setup();
    const before = gc.captureState();
    fire(1);
    client.step(16, 16);
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [false] }], checkpointFrame: 1, state: before }));
    expect(mana()).toBe(100);
    expect(gc.captureState().abilities.active).toEqual([]);
  });

  test('replays the later requests on top of an update, and the group clock follows the rollback', () => {
    const { client, fire, update, gc, group, mana } = setup();
    fire(1);
    const afterFirst = gc.captureState();
    client.step(10, 10);
    fire(2, 'Bolt');
    client.step(10, 10);
    expect(mana()).toBe(80);
    expect(gc.time).toBe(20);
    // The checkpoint is of frame 0 (request 1 only): both steps and request 2 replay on it.
    client.receive(update({ revision: 1, resolvedThrough: 1, outcomes: [{ base: 1, accepted: [true] }], checkpointFrame: 0, state: afterFirst }));
    expect(mana()).toBe(80);
    expect(client.journalBases()).toEqual([2]);
    expect(client.events.filter((e) => e.type === 'replay' || e.type === 'replay-step')).toEqual([
      { type: 'replay-step', frame: 1 }, { type: 'replay', base: 2 }, { type: 'replay-step', frame: 2 },
    ]);
    expect(gc.time).toBe(20);
    expect(group.time).toBe(20);
  });

  test('the window expires by time and by frames, discarding speculation', () => {
    const byTime = setup({ maxMillis: 100 });
    byTime.fire(1);
    byTime.client.step(60, 1);
    expect(byTime.client.ready).toBe(true);
    byTime.client.checkClock(40);
    expect(byTime.client.ready).toBe(false);
    expect(byTime.mana()).toBe(100);
    expect(byTime.client.events.at(-1)).toEqual({ type: 'expired' });

    const byFrames = setup({ maxFrames: 2 });
    byFrames.fire(1);
    // Two frames from the request's frame: the second step reaches the bound.
    byFrames.client.step(1, 1);
    expect(byFrames.client.ready).toBe(true);
    byFrames.client.step(1, 1);
    expect(byFrames.client.ready).toBe(false);
    expect(byFrames.mana()).toBe(100);
    // Not ready: a new request waits for the authority.
    byFrames.fire(2);
    expect(byFrames.mana()).toBe(100);
    expect(byFrames.client.events.at(-2)).toEqual({ type: 'authority', base: 2 });
  });

  test('a request identity is never reused with another payload', () => {
    const { client, fire, mana } = setup();
    fire(1);
    fire(1); // a retransmission
    expect(mana()).toBe(90);
    expect(codeOf(() => client.submit({ base: 1, seed: 's', nodes: [{ sub: 0, parent: null, ability: 'Strike' }] }))).toBe('request-identity-reused');
    expect(codeOf(() => fire(3))).toBe('invalid-base');
    expect(codeOf(() => client.submit({ base: 2, seed: 's', nodes: [{ sub: 0, parent: null, ability: 'Fire' }, { sub: 1, parent: 5, ability: 'Fire' }] }))).toBe('invalid-parent');
  });

  test('the request budget bounds the identities known at once', () => {
    const { fire } = setup({ maxRequests: 1 });
    fire(1);
    expect(codeOf(() => fire(2))).toBe('request-budget-exhausted');
  });

  test('a request without a seed is not predicted', () => {
    const { client, fire, mana } = setup();
    fire(1, 'Fire', null);
    expect(mana()).toBe(100);
    expect(client.pending()).toEqual([1]);
  });

  test('an application on another controller is an overlay; cancel retires it', () => {
    const { client, enemy } = setup();
    client.submit({ base: 1, seed: 's', nodes: [{ sub: 0, parent: null, ability: 'Strike', target: 'enemy' }] });
    expect(client.overlays()).toEqual(['1:0']);
    expect(enemy.currentValue('Health')).toBe(100);
    client.cancel(1);
    expect(client.overlays()).toEqual([]);
    expect(client.events.at(-1)).toEqual({ type: 'cancel', base: 1 });
  });

  test('an AuthoritativeOnly effect is not predicted', () => {
    const { client, enemy } = setup();
    client.submit({ base: 1, seed: 's', nodes: [{ sub: 0, parent: null, ability: 'StrikeAO', target: 'enemy' }] });
    expect(client.overlays()).toEqual([]);
    expect(enemy.currentValue('Health')).toBe(100);
  });

  test('an invalid update resyncs; a stale one is ignored', () => {
    const { client, fire, update, gc } = setup();
    fire(1);
    const s = gc.captureState();
    expect(client.receive(update({ revision: 1, resolvedThrough: 2, state: s }))).toEqual({ status: 'resync', reason: 'watermark-beyond-allocation' });
    expect(client.ready).toBe(false);
    expect(client.receive(update({ revision: 0, state: s }))).toEqual({ status: 'ignored' });
    expect(client.receive(update({ revision: 1, epoch: 9, state: s }))).toEqual({ status: 'ignored' });
  });

  test('receipt names a known request', () => {
    const { client, fire } = setup();
    fire(1);
    client.receipt(1);
    expect(codeOf(() => client.receipt(2))).toBe('unknown-request');
  });

  test('reconnect starts a new epoch and forgets identities', () => {
    const { client, fire, mana } = setup();
    fire(1);
    expect(codeOf(() => client.reconnect(1))).toBe('epoch-unchanged');
    client.reconnect(2);
    expect(client.epoch).toBe(2);
    expect(client.pending()).toEqual([]);
    expect(client.ready).toBe(false);
    expect(mana()).toBe(100);
    expect(codeOf(() => client.reconnect(1))).toBe('epoch-retired');
    fire(1); // Bases restart at 1
    expect(client.pending()).toEqual([1]);
  });

  test('time cannot move backwards', () => {
    const { client } = setup();
    expect(codeOf(() => client.step(-1, 0))).toBe('time-backwards');
    expect(codeOf(() => client.checkClock(-1))).toBe('time-backwards');
  });
});
