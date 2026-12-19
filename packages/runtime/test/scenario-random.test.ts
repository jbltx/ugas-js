// Series D (random draws) as the spec maintainers described it: `world.seed` and inline `Roll`
// calculations, driven through the scenario driver. The format schema the public `gradeScenario`
// pins does not know them yet.
import { describe, expect, test } from 'vitest';
import { DeterministicRng } from '../src/gc/rng.ts';
import { compareCore } from '../src/scenario/compare.ts';
import { playCoreScenario, type Play } from '../src/scenario/driver.ts';
import { ScenarioError, type CoreScenario } from '../src/scenario/types.ts';

const play = (s: CoreScenario): Play => {
  const p = playCoreScenario(s);
  if (typeof p === 'symbol') throw new Error('unsupported');
  return p;
};
const scenario = (x: Record<string, unknown>) => ({ series: 'D', title: '', spec: ['9.5'], duration: 4, ...x }) as unknown as CoreScenario;
const roll = { Roll: { Attribute: 'Health', Min: 1, Max: 7, Scale: -1 } };
const effects = [
  { Name: 'Hit', DurationPolicy: 'Instant', Executions: [roll] },
  { Name: 'Bleed', DurationPolicy: 'HasDuration', Duration: 2, Period: { Period: 1 }, ExecutionPolicy: 'RunInSequence', Executions: [roll] },
  { Name: 'Guarded', DurationPolicy: 'Instant', ApplicationRequiredTags: ['State.Open'], Executions: [roll] },
];
const world = (seed?: string) => ({ attributes: [{ Name: 'Health', BaseValue: 100 }], effects, ...(seed !== undefined && { seed }) });

describe('series D: world.seed and Roll', () => {
  test('each application draws a seed from the controller stream, before the §9.1 tests and whatever the result', () => {
    const c = new DeterministicRng('42', 0);
    c.deriveSeed(); // Guarded, rejected
    const hit = c.derive();
    const first = c.derive();
    const second = c.derive(); // queued, keeps its seed
    const want = 100 - hit.nextInt(1, 7) - first.nextInt(1, 7) - first.nextInt(1, 7) - second.nextInt(1, 7) - second.nextInt(1, 7);
    const s = scenario({
      id: 'DX1', world: world('42'),
      timeline: [
        { id: 'g', at: 0, apply: 'Guarded' },
        { at: 0, apply: 'Hit' },
        { at: 0, apply: 'Bleed' },
        { id: 'q', at: 0, apply: 'Bleed' },
      ],
      expect: [
        { check: 'application', id: 'g', outcome: 'rejected' },
        { check: 'application', id: 'q', outcome: 'queued' },
        { check: 'state', at: 4, base: { Health: want } },
      ],
    });
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('world.seed is required with Executions, allowed without them, and must be a decimal', () => {
    const run = (w: unknown) => () => play(scenario({ id: 'DX2', world: w, timeline: [], expect: [] }));
    expect(run(world())).toThrow(ScenarioError);
    expect(run(world('x'))).toThrow(/world\.seed/);
    expect(run({ attributes: [{ Name: 'Health', BaseValue: 1 }], effects: [], seed: '7' })).not.toThrow();
  });
});
