import { expect, test } from 'vitest';
import { createWorld, loadGame, type Game } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const S = 'https://ugas.jbltx.com/v1.0.0-draft.16/schemas';

function arena(): Game {
  return loadGame(arenaFiles()).game;
}

/** The arena with its scene replaced by `placements` (YAML list body). */
function withScene(placements: string): Game {
  const files = arenaFiles().filter((f) => f.path !== 'arena_scene.yaml');
  files.push({ path: 'scene.yaml', text: `$schema: ${S}/scene.json\nName: Test\nPlacements:\n${placements}` });
  return loadGame(files).game; // issues ignored: tests craft invalid references on purpose
}

test('regions, placements in declaration order, spawn points', () => {
  const s = createWorld(arena()).getSnapshot();
  expect(s.scene).toBe('Arena');
  expect(s.tick).toBe(0);
  expect(s.instances.map((i) => i.id)).toEqual(['player-1', 'goblin-1', 'goblin-2']);
  expect(s.regions.map((r) => r.name)).toEqual(['LavaPit']);
  expect(s.regions[0]).toMatchObject({ shape: 'Sphere', origin: [0, 0, 10], radius: 4, tags: ['Zone.Hazard.Fire'] });
  expect(s.spawnPoints).toEqual([{ name: 'PlayerRespawn', position: [0, 0, -8], rotation: [0, 0, 0, 1], tags: ['Spawn.Player'] }]);
});

test('attributes are current values, base values, sorted explicit tags, effects and regions', () => {
  const [player, goblin1, goblin2] = createWorld(arena()).getSnapshot().instances;
  expect(player).toMatchObject({ controller: 'PlayerCharacter', controlled: true, position: [0, 0, 0] });
  expect(player!.tags).toEqual(['Faction.Player', 'State.Alive']);
  expect(player!.attributes).toEqual({ AttackPower: 15, Armor: 0, MaxHealth: 100, Health: 100 });
  expect(player!.base).toEqual(player!.attributes);
  expect(player!.effects).toEqual(['<OwnedTags>', '<StartupTags>']);
  expect(player!.regions).toEqual([]);
  expect(goblin1!.attributes).toEqual({ AttackPower: 10, Armor: 5, MaxHealth: 100, Health: 60 });
  expect(goblin2!.attributes.Health).toBe(100);
  expect(goblin1!.controlled).toBe(false);
  expect(goblin1!.intent).toBeNull();
});

test('generated ids and Enabled: false skipped', () => {
  const g = withScene(
    '  - Controller: Goblin\n  - Controller: Goblin\n    Enabled: false\n  - Controller: Goblin\n    AttributeOverrides:\n      Armor: 9\n',
  );
  const s = createWorld(g).getSnapshot();
  expect(s.instances.map((i) => i.id)).toEqual(['Goblin#0', 'Goblin#2']);
  expect(s.instances[1]!.attributes.Armor).toBe(9);
  expect(s.instances[0]!.attributes.Armor).toBe(5);
  expect(s.instances.some((i) => i.controlled)).toBe(false);
});

test('duplicate InstanceId throws', () => {
  const g = withScene('  - Controller: Goblin\n    InstanceId: a\n  - Controller: Goblin\n    InstanceId: a\n');
  expect(() => createWorld(g)).toThrow(/duplicate InstanceId "a"/);
});

test('unknown controller throws', () => {
  const g = withScene('  - Controller: Dragon\n');
  expect(() => createWorld(g)).toThrow(/unknown controller "Dragon"/);
});

test('unknown scene throws', () => {
  expect(() => createWorld(arena(), 'Nope')).toThrow(/Unknown scene/);
});

test('snapshot identity is stable between ticks and frozen', () => {
  const w = createWorld(arena());
  const a = w.getSnapshot();
  expect(w.getSnapshot()).toBe(a);
  expect(Object.isFrozen(a.instances[0]!.tags)).toBe(true);
  let calls = 0;
  const off = w.subscribe(() => calls++);
  w.advance(0.5);
  const b = w.getSnapshot();
  expect(b).not.toBe(a);
  expect(b).toMatchObject({ tick: 1, time: 0.5 });
  off();
  w.advance(0.5);
  expect(calls).toBe(1);
});

test('anchor pose is reported in the snapshot', () => {
  const w = createWorld(arena());
  w.setAnchorPose('goblin-1', [1, 2, 3]);
  expect(w.getSnapshot().instances[1]).toMatchObject({ position: [1, 2, 3], rotation: [0, 0, 0, 1] });
  expect(() => w.setAnchorPose('nobody', [0, 0, 0])).toThrow();
});
