// Series D (random draws) as the spec maintainers described it: `world.seed` and inline `Roll`
// calculations, driven through the scenario driver. The format schema the public `gradeScenario`
// pins does not know them yet.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

describe('series D: scenario-invalid', () => {
  const run = (w: unknown) => () => play(scenario({ id: 'DX3', world: w, timeline: [], expect: [] }));
  const one = (e: Record<string, unknown>) => ({ attributes: [{ Name: 'Health', BaseValue: 1 }], effects: [e], seed: '1' });
  test('a seed outside the unsigned 64-bit pattern or limit', () => {
    for (const seed of ['01', '-1', '18446744073709551616', '123456789012345678901', ''])
      expect(run({ attributes: [], effects: [], seed })).toThrow(/scenario-invalid|world\.seed/);
    expect(run({ attributes: [], effects: [], seed: '18446744073709551615' })).not.toThrow();
  });
  test('a Roll whose Min is not below Max', () => {
    for (const [Min, Max] of [[3, 3], [4, 3], [1.5, 3]])
      expect(run(one({ Name: 'Hit', DurationPolicy: 'Instant', Executions: [{ Roll: { Attribute: 'Health', Min, Max, Scale: 1 } }] })))
        .toThrow(/Min below Max/);
  });
  test('Executions on a durational effect with no Period', () => {
    expect(run(one({ Name: 'Long', DurationPolicy: 'HasDuration', Duration: 2, Executions: [roll] }))).toThrow(/neither Instant nor periodic/);
    expect(run(one({ Name: 'Ever', DurationPolicy: 'Infinite', Executions: [roll] }))).toThrow(/neither Instant nor periodic/);
  });
  test('a seed in a world with controllers or a scene', () => {
    const e = (w: unknown) => { try { run(w)(); } catch (x) { return x; } return undefined; };
    for (const w of [{ effects: [], seed: '1', controllers: [{ id: 'a', attributes: [] }] }, { effects: [], seed: '1', scene: {}, configurations: [] }]) {
      const x = e(w);
      expect(x).toBeInstanceOf(ScenarioError);
      expect((x as ScenarioError).message).toMatch(/world\.seed needs one controller/);
    }
  });
});

describe('saved: stream and Stream', () => {
  const streams = (expect: unknown[]) => scenario({
    id: 'DS1', series: 'S', duration: 3,
    world: { seed: '42', attributes: [{ Name: 'Health', BaseValue: 100 }], effects: [
      { Name: 'Hail', DurationPolicy: 'HasDuration', Duration: 4, Period: { Period: 1 }, Executions: [{ Roll: { Attribute: 'Health', Min: 1, Max: 7, Scale: -1 } }] },
      { Name: 'Calm', DurationPolicy: 'Infinite' },
    ] },
    timeline: [{ at: 0, apply: 'Hail' }, { at: 0, apply: 'Calm' }, { at: 2.5, save: 'mid' }],
    expect,
  });
  const check = (over: { stream?: unknown; hail?: unknown; calm?: unknown }) => ({
    check: 'saved', save: 'mid',
    stream: 'stream' in over ? over.stream : { State: '11128187739024068158', Draws: 2 },
    effects: [
      { EffectClass: 'Hail', DurationPolicy: 'HasDuration', Level: 1, InstigatorGC: 'controller', RemainingDuration: 1.5,
        PeriodicState: { PeriodElapsed: 0.5, ExecutionCount: 2 }, Stream: 'hail' in over ? over.hail : { State: '6594675440590357916', Draws: 2 } },
      { EffectClass: 'Calm', DurationPolicy: 'Infinite', Level: 1, InstigatorGC: 'controller', ...('calm' in over && { Stream: over.calm }) },
    ],
  });
  const problems = (over: Parameters<typeof check>[0]) => { const s = streams([check(over)]); return compareCore(s, play(s).observations); };

  test('right streams pass; a left-out Stream asserts nothing, null asserts none', () => {
    expect(problems({})).toEqual([]);
    expect(problems({ calm: null })).toEqual([]);
    expect(problems({ hail: undefined, stream: undefined })).toEqual([]);
  });
  test('each wrong stream is a problem', () => {
    expect(problems({ stream: { State: '11128187739024068159', Draws: 2 } }))
      .toEqual(['expect[0] saved: stream.State: expected "11128187739024068159", got "11128187739024068158"']);
    expect(problems({ stream: { State: '11128187739024068158', Draws: 3 } }))
      .toEqual(['expect[0] saved: stream.Draws: expected 3, got 2']);
    expect(problems({ hail: { State: '1', Draws: 2 } }))
      .toEqual(['expect[0] saved: effects[0].Stream.State: expected "1", got "6594675440590357916"']);
    expect(problems({ hail: { State: '6594675440590357916', Draws: 1 } }))
      .toEqual(['expect[0] saved: effects[0].Stream.Draws: expected 1, got 2']);
    expect(problems({ hail: null })).toEqual([
      'expect[0] saved: effects[0].Stream: expected null, got {"Profile":"ugas-pcg32-v1","State":"6594675440590357916","Increment":"1","Draws":2}']);
    expect(problems({ calm: { State: '1', Draws: 0 } }))
      .toEqual(['expect[0] saved: effects[1].Stream: expected {"State":"1","Draws":0}, got null']);
  });
});

// The pinned package does not ship these yet: set UGAS_SPEC_CORE to the `conformance/core` folder of a
// spec checkout that has them to run this; without it the block is skipped.
const SPEC_CORE = process.env.UGAS_SPEC_CORE ?? '';
describe.skipIf(!SPEC_CORE || !existsSync(SPEC_CORE))('the spec scenarios S69 to S76 and D01 to D08', () => {
  test('play and compare with no problems', () => {
    const files = readdirSync(SPEC_CORE).filter((f) => /^(S69|S7[0-6]|D0[1-8])-.*\.json$/.test(f));
    expect(files).toHaveLength(16);
    for (const f of files) {
      const s = JSON.parse(readFileSync(`${SPEC_CORE}/${f}`, 'utf8')) as CoreScenario;
      expect([f, compareCore(s, play(s).observations)]).toEqual([f, []]);
    }
  });
});
