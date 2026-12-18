// The run trace of the grading API (the spec's conformance/core, "Run traces").
import { Ajv } from 'ajv';
import { describe, expect, test } from 'vitest';
import { loadPack } from '../conformance/pack.ts';
import { loadCore, loadEngine } from '../conformance/run.ts';
import { gradeScenario } from '../src/index.ts';
import type { Game } from '../src/game.ts';
import type { CoreScenario } from '../src/scenario/types.ts';
// A copy from spec main until the next @ugas/spec release ships it (see fixtures/README.md).
import schema from './fixtures/trace.schema.json' with { type: 'json' };

const validate = new Ajv({ strict: false, allErrors: true }).compile(schema);
const all = [...loadCore(), ...loadEngine()];
const byId = (id: string): CoreScenario => {
  const s = all.find((x) => x.id.startsWith(id));
  if (!s) throw new Error(`no scenario ${id}`);
  return structuredClone(s);
};
const gameOf = (s: CoreScenario): Game => (s.pack ? loadPack(s.pack.name) : ({ byType: {} } as unknown as Game));
const grade = (s: CoreScenario, options: { step?: number; trace?: boolean } = {}) => gradeScenario(gameOf(s), s, options);

describe('run trace', () => {
  test.each(['P01', 'X01', 'G01', 'E03', 'E04', 'E05'])('%s: the trace validates against trace.schema.json', (id) => {
    const r = grade(byId(id), { trace: true });
    expect(r.status).toBe('graded');
    expect(r.trace).toBeDefined();
    expect(validate(r.trace), JSON.stringify(validate.errors)).toBe(true);
    expect(r.trace!.scenario).toBe(r.scenario);
    expect(r.trace!.events.length).toBeGreaterThan(0);
  });

  test('every scenario that runs gives a valid trace', () => {
    for (const s of all) {
      const r = grade(structuredClone(s), { trace: true });
      if (r.status !== 'graded') continue;
      expect(validate(r.trace), `${s.id}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
  });

  test('absent without the option', () => {
    expect(grade(byId('P01'))).not.toHaveProperty('trace');
    expect(grade(byId('P01'), { trace: false })).not.toHaveProperty('trace');
  });

  test.each(['P01', 'G01', 'E05', 'E07'])('%s: two runs give byte-identical traces, whatever the step', (id) => {
    const s = byId(id);
    const first = JSON.stringify(grade(s, { trace: true }).trace);
    expect(JSON.stringify(grade(s, { trace: true }).trace)).toBe(first);
    for (const step of [0.1, 1 / 60, 0.37, 1]) expect(JSON.stringify(grade(s, { step, trace: true }).trace)).toBe(first);
  });

  test('one controller: initial and state, no controller named', () => {
    const t = grade(byId('P01'), { trace: true }).trace!;
    expect(t.initial).toBeDefined();
    expect(t).not.toHaveProperty('initial_states');
    for (const e of t.events) {
      expect(e.state).toBeDefined();
      expect(e).not.toHaveProperty('controller');
      expect(e).not.toHaveProperty('states');
    }
  });

  test('several controllers: initial_states, and controller and states on every event', () => {
    const s = byId('E07');
    const ids = (s.world?.controllers ?? s.pack!.controllers! as unknown as { id: string }[]).map((c) => c.id);
    const t = grade(s, { trace: true }).trace!;
    expect(t).not.toHaveProperty('initial');
    expect(Object.keys(t.initial_states!)).toEqual(ids);
    for (const e of t.events) {
      expect(ids).toContain(e.controller);
      expect(Object.keys(e.states!)).toEqual(ids);
      expect(e).not.toHaveProperty('state');
    }
  });

  test('an activation: cost and cooldown applied, then activated, with its timeline entry; its tasks follow without one', () => {
    const t = grade(byId('E03'), { trace: true }).trace!;
    const at2 = t.events.filter((e) => e.at === 2).map((e) => [e.event, e.effect ?? e.ability, e.timeline]);
    expect(at2).toEqual([
      ['applied', 'GE_NitroCost', 2], ['applied', 'GE_NitroCooldown', 2], ['activated', 'GA_NitroBoost', 2],
      ['applied', 'GE_NitroBoost', undefined], ['ended', 'GA_NitroBoost', undefined],
    ]);
    expect(t.events.find((e) => e.at === 0.5)).toMatchObject({ event: 'rejected', ability: 'GA_NitroBoost', timeline: 0 });
    // Generated owned-tags effects have no event.
    expect(t.events.some((e) => e.effect?.startsWith('<'))).toBe(false);
  });
});
