import { expect, test } from 'vitest';
import { loadGame } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

test('games/arena loads with zero issues', () => {
  const { game, issues } = loadGame(arenaFiles());
  expect(issues).toEqual([]);
  expect(Object.keys(game.byType.scene ?? {})).toEqual(['Arena']);
  expect(Object.keys(game.byType.gameplay_controller ?? {}).sort()).toEqual(['Goblin', 'PlayerCharacter']);
});

test('a broken reference yields an issue with its path', () => {
  const files = arenaFiles().map((f) =>
    f.path === 'arena_scene.yaml' ? { ...f, text: f.text.replace('- LavaBurnEffect', '- NoSuchEffect') } : f,
  );
  const { issues } = loadGame(files);
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.some((i) => i.path === 'arena_scene.yaml' && i.message.includes('NoSuchEffect'))).toBe(true);
});

test('a schema error yields an issue with its path', () => {
  const { issues } = loadGame([{ path: 'bad.yaml', text: '$schema: https://ugas.jbltx.com/v1.0.0-draft.31/schemas/scene.json\nName: 3\n' }]);
  expect(issues.some((i) => i.path === 'bad.yaml')).toBe(true);
});
