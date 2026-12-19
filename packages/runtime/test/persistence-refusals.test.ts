// The reasons a load refuses a saved document (§14.4.1), case by case, for a controller restore,
// a world load and an advance (§14.5: refused as a load is, but for value-mismatch and dependency-cycle).
import { describe, expect, test } from 'vitest';
import { errorCode } from '../src/errors.ts';
import { ControllerGroup, GameplayController } from '../src/gc/controller.ts';
import { captureController, restoreController, type GCSnapshot } from '../src/persistence.ts';
import { advanceSnapshot, advanceWorldSave } from '../src/offline.ts';
import { createWorld, loadGame } from '../src/index.ts';
import type { WorldSave } from '../src/world-save.ts';
import { arenaFiles } from './helpers.ts';

const code = (fn: () => unknown): string | undefined => { try { fn(); } catch (e) { return errorCode(e) ?? String(e); } return 'accepted'; };
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const effects = [
  { Name: 'Aura', DurationPolicy: 'Infinite', Modifiers: [{ Attribute: 'Armor', Operation: 'Add', Magnitude: { Type: 'AttributeBased', BackingAttribute: 'Power' } }] },
];
const make = (group: ControllerGroup, power: number) => new GameplayController({
  group, effects, attributes: [{ Name: 'Health', BaseValue: 100 }, { Name: 'Power', BaseValue: power }, { Name: 'Armor', BaseValue: 0 }],
});
const sets = [{ name: 'S', attributes: ['Health', 'Power', 'Armor'] }];

describe('1. a record instigated by another GC holds every Attribute its late Source reads read', () => {
  const setup = () => {
    const g = new ControllerGroup();
    const a = make(g, 3);
    const b = make(g, 0);
    b.applyEffect('Aura', { source: a });
    const s = copy(captureController(b, { ownerActorId: 'b', attributeSets: sets, actorId: (gc) => (gc === a ? 'a' : undefined) })) as GCSnapshot;
    expect(s.ActiveEffects[0]).toMatchObject({ InstigatorGC: 'a', SourceLastValues: { Power: 3 } });
    const lacking = copy(s);
    delete lacking.ActiveEffects[0]!.SourceLastValues;
    return { g, a, s, lacking };
  };

  test('1a/1b: lacking one, a load refuses it, the instigator present or absent', () => {
    const { g, a, lacking } = setup();
    expect(code(() => restoreController(make(g, 0), lacking, { ownerActorId: 'b', attributeSets: sets, actor: (id) => (id === 'a' ? a : undefined) }))).toBe('content-mismatch');
    expect(code(() => restoreController(make(new ControllerGroup(), 0), lacking, { ownerActorId: 'b', attributeSets: sets }))).toBe('content-mismatch');
  });

  test('1c: an advance refuses it too', () => {
    const { lacking } = setup();
    const gc = make(new ControllerGroup(), 0);
    expect(code(() => advanceSnapshot(gc, lacking, 0))).toBe('content-mismatch');
    expect(code(() => advanceSnapshot(gc, lacking, 1))).toBe('content-mismatch');
  });

  test('1d: extra keys are ignored', () => {
    const { g, a, s } = setup();
    const extra = copy(s);
    extra.ActiveEffects[0]!.SourceLastValues = { Power: 3, Health: 7, Nothing: 1 };
    expect(code(() => restoreController(make(g, 0), extra, { ownerActorId: 'b', attributeSets: sets, actor: (id) => (id === 'a' ? a : undefined) }))).toBe('accepted');
    expect(code(() => restoreController(make(new ControllerGroup(), 0), extra, { ownerActorId: 'b', attributeSets: sets }))).toBe('accepted');
    expect(code(() => advanceSnapshot(make(new ControllerGroup(), 0), extra, 1))).toBe('accepted');
  });

  test('1a/1b/1c/1d in a world save', () => {
    const siphon = { path: 'entities/extra_effects.yaml', text: ['$schema: https://ugas.jbltx.com/v1.0.0-draft.21/schemas/gameplay_effect.json', 'Name: Siphon', 'DurationPolicy: Infinite',
      'Modifiers:', '  - Attribute: Armor', '    Operation: Add', '    Magnitude: { Type: AttributeBased, BackingAttribute: AttackPower }', ''].join('\n') };
    const game = loadGame([...arenaFiles(), siphon]).game;
    const w = createWorld(game, 'Arena');
    w.controller('goblin-1').applyEffect('Siphon', { source: w.controller('player-1') });
    const s = copy(w.save());
    const rec = (x: WorldSave) => x.Instances.find((i) => i.InstanceId === 'goblin-1')!.Snapshot.ActiveEffects.find((r) => r.InstigatorGC === 'player-1')!;
    const lacking = copy(s);
    delete rec(lacking).SourceLastValues;
    const gone = copy(lacking);
    gone.Instances = gone.Instances.filter((i) => i.InstanceId !== 'player-1');
    expect(code(() => createWorld(game, 'Arena').load(lacking))).toBe('content-mismatch');
    expect(code(() => createWorld(game, 'Arena').load(gone))).toBe('content-mismatch');
    expect(code(() => advanceWorldSave(game, lacking, 1))).toBe('content-mismatch');
    expect(code(() => advanceWorldSave(game, gone, 0))).toBe('content-mismatch');
    const extra = copy(s);
    rec(extra).SourceLastValues = { ...rec(extra).SourceLastValues, Health: 1, Nothing: 2 };
    expect(code(() => createWorld(game, 'Arena').load(extra))).toBe('accepted');
    expect(code(() => advanceWorldSave(game, extra, 1))).toBe('accepted');
  });
});

describe('2. a set or attribute the target does not register', () => {
  const game = () => loadGame(arenaFiles()).game;
  const goblin = (x: WorldSave) => x.Instances.find((i) => i.InstanceId === 'goblin-1')!.Snapshot;
  const base = () => copy(createWorld(game(), 'Arena').save());

  test('2a: a set the data has and the GC does not register is unknown-reference', () => {
    const s = base();
    goblin(s).AttributeSets.push({ Name: 'SpellcastingSet', Attributes: [{ Name: 'Mana', BaseValue: 100 }] });
    expect(code(() => createWorld(game(), 'Arena').load(s))).toBe('unknown-reference');
    // A controller restore, the target registering one set only.
    const gc = make(new ControllerGroup(), 0);
    const snap = copy(captureController(gc, { ownerActorId: 'b', attributeSets: sets })) as GCSnapshot;
    snap.AttributeSets.push({ Name: 'Other', Attributes: [{ Name: 'Power', BaseValue: 1 }] });
    expect(code(() => restoreController(make(new ControllerGroup(), 0), snap, { ownerActorId: 'b', attributeSets: sets }))).toBe('unknown-reference');
  });

  test('2b: an attribute of a registered set the target does not register is unknown-reference', () => {
    const s = base();
    goblin(s).AttributeSets.find((set) => set.Name === 'VitalStatsSet')!.Attributes.push({ Name: 'Mana', BaseValue: 100 });
    expect(code(() => createWorld(game(), 'Arena').load(s))).toBe('unknown-reference');
    const gc = make(new ControllerGroup(), 0);
    const snap = copy(captureController(gc, { ownerActorId: 'b', attributeSets: sets })) as GCSnapshot;
    snap.AttributeSets[0]!.Attributes.push({ Name: 'Mana', BaseValue: 1 });
    expect(code(() => restoreController(make(new ControllerGroup(), 0), snap, { ownerActorId: 'b', attributeSets: sets }))).toBe('unknown-reference');
  });

  test('2c: a registered attribute with no Base Value is content-mismatch', () => {
    const s = base();
    const vital = goblin(s).AttributeSets.find((set) => set.Name === 'VitalStatsSet')!;
    vital.Attributes = vital.Attributes.slice(1);
    expect(code(() => createWorld(game(), 'Arena').load(s))).toBe('content-mismatch');
    const gc = make(new ControllerGroup(), 0);
    const snap = copy(captureController(gc, { ownerActorId: 'b', attributeSets: sets })) as GCSnapshot;
    snap.AttributeSets[0]!.Attributes.shift();
    expect(code(() => restoreController(make(new ControllerGroup(), 0), snap, { ownerActorId: 'b', attributeSets: sets }))).toBe('content-mismatch');
    // An advance with a target makes it; a world save names its target; a lone snapshot names none.
    expect(code(() => advanceSnapshot(gc, snap, 1, { load: { ownerActorId: 'b', attributeSets: sets } }))).toBe('content-mismatch');
    expect(code(() => advanceWorldSave(game(), s, 1))).toBe('content-mismatch');
    expect(code(() => advanceSnapshot(gc, snap, 1))).toBe('accepted');
    expect(advanceSnapshot(gc, snap, 1).snapshot.AttributeSets).toEqual(snap.AttributeSets);
  });

  test('an attribute listed under a set that does not have it is unknown-reference at a load and a world advance', () => {
    const s = base();
    const g = goblin(s);
    const vital = g.AttributeSets.find((set) => set.Name === 'VitalStatsSet')!;
    const combat = g.AttributeSets.find((set) => set.Name === 'CombatStatsSet')!;
    vital.Attributes.push(combat.Attributes.shift()!);
    expect(code(() => createWorld(game(), 'Arena').load(s))).toBe('unknown-reference');
    expect(code(() => advanceWorldSave(game(), s, 1))).toBe('unknown-reference');
    const two = [{ name: 'A', attributes: ['Health', 'Power'] }, { name: 'B', attributes: ['Armor'] }];
    const snap = copy(captureController(make(new ControllerGroup(), 0), { ownerActorId: 'b', attributeSets: two })) as GCSnapshot;
    snap.AttributeSets[0]!.Attributes.push(snap.AttributeSets[1]!.Attributes.shift()!);
    expect(code(() => restoreController(make(new ControllerGroup(), 0), snap, { ownerActorId: 'b', attributeSets: two }))).toBe('unknown-reference');
    expect(code(() => advanceSnapshot(make(new ControllerGroup(), 0), snap, 1, { load: { ownerActorId: 'b', attributeSets: two } }))).toBe('unknown-reference');
    // A lone snapshot advanced with no target: the controller holds no set definition, so the
    // listing is kept as saved and checked at the load.
    expect(code(() => advanceSnapshot(make(new ControllerGroup(), 0), snap, 1))).toBe('accepted');
  });

  test('a lone snapshot advanced with game: names the data does not have are refused; no target check', () => {
    const g = game();
    const gc = createWorld(g, 'Arena').controller('goblin-1');
    const lone = () => copy(goblin(base()));
    const wrongSet = lone();
    const vital = wrongSet.AttributeSets.find((set) => set.Name === 'VitalStatsSet')!;
    vital.Attributes.push(wrongSet.AttributeSets.find((set) => set.Name === 'CombatStatsSet')!.Attributes.shift()!);
    const unknownSet = lone();
    unknownSet.AttributeSets.push({ Name: 'NoSuchSet', Attributes: [{ Name: 'Mana', BaseValue: 1 }] });
    const unregistered = lone();
    unregistered.AttributeSets.push({ Name: 'SpellcastingSet', Attributes: [{ Name: 'Mana', BaseValue: 100 }] });
    expect(code(() => advanceSnapshot(gc, wrongSet, 1, { game: g }))).toBe('unknown-reference');
    expect(code(() => advanceSnapshot(gc, unknownSet, 1, { game: g }))).toBe('unknown-reference');
    expect(code(() => advanceSnapshot(gc, unregistered, 1, { game: g }))).toBe('accepted');
    // Without game: accepted, kept as saved.
    for (const x of [wrongSet, unknownSet, unregistered]) {
      expect(code(() => advanceSnapshot(gc, x, 1))).toBe('accepted');
      expect(advanceSnapshot(gc, x, 1).snapshot.AttributeSets).toEqual(x.AttributeSets);
    }
  });

  test('2d: a world save settles its target, so its advance makes the check; a lone snapshot advance does not', () => {
    const a = base();
    goblin(a).AttributeSets.push({ Name: 'SpellcastingSet', Attributes: [{ Name: 'Mana', BaseValue: 100 }] });
    const b = base();
    goblin(b).AttributeSets.find((set) => set.Name === 'VitalStatsSet')!.Attributes.push({ Name: 'Mana', BaseValue: 100 });
    expect(code(() => advanceWorldSave(game(), a, 1))).toBe('unknown-reference');
    expect(code(() => advanceWorldSave(game(), b, 1))).toBe('unknown-reference');
    const gc = make(new ControllerGroup(), 0);
    const snap = copy(captureController(gc, { ownerActorId: 'b', attributeSets: sets })) as GCSnapshot;
    const c = copy(snap);
    c.AttributeSets.push({ Name: 'Other', Attributes: [{ Name: 'Mana', BaseValue: 1 }] });
    const d = copy(snap);
    d.AttributeSets[0]!.Attributes.push({ Name: 'Mana', BaseValue: 1 });
    expect(code(() => advanceSnapshot(gc, c, 1))).toBe('accepted');
    expect(code(() => advanceSnapshot(gc, d, 1))).toBe('accepted');
    // Kept as saved, not dropped.
    expect(advanceSnapshot(gc, d, 1).snapshot.AttributeSets[0]!.Attributes.map((x) => x.Name)).toContain('Mana');
    expect(code(() => advanceSnapshot(gc, d, 1, { load: { ownerActorId: 'b', attributeSets: sets } }))).toBe('unknown-reference');
  });
});

describe('3. a Regions entry', () => {
  const S = 'https://ugas.jbltx.com/v1.0.0-draft.21/schemas';
  const other = { path: 'other_scene.yaml', text: `$schema: ${S}/scene.json\nName: Other\nPlacements:\n  - Controller: Goblin\n    InstanceId: g\n    Position: [100, 0, 0]\nRegions:\n  - Name: Elsewhere\n    Shape: Sphere\n    Origin: [0, 0, 0]\n    Radius: 2\n` };
  const game = () => loadGame([...arenaFiles(), other]).game;
  const withRegion = (name: string) => {
    const s = copy(createWorld(game(), 'Arena').save());
    s.Instances.find((i) => i.InstanceId === 'goblin-1')!.Snapshot.Regions = [{ Region: name, AppliedEffects: [] }];
    return s;
  };

  test('a region of another scene, or one the data does not have, is unknown-reference (one lookup)', () => {
    expect(code(() => createWorld(game(), 'Arena').load(withRegion('Elsewhere')))).toBe('unknown-reference');
    expect(code(() => advanceWorldSave(game(), withRegion('Elsewhere'), 1))).toBe('unknown-reference');
    expect(code(() => createWorld(game(), 'Arena').load(withRegion('Nowhere')))).toBe('unknown-reference');
    expect(code(() => advanceWorldSave(game(), withRegion('Nowhere'), 1))).toBe('unknown-reference');
  });
});
