import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  ControllerGroup, createHeadlessHost, createWorld, GameplayController, loadGame, normalizeEffect, parseScript, runScript,
  type PlaytestHost, type Snapshot,
} from '../../src/index.ts';
import { arenaFiles } from '../helpers.ts';

const hp = [{ Name: 'Health', BaseValue: 100, Clamping: { Min: 0, Max: 100 } }];
const Hit = { Name: 'Hit', DurationPolicy: 'Instant', GameplayCues: ['GameplayCue.Hit'], Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -10 }] };
const Burn = (name: string, extra: object = {}) => ({ Name: name, DurationPolicy: 'HasDuration', Duration: 3, GameplayCues: ['GameplayCue.Burning'], ...extra });

const setup = (effects: object[]) => {
  const group = new ControllerGroup();
  const a = new GameplayController({ attributes: hp, effects, group });
  const b = new GameplayController({ attributes: hp, effects, group });
  const cues = () => group.drainCues().map(({ controller, cue }) =>
    `${cue.type} ${cue.cue} on ${controller === a ? 'a' : 'b'} by ${cue.source === a ? 'a' : cue.source === b ? 'b' : '-'} (${cue.effect}@${cue.at})`);
  return { group, a, b, cues };
};

describe('Gameplay Cues (§12)', () => {
  test('normalizeEffect keeps GameplayCues, without duplicates, and leaves them out when there are none', () => {
    expect(normalizeEffect({ Name: 'E', DurationPolicy: 'Instant', GameplayCues: ['GameplayCue.A', 'GameplayCue.A'] }).cues).toEqual(['GameplayCue.A']);
    expect('cues' in normalizeEffect({ Name: 'E', DurationPolicy: 'Instant' })).toBe(false);
    expect(() => normalizeEffect({ Name: 'E', DurationPolicy: 'Instant', GameplayCues: 'GameplayCue.A' })).toThrow(/GameplayCues/);
  });

  test('an Instant application fires a burst (Execute) on the target, with its source', () => {
    const { a, b, cues } = setup([Hit]);
    a.applyEffect('Hit', { source: b });
    expect(cues()).toEqual(['Execute GameplayCue.Hit on a by b (Hit@0)']);
  });

  test('a failed application fires no cue (§9.1)', () => {
    const { a, cues } = setup([{ ...Hit, ApplicationRequiredTags: ['State.Never'] }]);
    expect(a.applyEffect('Hit').outcome).toBe('rejected');
    expect(cues()).toEqual([]);
  });

  test('a looping cue is Add on 0 → 1 and Remove on 1 → 0 of the effects carrying it, per controller (§12.4)', () => {
    const { group, a, b, cues } = setup([Burn('Lava'), Burn('Torch', { Duration: 5 })]);
    a.applyEffect('Lava');
    b.applyEffect('Lava');
    group.advance(1);
    a.applyEffect('Torch'); // the same cue tag on a: shares the running instance
    expect(cues()).toEqual(['Add GameplayCue.Burning on a by a (Lava@0)', 'Add GameplayCue.Burning on b by b (Lava@0)']);
    group.advance(2); // Lava expires on both at 3: only b's count reaches 0
    expect(cues()).toEqual(['Remove GameplayCue.Burning on b by - (Lava@3)']);
    group.advance(3);
    expect(cues()).toEqual(['Remove GameplayCue.Burning on a by - (Torch@6)']);
  });

  test('an explicit removal stops the looping cue; removing a queued instance does not', () => {
    const { a, cues } = setup([Burn('Seq', { ExecutionPolicy: 'RunInSequence' })]);
    const first = a.applyEffect('Seq').handle!;
    const queued = a.applyEffect('Seq').handle!;
    a.removeEffect(queued);
    a.removeEffect(first);
    expect(cues()).toEqual(['Add GameplayCue.Burning on a by a (Seq@0)', 'Remove GameplayCue.Burning on a by - (Seq@0)']);
  });

  test('a periodic execution fires a burst each time (§9.1), after the Add', () => {
    const { group, a, cues } = setup([Burn('Dot', { Period: { Period: 1, ExecuteOnApplication: true }, Duration: 2.5,
      Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -1 }] })]);
    a.applyEffect('Dot');
    group.advance(3);
    expect(cues()).toEqual([
      'Add GameplayCue.Burning on a by a (Dot@0)', 'Execute GameplayCue.Burning on a by - (Dot@0)',
      'Execute GameplayCue.Burning on a by - (Dot@1)', 'Execute GameplayCue.Burning on a by - (Dot@2)',
      'Remove GameplayCue.Burning on a by - (Dot@2.5)',
    ]);
  });

  test('a RunInMerge re-application fires no cue (§9.6)', () => {
    const { a, cues } = setup([Burn('M', { ExecutionPolicy: 'RunInMerge' })]);
    a.applyEffect('M');
    expect(a.applyEffect('M').outcome).toBe('merged');
    expect(cues()).toEqual(['Add GameplayCue.Burning on a by a (M@0)']);
  });

  test('draining cues or not never changes gameplay state', () => {
    const run = (drain: boolean) => {
      const { group, a, b, cues } = setup([Hit, Burn('Lava')]);
      for (let i = 0; i < 5; i++) {
        a.applyEffect('Hit', { source: b });
        b.applyEffect('Lava');
        group.advance(1);
        if (drain) cues();
      }
      return JSON.stringify([a.captureState(), b.captureState(), a.events, b.events]);
    };
    expect(run(true)).toBe(run(false));
  });
});

describe('Gameplay Cues in the world and the playtest', () => {
  const scriptPath = fileURLToPath(new URL('../../../../games/arena/playtests/cast-fireball.json', import.meta.url));
  const script = () => parseScript(JSON.parse(readFileSync(scriptPath, 'utf8')));
  const world = () => createWorld(loadGame(arenaFiles()).game);

  test('the fireball hit shows the damage effect cue on the goblin it hits, in that observation only', async () => {
    const out = await runScript(script(), createHeadlessHost(world()));
    expect(Object.fromEntries(Object.entries(out).map(([k, s]) => [k, s.cues]))).toEqual({
      start: [], casting: [], 'during-cooldown': [], 'after-cooldown': [],
      hit: [{ tag: 'GameplayCue.Character.Damage', type: 'Execute', instance: 'goblin-1', source: 'player-1', effect: 'SimpleDamageEffect', at: expect.closeTo(0.5167, 3) }],
    });
  });

  test('the snapshot lists the cues of the last tick only', () => {
    const w = world();
    const h = createHeadlessHost(w);
    h.set('Mouse.LeftButton', 1);
    let seen: Snapshot | undefined;
    for (let i = 0; i < 60 && !seen; i++) {
      w.advance(1 / 60);
      if (w.getSnapshot().cues.length) seen = w.getSnapshot();
    }
    expect(seen!.cues.map((c) => c.tag)).toEqual(['GameplayCue.Character.Damage']);
    w.advance(1 / 60);
    expect(w.getSnapshot().cues).toEqual([]);
    expect(w.drainCues().map((c) => c.instance)).toEqual(['goblin-1']);
    expect(w.drainCues()).toEqual([]);
  });

  test('the same gameplay fields whether or not anybody drains the cues; byte-identical runs', async () => {
    const strip = (o: Record<string, Snapshot>) => JSON.stringify(Object.values(o).map(({ cues: _c, ...s }) => s));
    const drained = await runScript(script(), createHeadlessHost(world()));
    const h = createHeadlessHost(world());
    const silent: PlaytestHost = { set: h.set, advance: h.advance, snapshot: h.snapshot };
    expect(strip(await runScript(script(), silent))).toBe(strip(drained));
    expect(JSON.stringify(await runScript(script(), createHeadlessHost(world())))).toBe(JSON.stringify(drained));
  });
});
