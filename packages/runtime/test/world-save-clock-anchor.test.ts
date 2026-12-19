// World save and load (§14.6): the anchor of a placement the host never moved (§18.2 rule 2), the
// Time of a save when the host advances the group, and a GC the host keeps outside the world across
// a load that sets the clock back.
import { describe, expect, test } from 'vitest';
import { InvalidSavedStateError } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { createWorld } from '../src/index.ts';
import type { Game } from '../src/game.ts';

const game = (): Game => ({
  entities: [],
  byType: {
    attribute_set: { W: { Name: 'W', Attributes: [{ Name: 'Health', DefaultBaseValue: 100 }, { Name: 'Speed', DefaultBaseValue: 10 }] } },
    gameplay_controller: { Walker: { Name: 'Walker', AttributeSets: [{ Name: 'W' }], OwnedTags: ['Unit'], StartupEffects: [] } },
    gameplay_effect: {
      Slow: { Name: 'Slow', DurationPolicy: 'Infinite', Modifiers: [{ Attribute: 'Speed', Operation: 'Add', Magnitude: -4 }] },
      Shield: { Name: 'Shield', DurationPolicy: 'HasDuration', Duration: 10 },
    },
  },
} as unknown as Game);
const scene = {
  Name: 'Marsh', Placements: [{ Controller: 'Walker', InstanceId: 'w', Position: [10, 0, 0] }],
  Regions: [{ Name: 'Swamp', Shape: 'Sphere', Origin: [10, 0, 0], Radius: 5, AppliedEffects: ['Slow'] }],
};
type Save = Record<string, any>;
const world = (group?: ControllerGroup) => createWorld(game(), undefined, { scene, ...(group && { group }) } as never);
const text = (w: ReturnType<typeof world>): Save => JSON.parse(JSON.stringify(w.save()));

describe('§14.6 the anchor of a placement the host never moved', () => {
  test('is its Position from creation, and the save holds it', () => {
    const w = world();
    expect(w.controller('w').anchor).toEqual([10, 0, 0]);
    expect(text(w).Instances[0]).toMatchObject({ Position: [10, 0, 0], Rotation: [0, 0, 0, 1] });
  });

  test('saved and loaded into a fresh world, the instance is in its region as before', () => {
    const w = world();
    w.advance(0.5);
    expect(w.regionsOf('w')).toEqual(['Swamp']);
    const s = text(w);
    const fresh = world();
    fresh.load(s);
    expect(fresh.controller('w').anchor).toEqual([10, 0, 0]);
    expect(fresh.regionsOf('w')).toEqual(['Swamp']);
    fresh.advance(0.5);
    expect(fresh.regionsOf('w')).toEqual(['Swamp']);
    expect(fresh.controller('w').currentValue('Speed')).toBe(6);
  });

  test('an entry with no Position restores no anchor: the placement Position is not read, and the instance leaves every region', () => {
    const w = world();
    w.advance(0.5);
    const s = text(w);
    delete s.Instances[0].Position;
    delete s.Instances[0].Rotation;
    w.load(s);
    expect(w.controller('w').anchor).toBeUndefined();
    expect(w.getSnapshot().instances[0]!.position).toBeNull();
    // Membership comes from the snapshot; the next evaluation finds the instance outside.
    expect(w.regionsOf('w')).toEqual(['Swamp']);
    w.evaluateRegions();
    expect(w.regionsOf('w')).toEqual([]);
    expect(w.controller('w').activeEffects().map((e) => e.effect)).not.toContain('Slow');
    expect(w.controller('w').currentValue('Speed')).toBe(10);
    expect(text(w).Instances[0].Position).toBeUndefined();
  });

  test('an entry with Rotation and no Position is malformed, and nothing changes', () => {
    const w = world();
    w.advance(0.5);
    w.setAnchorPose('w', [11, 0, 0]);
    const s = text(w);
    const before = JSON.stringify(text(w));
    delete s.Instances[0].Position;
    expect(() => w.load(s)).toThrow(expect.objectContaining({ reason: 'malformed' }));
    expect(() => w.load(s)).toThrow(InvalidSavedStateError);
    expect(JSON.stringify(text(w))).toBe(before);
    expect(w.controller('w').anchor).toEqual([11, 0, 0]);
  });
});

describe('§14.6 Time of a save when the host advances the group', () => {
  test('is the group clock, and loads back to it', () => {
    const group = new ControllerGroup();
    const w = world(group);
    group.advanceUntil(2);
    group.flush();
    const s = text(w);
    expect(s.Time).toBe(2);
    expect(w.getSnapshot().time).toBe(2);
    const g2 = new ControllerGroup();
    const fresh = world(g2);
    fresh.load(s);
    expect(g2.time).toBe(2);
    expect(fresh.getSnapshot().time).toBe(2);
    expect(fresh.controller('w').time).toBe(2);
    fresh.advance(1);
    expect(fresh.getSnapshot().time).toBe(3);
    expect(text(fresh).Time).toBe(3);
  });
});

describe('§14.6 a GC the host keeps outside the world, on the world clock, across a load that sets it back', () => {
  const mod = (Attribute: string, Magnitude: number) => ({ Attribute, Operation: 'Add', Magnitude });
  const setup = () => {
    const group = new ControllerGroup();
    const w = world(group);
    const outside = new GameplayController({
      group,
      attributes: [{ Name: 'Health', BaseValue: 100 }, { Name: 'Armor', BaseValue: 10 }],
      effects: [
        { Name: 'Shield', DurationPolicy: 'HasDuration', Duration: 10, Modifiers: [mod('Armor', 50)] },
        { Name: 'Drip', DurationPolicy: 'HasDuration', Duration: 6, Period: { Period: 1 }, Modifiers: [mod('Health', -5)] },
        { Name: 'Cool', DurationPolicy: 'HasDuration', Duration: 3, GrantedTags: ['Cooldown.Cast'] },
        { Name: 'Mark', DurationPolicy: 'Infinite', GrantedTags: ['State.Marked'] },
      ],
      abilities: [{ Name: 'Cast', Cooldown: 'Cool', Tasks: [{ Type: 'WaitDelay', Params: { Duration: 2 } }, { Type: 'ApplyEffectToOwner', Params: { EffectClass: 'Mark' } }] }],
    } as never);
    const cast = outside.grantAbility('Cast')!;
    w.advance(2);
    const s = text(w);
    // At 2: Shield (10 s), Drip (6 s, every 1 s), Cast (cooldown 3 s, waits 2 s).
    outside.applyEffect('Shield');
    outside.applyEffect('Drip');
    expect(outside.tryActivateAbility(cast).activated).toBe(true);
    w.advance(1.5);
    // At 3.5: Shield 8.5 left, Drip 4.5 left and 0.5 into its period (one execution), Cool 1.5 left, the wait 0.5 left.
    expect(outside.baseValue('Health')).toBe(95);
    return { group, w, outside, s };
  };

  test('is moved to Time, each deadline keeping the time it had left', () => {
    const { group, w, outside, s } = setup();
    const handles = outside.activeEffects();
    w.load(s);
    expect(outside.time).toBe(2);
    expect(group.time).toBe(2);
    expect(outside.activeEffects()).toEqual(handles);
    expect(outside.baseValue('Health')).toBe(95);
    expect(outside.tagCount('Cooldown.Cast')).toBe(1);
    w.advance(0.5); // 2.5: Drip executes, the wait completes
    expect(outside.baseValue('Health')).toBe(90);
    expect(outside.tagCount('State.Marked')).toBe(1);
    expect(outside.tagCount('Cooldown.Cast')).toBe(1);
    w.advance(1); // 3.5: Cool expires, Drip executes
    expect(outside.tagCount('Cooldown.Cast')).toBe(0);
    expect(outside.baseValue('Health')).toBe(85);
    w.advance(3); // 6.5: Drip's last execution, then it expires
    expect(outside.baseValue('Health')).toBe(70);
    expect(outside.activeEffects().map((e) => e.effect)).not.toContain('Drip');
    expect(outside.currentValue('Armor')).toBe(60);
    w.advance(3.5); // 10: Shield has 0.5 left
    expect(outside.currentValue('Armor')).toBe(60);
    w.advance(0.5); // 10.5: Shield expires
    expect(outside.currentValue('Armor')).toBe(10);
  });

  test('applications both ways are applied after the load, and the world advances', () => {
    const { w, outside, s } = setup();
    w.load(s);
    expect(w.controller('w').applyEffect('Shield', { source: outside }).outcome).toBe('applied');
    expect(outside.applyEffect('Shield', { source: w.controller('w') }).outcome).toBe('applied');
    w.advance(1);
    expect(w.getSnapshot().time).toBe(3);
    expect(outside.time).toBe(3);
  });

  test('a refused load leaves it exactly as it was', () => {
    const { w, outside, s } = setup();
    const before = JSON.stringify(outside.captureState());
    s.Instances[0].Rotation = [0, 0, 0, 1];
    delete s.Instances[0].Position;
    expect(() => w.load(s)).toThrow(InvalidSavedStateError);
    expect(JSON.stringify(outside.captureState())).toBe(before);
    expect(outside.time).toBe(3.5);
  });
});
