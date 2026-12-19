// The scenario driver's ability parts (conformance/core/README.md on spec main, "Ability
// activation"): `world.abilities` written inline, the `trigger` and `ungrant` entries, the
// `ungrant` check, `activate` by handle and by name, and `active` with no grant. The corpus
// scenarios E37 to E52 are not in the installed package yet, so the scenarios here are small and inline.
import { describe, expect, test } from 'vitest';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import { ScenarioError, UNSUPPORTED, type CoreScenario } from '../src/scenario/types.ts';

const attributes = [{ Name: 'Mana', BaseValue: 100 }, { Name: 'Health', BaseValue: 100 }];
const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s, { trace: true });
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const passes = (s: CoreScenario) => expect(compareCore(s, play(s).observations)).toEqual([]);
const base = { series: 'E', title: '', spec: ['8.3'] };
const cost = (name: string, n: number) => ({ Name: name, DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: -n }] });
const owned = (name: string, tag: string) => ({ Name: name, DurationPolicy: 'Infinite', GrantedTags: [tag] });
const scenario = (x: Record<string, unknown>) => ({ ...base, duration: 5, ...x }) as unknown as CoreScenario;

describe('scenario abilities written inline', () => {
  test('an inline ability pays its cost and runs its task at the level of its grant', () => {
    passes(scenario({
      id: 'A01',
      world: {
        attributes, curves: [{ Name: 'Tier', Points: [{ In: 1, Out: 10 }, { In: 2, Out: 20 }, { In: 3, Out: 30 }] }],
        effects: [
          { Name: 'Sword', DurationPolicy: 'Infinite', GrantedAbilities: [{ AbilityClass: 'Strike', Level: 3 }] },
          { Name: 'StrikeCost', DurationPolicy: 'Instant', Modifiers: [{ Attribute: 'Mana', Operation: 'Add', Magnitude: { Type: 'ScalableFloat', Value: -1, Curve: 'Tier' } }] },
        ],
        abilities: [{ Name: 'Strike', Cost: 'StrikeCost', Tasks: [{ Type: 'ApplyEffectToOwner', Params: { EffectClass: 'StrikeCost' } }] }],
      },
      timeline: [{ id: 's', at: 1, apply: 'Sword', level: 2 }, { id: 'a', at: 2, activate: 'Strike' }],
      expect: [
        { check: 'activation', id: 'a', outcome: 'activated' },
        { check: 'state', after: 'a', current: { Mana: 40 } },
        { check: 'active', at: 2, ability: 'Strike', active: false },
      ],
    }));
  });

  test('an inline world without abilities still activates nothing', () => {
    const s = scenario({ id: 'A02', world: { attributes, effects: [] }, timeline: [{ at: 1, activate: 'Strike' }], expect: [] });
    expect(playCoreScenario(s)).toBe(UNSUPPORTED);
  });

  test('an ability the scenario names must be written', () => {
    const s = scenario({ id: 'A03', world: { attributes, effects: [], abilities: [{ Name: 'Strike' }] }, timeline: [{ at: 1, activate: 'Kick' }], expect: [] });
    expect(() => playCoreScenario(s)).toThrow(ScenarioError);
  });

  test('a Cost that is not Instant is refused at grant: no grant, the effect still applies and its other entries grant', () => {
    passes(scenario({
      id: 'A04',
      world: {
        attributes,
        effects: [
          { Name: 'Kit', DurationPolicy: 'Infinite', GrantedTags: ['Item.Kit'], GrantedAbilities: [{ AbilityClass: 'Bad' }, { AbilityClass: 'Good' }] },
          owned('Slow', 'State.Slow'),
        ],
        abilities: [{ Name: 'Bad', Cost: 'Slow' }, { Name: 'Good' }],
      },
      timeline: [{ id: 'k', at: 1, apply: 'Kit' }, { id: 'bad', at: 2, activate: 'Bad' }],
      expect: [
        { check: 'application', id: 'k', outcome: 'applied' },
        { check: 'grants', after: 'k', grants: [{ ability: 'Good', level: 1, held_by: 'k' }] },
        { check: 'state', after: 'k', tags: { 'Item.Kit': 1 } },
        { check: 'activation', id: 'bad', outcome: 'rejected' },
        { check: 'active', at: 2, ability: 'Bad', active: false },
      ],
    }));
  });

  test('activate without a grant now is a rejected attempt, and active is false', () => {
    passes(scenario({
      id: 'A05',
      world: { attributes, effects: [{ Name: 'Sword', DurationPolicy: 'HasDuration', Duration: 1, GrantedAbilities: [{ AbilityClass: 'Strike' }] }], abilities: [{ Name: 'Strike' }] },
      timeline: [{ id: 's', at: 0, apply: 'Sword' }, { id: 'late', at: 2, activate: 'Strike' }],
      expect: [
        { check: 'activation', id: 'late', outcome: 'rejected' },
        { check: 'active', at: 3, ability: 'Strike', active: false },
      ],
    }));
  });

  test('activate with a held_by handle runs the grant it names, not the first in grant order', () => {
    const s = scenario({
      id: 'A06',
      world: {
        attributes,
        grants: [{ AbilityClass: 'Strike' }],
        effects: [{ Name: 'Sword', DurationPolicy: 'Infinite', GrantedAbilities: [{ AbilityClass: 'Strike', Level: 2 }] }, owned('Mark', 'Ran')],
        abilities: [{ Name: 'Strike', Tags: { ActivationOwnedTags: ['State.Striking'] }, Tasks: [{ Type: 'WaitDelay', Params: { Duration: 1 } }] }],
      },
      timeline: [{ id: 's', at: 0, apply: 'Sword' }, { id: 'a', at: 1, activate: 'Strike', handle: { held_by: 's' } }],
      expect: [
        { check: 'activation', id: 'a', outcome: 'activated' },
        { check: 'state', after: 'a', tags: { 'State.Striking': 1 } },
      ],
    });
    passes(s);
    // The generated effect of the activation's owned tags has no event (README, "Run traces").
    expect(play(s).trace!.events.map((e) => e.effect ?? e.ability)).toEqual(['Sword', 'Strike', 'Strike']);
  });
});

describe('scenario trigger and ungrant entries', () => {
  const zap = {
    attributes,
    grants: [{ AbilityClass: 'Zap', InputID: 'Fire' }],
    effects: [
      { Name: 'Wand', DurationPolicy: 'Infinite', GrantedAbilities: [{ AbilityClass: 'Zap', InputID: 'Fire' }] },
      cost('ZapCost', 30),
    ],
    abilities: [{ Name: 'Zap', Cost: 'ZapCost' }],
  };

  test('a trigger attempts every bound grant in grant order, each event marked with the trigger', () => {
    const s = scenario({
      id: 'A07', world: zap,
      timeline: [{ id: 'w', at: 0, apply: 'Wand' }, { id: 'fire', at: 1, trigger: 'Fire' }],
      expect: [
        { check: 'state', before: 'fire', current: { Mana: 100 } },
        { check: 'state', after: 'fire', current: { Mana: 40 } },
      ],
    });
    passes(s);
    expect(play(s).trace!.events.filter((e) => e.ability !== undefined).map((e) => [e.event, e.timeline]))
      .toEqual([['activated', 1], ['ended', undefined], ['activated', 1], ['ended', undefined]]);
  });

  test('a trigger goes on after an attempt that fails', () => {
    passes(scenario({
      id: 'A08', world: { ...zap, attributes: [{ Name: 'Mana', BaseValue: 50 }] },
      timeline: [{ id: 'w', at: 0, apply: 'Wand' }, { id: 'fire', at: 1, trigger: 'Fire' }],
      expect: [{ check: 'state', after: 'fire', current: { Mana: 20 } }],
    }));
  });

  test('ungrant on a grant an instance holds returns false and changes nothing', () => {
    const s = scenario({
      id: 'A09', world: zap,
      timeline: [{ id: 'w', at: 0, apply: 'Wand' }, { id: 'u', at: 1, ungrant: 'Zap', handle: { held_by: 'w' } }],
      expect: [
        { check: 'ungrant', id: 'u', removed: false },
        { check: 'grants', after: 'u', grants: [{ ability: 'Zap', level: 1, input: 'Fire' }, { ability: 'Zap', level: 1, input: 'Fire', held_by: 'w' }] },
      ],
    });
    passes(s);
    expect(play(s).trace!.events.map((e) => e.event)).toEqual(['applied']);
    expect(compareCore(s, [{ removed: true }, play(s).observations[1]!])).toEqual(['expect[0] ungrant: removed: expected false, got true']);
  });

  test('an ungrant entry needs a held_by handle', () => {
    const s = scenario({ id: 'A10', world: zap, timeline: [{ id: 'u', at: 1, ungrant: 'Zap' }], expect: [] });
    expect(() => playCoreScenario(s)).toThrow(ScenarioError);
  });
});

describe('§10.7 rule 9: an event made while another is processed', () => {
  test('a cleanup removal during the removal of the granting instance completes a tag wait before that instance\'s tags leave', () => {
    // Strike, granted by Sword, applies Guard and waits; removing Sword cancels Strike, whose
    // cleanup removes Guard. Watch's wait on State.Guard completes then, and Probe needs
    // Item.Sword, which Sword still grants at that moment.
    passes(scenario({
      id: 'A11', duration: 4,
      world: {
        attributes,
        grants: [{ AbilityClass: 'Watch' }],
        effects: [
          { Name: 'Sword', DurationPolicy: 'Infinite', GrantedTags: ['Item.Sword'], GrantedAbilities: [{ AbilityClass: 'Strike' }] },
          owned('Guard', 'State.Guard'),
          { Name: 'Probe', DurationPolicy: 'Infinite', ApplicationRequiredTags: ['Item.Sword'], GrantedTags: ['Seen.Sword'] },
        ],
        abilities: [
          { Name: 'Strike', Tasks: [
            { Type: 'ApplyEffectToOwner', Params: { EffectClass: 'Guard' } },
            { Type: 'WaitDelay', Params: { Duration: 5 } },
            { Type: 'RemoveEffectFromOwner', Params: { EffectClass: 'Guard' } },
          ] },
          { Name: 'Watch', Tasks: [
            { Type: 'WaitTagRemoved', Params: { Tag: 'State.Guard' } },
            { Type: 'ApplyEffectToOwner', Params: { EffectClass: 'Probe' } },
          ] },
        ],
      },
      timeline: [
        { id: 's', at: 0, apply: 'Sword', remove_at: 3 },
        { id: 'strike', at: 1, activate: 'Strike' },
        { id: 'watch', at: 2, activate: 'Watch' },
      ],
      expect: [
        { check: 'state', at: 3, tags: { 'State.Guard': 0, 'Item.Sword': 0, 'Seen.Sword': 1 } },
        { check: 'active', at: 3, ability: 'Watch', active: false },
        { check: 'events', effect: 'Probe', sequence: [{ event: 'applied', at: 3 }] },
      ],
    }));
  });
});
