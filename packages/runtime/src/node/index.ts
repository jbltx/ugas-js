import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { loadGame, type SourceFile } from '../index.ts';

/** Every .yaml / .yml / .json under <dir>/entities, recursively, sorted by path. Paths are relative to dir. */
export function readGameDir(dir: string): SourceFile[] {
  const root = join(dir, 'entities');
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ya?ml|json)$/.test(f))
    .map((f) => join(root, f))
    .map((p) => relative(dir, p).split(sep).join('/'))
    .sort()
    .map((path) => ({ path, text: readFileSync(join(dir, path), 'utf8') }));
}

export function loadGameDir(dir: string): ReturnType<typeof loadGame> {
  return loadGame(readGameDir(dir));
}
