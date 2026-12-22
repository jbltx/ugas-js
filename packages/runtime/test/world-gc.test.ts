import { expect, test } from 'vitest';
import { createWorld, loadGame, type Game, type World } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const S = 'https://ugas.jbltx.com/v1.0.0-draft.30/schemas';
const effect = (body: string) => `---\n$schema: ${S}/gameplay_effect.json\n${body}`;
const EFFECTS = [
  effect('Name: BuffA\nDurationPolicy: Infinite\nModifiers:\n  - Attribute: AttackPower\n    Operation: Add\n    Magnitude: { Type: ScalableFloat, Value: 1 }\n'),
  effect('Name: BuffB\nDurationPolicy: Infinite\nGrantedTags: [State.Combat]\n'),
  effect('Name: Timed\nDurationPolicy: HasDuration\nDuration: { Type: ScalableFloat, Value: 1 }\nGrantedTags: [State.Busy]\n'),
  effect('Name: Sting\nDurationPolicy: Instant\nModifiers:\n  - Attribute: Health\n    Operation: Add\n    Magnitude: { Type: ScalableFloat, Value: -1 }\n'),
  effect('Name: NeedsCast\nDurationPolicy: Infinite\nApplicationRequiredTags: [State.CanCast]\nGrantedTags: [State.Casting]\n'),
  effect('Name: EnemyOnly\nDurationPolicy: Infinite\nApplicationRequiredTags: [Faction.Enemy]\n'),
  effect('Name: GrantCast\nDurationPolicy: Infinite\nGrantedTags: [State.CanCast]\n'),
  effect('Name: Mark\nDurationPolicy: Infinite\nGrantedTags: [State.Combat]\n'),
  // The arena's DamageByLevel curve: 25 at level 1, 60 at level 5.
  effect('Name: Scaled\nDurationPolicy: Instant\nModifiers:\n  - Attribute: Health\n    Operation: Add\n    Magnitude: { Type: ScalableFloat, Value: -1, Curve: DamageByLevel }\n'),
].join('\n');

/** The arena with its scene replaced (YAML body after `Name: Test`) and the test effects. */
function game(scene: string): Game {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nName: Test\n${scene}` });
  files.push({ path: 'effects.yaml', text: EFFECTS });
  return loadGame(files).game;
}
const inst = (w: World, id: string) => w.getSnapshot().instances.find((i) => i.id === id)!;
const move = (w: World, id: string, p: [number, number, number]) => {
  w.setAnchorPose(id, p);
  w.advance(0.1);
};

test('startup order: AttributeOverrides, then StartupTags, then StartupEffects', () => {
  const w = createWorld(game(`Placements:
  - Controller: Goblin
    InstanceId: g
    StartupTags: [Faction.Enemy]
    StartupEffects: [{ EffectClass: EnemyOnly }, { EffectClass: Sting }]
    AttributeOverrides: { Health: 60 }
`));
  const g = inst(w, 'g');
  // Sting ran on the overridden base; EnemyOnly saw the startup tag.
  expect(g.base.Health).toBe(59);
  expect(g.effects).toEqual(['<OwnedTags>', '<StartupTags>', 'EnemyOnly']);
});

test("a placement's StartupEffects entry is applied at its Level, 1 when absent, reading the game's curves (§18.2, §9.9)", () => {
  const at = (entry: string) => createWorld(game(`Placements:
  - Controller: Goblin
    InstanceId: g
    AttributeOverrides: { Health: 100 }
    StartupEffects: [${entry}]
`)).controller('g').baseValue('Health');
  expect(at('{ EffectClass: Scaled }')).toBe(75);
  expect(at('{ EffectClass: Scaled, Level: 5 }')).toBe(40);
  expect(at('{ EffectClass: Scaled, Level: 3 }')).toBe(57.5);
});

test('a StartupEffects entry that is not an {EffectClass, Level} object refuses the scene (§18.2)', () => {
  // The schema refuses both; a scene given past it is refused as a whole at load (rule 11).
  // A string is the short form of an entry (§4.6) and is tested in short-forms.test.ts.
  const load = (entry: unknown) => () => createWorld(game('Placements: []\n'), undefined,
    { scene: { Name: 'Bad', Placements: [{ Controller: 'Goblin', InstanceId: 'g', StartupEffects: [entry] }] } });
  expect(load(7)).toThrow(/StartupEffects\[0\] is not an \{EffectClass, Level\} entry/);
  expect(load({ EffectClass: 'Sting', Level: 0 })).toThrow(/StartupEffects\[0\]\.Level must be an integer >= 1/);
});

test('an AttributeOverrides key the controller does not register is an authoring error', () => {
  const g = game('Placements:\n  - Controller: Goblin\n    InstanceId: g\n    AttributeOverrides: { Mana: 5 }\n');
  expect(() => createWorld(g)).toThrow(/Scene "Test" placement 0 \("g"\): AttributeOverrides names attribute "Mana", which controller "Goblin" does not register/);
});

test('OwnedTags and StartupTags are separate grants', () => {
  const w = createWorld(game('Placements:\n  - Controller: Goblin\n    InstanceId: g\n    StartupTags: [State.Alive]\n'));
  expect(w.controller('g').tagCount('State.Alive')).toBe(2);
  expect(inst(w, 'g').tags).toEqual(['State.Alive']);
  expect(() => w.controller('nobody')).toThrow(/unknown instance/);
});

const REGIONS = `Placements:
  - Controller: Goblin
    InstanceId: g
    Position: [100, 0, 0]
    StartupTags: [Faction.Enemy]
Regions:
  - Name: R1
    Shape: Sphere
    Origin: [0, 0, 0]
    Radius: 2
    AppliedEffects: [BuffA, BuffB]
    GrantedTags: [Zone.Hazard.Fire]
  - Name: R2
    Shape: Box
    Origin: [1, 0, 0]
    HalfExtents: [1, 1, 1]
    GrantedTags: [Zone.Hazard.Fire]
  - Name: Gate
    Shape: Sphere
    Origin: [50, 0, 0]
    Radius: 2
    AppliedEffects: [NeedsCast]
  - Name: Once
    Shape: Sphere
    Origin: [-50, 0, 0]
    Radius: 2
    AppliedEffects: [Sting, Timed]
  - Name: Marked
    Shape: Sphere
    Origin: [0, 0, 50]
    Radius: 2
    Filter: { RequireTags: [State], ExcludeTags: [State.Combat] }
    GrantedTags: [Zone.Hazard]
`;

test('entry applies in listed order then the tag effect; exit removes exactly its own instances', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  gc.applyEffect('BuffA'); // applied directly, not by the region
  move(w, 'g', [-1.5, 0, 0]); // inside R1 only
  expect(inst(w, 'g').regions).toEqual(['R1']);
  expect(inst(w, 'g').effects).toEqual(['<OwnedTags>', '<StartupTags>', 'BuffA', 'BuffA', 'BuffB', '<Region R1 GrantedTags>']);
  expect(inst(w, 'g').attributes.AttackPower).toBe(12);
  move(w, 'g', [100, 0, 0]);
  expect(inst(w, 'g').effects).toEqual(['<OwnedTags>', '<StartupTags>', 'BuffA']);
  expect(inst(w, 'g').attributes.AttackPower).toBe(11);
  expect(inst(w, 'g').tags).toEqual(['Faction.Enemy', 'State.Alive']);
});

test('overlapping regions granting the same tag hold it once each', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [1, 0, 0]);
  expect(inst(w, 'g').regions).toEqual(['R1', 'R2']);
  expect(gc.tagCount('Zone.Hazard.Fire')).toBe(2);
  move(w, 'g', [1.9, 0.9, 0.9]); // R2 only
  expect(inst(w, 'g').regions).toEqual(['R2']);
  expect(gc.tagCount('Zone.Hazard.Fire')).toBe(1);
  move(w, 'g', [100, 0, 0]);
  expect(gc.tagCount('Zone.Hazard.Fire')).toBe(0);
});

test('a failed application is not retried until re-entry', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [50, 0, 0]);
  expect(gc.tagCount('State.Casting')).toBe(0);
  gc.applyEffect('GrantCast');
  move(w, 'g', [50.5, 0, 0]);
  expect(gc.tagCount('State.Casting')).toBe(0);
  move(w, 'g', [100, 0, 0]);
  move(w, 'g', [50, 0, 0]);
  expect(gc.tagCount('State.Casting')).toBe(1);
});

test('Instant once per entry; an expired HasDuration effect is not re-applied while inside', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [-50, 0, 0]);
  expect(gc.baseValue('Health')).toBe(99);
  expect(gc.tagCount('State.Busy')).toBe(1);
  for (let i = 0; i < 15; i++) w.advance(0.1);
  expect(gc.tagCount('State.Busy')).toBe(0);
  expect(gc.baseValue('Health')).toBe(99);
  move(w, 'g', [100, 0, 0]); // exit: the expired instance is simply gone
  move(w, 'g', [-50, 0, 0]);
  expect(gc.baseValue('Health')).toBe(98);
  expect(gc.tagCount('State.Busy')).toBe(1);
});

test('filter by tags; stopping to match while inside is leaving', () => {
  const w = createWorld(game(REGIONS));
  const gc = w.controller('g');
  move(w, 'g', [0, 0, 50]); // holds State.Alive (child of State), not State.Combat
  expect(inst(w, 'g').regions).toEqual(['Marked']);
  const h = gc.applyEffect('Mark').handle!;
  w.advance(0.1);
  expect(inst(w, 'g').regions).toEqual([]);
  expect(gc.tagCount('Zone.Hazard')).toBe(0);
  gc.removeEffect(h);
  w.advance(0.1);
  expect(inst(w, 'g').regions).toEqual(['Marked']);
});

test('an instance placed inside a region has its effects in the first snapshot; no position, never a member', () => {
  const w = createWorld(game(`Placements:
  - Controller: Goblin
    InstanceId: in
    Position: [0, 0, 0]
  - Controller: Goblin
    InstanceId: nowhere
Regions:
  - Name: R
    Shape: Sphere
    Origin: [0, 0, 0]
    Radius: 100
    AppliedEffects: [BuffA]
`));
  expect(inst(w, 'in')).toMatchObject({ regions: ['R'], effects: ['<OwnedTags>', 'BuffA'] });
  expect(inst(w, 'in').attributes.AttackPower).toBe(11);
  expect(inst(w, 'nowhere').regions).toEqual([]);
});

test('a region effect on an attribute the instance lacks is skipped; the advance completes and the tags are granted', () => {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nName: Test\nPlacements:\n  - Controller: Goblin\n    InstanceId: g\n    Position: [100, 0, 0]\nRegions:\n  - Name: Drain\n    Shape: Sphere\n    Origin: [0, 0, 0]\n    Radius: 2\n    AppliedEffects: [ManaBurn]\n    GrantedTags: [Zone.Hazard.Fire]\n` });
  files.push({ path: 'effects.yaml', text: effect('Name: ManaBurn\nDurationPolicy: Infinite\nGrantedTags: [State.Debuff.Burning]\nModifiers:\n  - Attribute: Mana\n    Operation: Add\n    Magnitude: { Type: ScalableFloat, Value: -5 }\n  - Attribute: AttackPower\n    Operation: Add\n    Magnitude: { Type: ScalableFloat, Value: 1 }\n') });
  const w = createWorld(loadGame(files).game);
  const gc = w.controller('g');
  const attack = gc.currentValue('AttackPower');
  move(w, 'g', [0, 0, 0]);
  expect(inst(w, 'g').regions).toEqual(['Drain']);
  expect([gc.tagCount('Zone.Hazard.Fire'), gc.tagCount('State.Debuff.Burning')]).toEqual([1, 1]);
  expect(gc.currentValue('AttackPower')).toBe(attack + 1);
  move(w, 'g', [100, 0, 0]);
  expect([gc.tagCount('Zone.Hazard.Fire'), gc.tagCount('State.Debuff.Burning'), gc.currentValue('AttackPower')]).toEqual([0, 0, attack]);
});

test('a region\'s application has no instigator: its cues carry source null (§12.4, §17.4)', () => {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nName: Test\nPlacements:\n  - Controller: Goblin\n    InstanceId: g\n    Position: [100, 0, 0]\nRegions:\n  - Name: Fire\n    Shape: Sphere\n    Origin: [0, 0, 0]\n    Radius: 2\n    AppliedEffects: [Burning]\n` });
  files.push({ path: 'effects.yaml', text: effect('Name: Burning\nDurationPolicy: Infinite\nGameplayCues: [GameplayCue.Burning]\n') });
  const w = createWorld(loadGame(files).game);
  w.drainCues();
  move(w, 'g', [0, 0, 0]);
  move(w, 'g', [100, 0, 0]);
  expect(w.drainCues().map((c) => [c.type, c.instance, c.source, c.level])).toEqual([['Add', 'g', null, 1], ['Remove', 'g', null, 1]]);
});

test('world.activeCues lists the looping cues that are on, by instance id (§12.4 GetActiveCues)', () => {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nName: Test\nPlacements:\n  - Controller: Goblin\n    InstanceId: g\n    Position: [100, 0, 0]\nRegions:\n  - Name: Fire\n    Shape: Sphere\n    Origin: [0, 0, 0]\n    Radius: 2\n    AppliedEffects: [Burning]\n` });
  files.push({ path: 'effects.yaml', text: effect('Name: Burning\nDurationPolicy: Infinite\nGameplayCues: [GameplayCue.Burning]\n') });
  const w = createWorld(loadGame(files).game);
  expect(w.activeCues()).toEqual([]);
  move(w, 'g', [0, 0, 0]);
  expect(w.activeCues()).toEqual([{ tag: 'GameplayCue.Burning', type: 'Add', instance: 'g', source: null, effect: 'Burning', level: 1, at: w.getSnapshot().time, count: 1 }]);
  move(w, 'g', [100, 0, 0]);
  expect(w.activeCues()).toEqual([]);
});
