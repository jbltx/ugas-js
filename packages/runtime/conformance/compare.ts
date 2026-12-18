// Pure comparers, mirroring scripts/run_core_conformance.py and run_behavior_conformance.py.
import type { BehaviorFixture, BehaviorObservation, CoreExpectation, CoreObservation, CoreScenario } from './adapter.ts';

export const TOL = 1e-9;

const isNum = (v: unknown): v is number => typeof v === 'number';
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Within 1e-9 absolute or 1e-9 relative, whichever is larger. A boolean is never a number. */
export function numbersEqual(actual: unknown, expected: number): boolean {
  if (!isNum(actual) || !Number.isFinite(actual)) return false;
  const bound = Math.max(TOL * Math.max(Math.abs(actual), Math.abs(expected)), TOL);
  return Math.abs(actual - expected) <= bound;
}

const intEqual = (actual: unknown, expected: number) =>
  isNum(actual) && Number.isInteger(actual) && actual === expected;

/** Differences between one core expectation and its observation; empty means pass. */
export function compareCoreExpectation(exp: CoreExpectation, obs: unknown): string[] {
  if (!isObj(obs)) return [`observation must be an object, got ${JSON.stringify(obs)}`];
  const problems: string[] = [];
  const diff = (key: string, want: unknown, got: unknown) =>
    problems.push(`${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  switch (exp.check) {
    case 'state':
      for (const key of ['current', 'base', 'tags', 'all_tags'] as const) {
        const want = exp[key];
        if (!want) continue;
        const got = obs[key];
        if (!isObj(got)) { problems.push(`${key}: missing from the observation`); continue; }
        const exact = key === 'tags' || key === 'all_tags';
        for (const [name, w] of Object.entries(want)) {
          const ok = exact ? intEqual(got[name], w) : numbersEqual(got[name], w);
          if (!ok) diff(`${key}.${name}`, w, got[name]);
        }
      }
      break;
    case 'executions':
      if (!intEqual(obs.count, exp.count)) diff('count', exp.count, obs.count);
      break;
    case 'application':
      if (obs.outcome !== exp.outcome) diff('outcome', exp.outcome, obs.outcome);
      break;
    case 'events': {
      const got = obs.sequence;
      const ok = Array.isArray(got) && got.length === exp.sequence.length &&
        exp.sequence.every((w, i) => isObj(got[i]) && got[i].event === w.event && numbersEqual(got[i].at, w.at));
      if (!ok) diff('sequence', exp.sequence, got);
      break;
    }
    case 'affordable':
      if (obs.affordable !== exp.affordable) diff('affordable', exp.affordable, obs.affordable);
      break;
    case 'activation':
      if (obs.outcome !== exp.outcome) diff('outcome', exp.outcome, obs.outcome);
      break;
    case 'active':
      if (obs.active !== exp.active) diff('active', exp.active, obs.active);
      break;
  }
  return problems;
}

/** All differences for one core scenario; empty means pass. */
export function compareCore(scenario: CoreScenario, observations: readonly CoreObservation[]): string[] {
  if (!Array.isArray(observations) || observations.length !== scenario.expect.length)
    return [`expected ${scenario.expect.length} observations, got ${Array.isArray(observations) ? observations.length : 'none'}`];
  return scenario.expect.flatMap((e, i) =>
    compareCoreExpectation(e, observations[i]).map((p) => `expect[${i}] ${e.check}: ${p}`));
}

/** JSON equality: numbers by value, booleans never numbers, objects by key set, arrays in order. */
export function jsonEqual(actual: unknown, expected: unknown): boolean {
  if (isNum(expected)) return isNum(actual) && actual === expected;
  if (Array.isArray(expected))
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => jsonEqual(actual[i], e));
  if (isObj(expected)) {
    if (!isObj(actual)) return false;
    const a = Object.keys(actual), e = Object.keys(expected);
    return a.length === e.length && e.every((k) => Object.hasOwn(actual, k) && jsonEqual(actual[k], expected[k]));
  }
  return actual === expected; // string, boolean, null
}

/** All differences for one behaviour fixture; empty means pass. */
export function compareBehavior(fixture: BehaviorFixture, observations: readonly BehaviorObservation[]): string[] {
  if (!Array.isArray(observations) || observations.length !== fixture.steps.length)
    return [`expected ${fixture.steps.length} observations, got ${Array.isArray(observations) ? observations.length : 'none'}`];
  const problems: string[] = [];
  fixture.steps.forEach((step, i) => {
    const obs = observations[i];
    if (!isObj(obs)) { problems.push(`step ${i + 1}: expected an observation object`); return; }
    const expected: Record<string, unknown> = { error: step.error ?? null, ...step.expect };
    for (const [key, want] of Object.entries(expected)) {
      if (!Object.hasOwn(obs, key) || !jsonEqual(obs[key], want))
        problems.push(`step ${i + 1} (${step.op}), ${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(obs[key])}`);
    }
  });
  return problems;
}
