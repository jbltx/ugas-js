#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHeadlessHost, createWorld, parseScript, runScript, type Snapshot } from '../index.ts';
import { loadGameDir } from './index.ts';

const USAGE = 'usage: cli.ts validate <gameDir> | play <gameDir> [script.json | -] [--scene <name>]';

function print(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function fail(error: string, extra: Record<string, unknown> = {}): never {
  print({ ok: false, error, ...extra });
  process.exit(1);
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === 'validate') {
    if (!rest[0]) fail(USAGE);
    const { issues } = loadGameDir(resolve(rest[0]));
    print({ ok: issues.length === 0, issues });
    process.exit(issues.length ? 1 : 0);
  }
  if (command !== 'play') fail(USAGE);

  let scene: string | undefined;
  const pos: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--scene') scene = rest[++i] ?? fail('--scene needs a name');
    else pos.push(rest[i]!);
  }
  const [gameDir, scriptArg] = pos;
  if (!gameDir) fail(USAGE);

  const { game, issues } = loadGameDir(resolve(gameDir));
  if (issues.length) fail('game has issues', { issues });

  let script;
  if (scriptArg !== undefined) {
    try {
      const text = readFileSync(scriptArg === '-' ? 0 : resolve(scriptArg), 'utf8');
      script = parseScript(JSON.parse(text));
    } catch (e) {
      fail(`bad script: ${(e as Error).message}`);
    }
  }

  let observations: Record<string, Snapshot>;
  try {
    const host = createHeadlessHost(createWorld(game, scene));
    observations = script ? await runScript(script, host) : { initial: host.snapshot() };
  } catch (e) {
    fail((e as Error).message);
  }
  print({
    host: 'headless',
    physics: false,
    note: 'no gravity or collisions; positions follow the move intent directly',
    observations,
  });
}

await main(process.argv.slice(2));
