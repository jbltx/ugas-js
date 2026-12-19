// Series D (random draws) as the spec maintainers described it: `world.seed` and inline `Roll`
// calculations, driven through the scenario driver and graded by the public `gradeScenario`.
import { describe, expect, test } from 'vitest';
import type { Game } from '../src/game.ts';
import { gradeScenario } from '../src/index.ts';
import { loadCore } from '../conformance/run.ts';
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

describe('the spec scenarios S69 to S76 and D01 to D08', () => {
  test('play and compare with no problems', () => {
    const scenarios = loadCore().filter((x) => /^(S69|S7[0-6]|D0[1-8])-/.test(x.id));
    expect(scenarios).toHaveLength(16);
    for (const s of scenarios) expect([s.id, compareCore(s, play(s).observations)]).toEqual([s.id, []]);
  });

  test('gradeScenario grades each of them: the pinned format knows world.seed, Roll and saved.stream', () => {
    for (const s of loadCore().filter((x) => /^(S69|S7[0-6]|D0[1-8])-/.test(x.id))) {
      const r = gradeScenario({} as Game, s);
      expect([s.id, r.status, r.pass]).toEqual([s.id, 'graded', true]);
    }
  });
});

// Engine part: a seed per controller, per configuration of a scene, and on an activate entry
// (core README, "Random streams of several controllers and of activations").
describe('engine: seeds of several controllers and of activations', () => {
  const health = [{ Name: 'Health', BaseValue: 100 }];
  const hail = { Name: 'Hail', DurationPolicy: 'HasDuration', Duration: 2, Period: { Period: 1 }, Executions: [roll] };
  const after2 = (seed: string) => { const r = new DeterministicRng(seed, 0).derive(); return 100 - r.nextInt(1, 7) - r.nextInt(1, 7); };
  const engine = (x: Record<string, unknown>) => scenario({ series: 'E', duration: 2, ...x });

  test('each world.controllers entry has its own controller stream', () => {
    const s = engine({
      id: 'EX1', world: { effects: [hail], controllers: [{ id: 'a', seed: '7', attributes: health }, { id: 'b', seed: '42', attributes: health }] },
      timeline: [{ at: 0, apply: 'Hail', target: 'a' }, { at: 0, apply: 'Hail', target: 'b' }],
      expect: [{ check: 'state', controller: 'a', at: 2, base: { Health: after2('7') } }, { check: 'state', controller: 'b', at: 2, base: { Health: after2('42') } }],
    });
    expect(after2('7')).not.toBe(after2('42'));
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('every placement of a configuration gets its seed', () => {
    const s = engine({
      id: 'EX2',
      world: {
        effects: [hail],
        configurations: [{ name: 'A', seed: '7', attributes: health }, { name: 'B', seed: '42', attributes: health }],
        scene: { Name: 'M', Placements: [
          { Controller: 'A', InstanceId: 'a1', Position: [0, 0, 0] }, { Controller: 'A', InstanceId: 'a2', Position: [1, 0, 0] },
          { Controller: 'B', InstanceId: 'b', Position: [2, 0, 0] }] },
      },
      timeline: ['a1', 'a2', 'b'].map((t) => ({ at: 0, apply: 'Hail', target: t })),
      expect: [
        { check: 'state', controller: 'a1', at: 2, base: { Health: after2('7') } },
        { check: 'state', controller: 'a2', at: 2, base: { Health: after2('7') } },
        { check: 'state', controller: 'b', at: 2, base: { Health: after2('42') } },
      ],
    });
    expect(compareCore(s, play(s).observations)).toEqual([]);
  });

  test('an activate seed is the activation stream (Seed, 0); without one the attempt derives from its controller', () => {
    const w = { effects: [hail], controllers: [{ id: 'a', seed: '7', attributes: health }],
      abilities: [{ Name: 'Storm', Tasks: [{ Type: 'ApplyEffectToOwner', Params: { EffectClass: 'Hail' } }] }] };
    const kit = { Name: 'Kit', DurationPolicy: 'Infinite', GrantedAbilities: [{ AbilityClass: 'Storm' }] };
    const fromActivation = (act: DeterministicRng) => { const r = act.derive(); return 100 - r.nextInt(1, 7) - r.nextInt(1, 7); };
    const run = (seed?: string) => {
      const s = engine({
        id: 'EX3', world: { ...w, effects: [hail, kit] },
        timeline: [{ at: 0, apply: 'Kit', target: 'a' }, { at: 0, activate: 'Storm', controller: 'a', ...(seed && { seed }) }],
        expect: [{ check: 'state', controller: 'a', at: 2, base: { Health: 0 } }],
      });
      return (play(s).observations[0] as { base: Record<string, number> }).base.Health;
    };
    expect(run('42')).toBe(fromActivation(new DeterministicRng('42', 0)));
    expect(run()).toBe(fromActivation(new DeterministicRng('7', 0).derive()));
  });

  test('scenario-invalid: a missing, misplaced or malformed seed', () => {
    const run = (world: unknown, timeline: unknown[] = []) => () => play(engine({ id: 'EX4', world, timeline, expect: [] }));
    const scene = { Name: 'M', Placements: [{ Controller: 'A', InstanceId: 'a', Position: [0, 0, 0] }] };
    expect(run({ effects: [hail], controllers: [{ id: 'a', attributes: health }] })).toThrow(/controller "a": a seed is required/);
    expect(run({ effects: [hail], configurations: [{ name: 'A', attributes: health }], scene })).toThrow(/configuration "A": a seed is required/);
    expect(run({ effects: [hail], seed: '1', controllers: [{ id: 'a', seed: '1', attributes: health }] })).toThrow(/world\.seed/);
    expect(run({ effects: [], seed: '1', configurations: [{ name: 'A', attributes: health }], scene })).toThrow(/world\.seed/);
    expect(run({ effects: [], controllers: [{ id: 'a', seed: '-1', attributes: health }] })).toThrow(/controller "a": seed must be/);
    expect(run({ effects: [], configurations: [{ name: 'A', seed: '18446744073709551616', attributes: health }], scene })).toThrow(/configuration "A": seed must be/);
    const one = { effects: [], controllers: [{ id: 'a', attributes: health }] };
    expect(run(one, [{ at: 0, apply: 'X', target: 'a', seed: '1' }])).toThrow(/belongs to an activate entry/);
    expect(run(one, [{ at: 0, activate: 'X', controller: 'a', seed: '0x1' }])).toThrow(/seed must be/);
    expect(run({ effects: [], controllers: [{ id: 'a', seed: '7', attributes: health }] })).not.toThrow();    const pack = engine({ id: 'EX5', pack: { name: 'p', controllers: [{ id: 'a', controller: 'C', seed: '1' }] }, timeline: [], expect: [] });
    expect(() => playCoreScenario(pack)).toThrow(/pack controller "a": a pack controller takes no seed/);
  });
});
