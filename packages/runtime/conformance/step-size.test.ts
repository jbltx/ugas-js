// §9.3: the result must not depend on the host's update step. Every supported core scenario
// is run at several steps and must give the same pass result as one jump per instant.
import { describe, expect, test } from 'vitest';
import { runCoreScenario } from './adapter.ts';
import { compareCore } from './compare.ts';
import { loadBaseline, loadCore } from './run.ts';

const passing = new Set(loadBaseline().core);
const scenarios = loadCore();

describe.each([['whole', Infinity], ['0.1', 0.1], ['1/60', 1 / 60], ['0.037', 0.037]])('step %s', (_label, step) => {
  test.each(scenarios.map((s) => [s.id, s] as const))('%s', (_id, s) => {
    const problems = compareCore(s, runCoreScenario(s, step));
    expect(problems.length === 0).toBe(passing.has(s.id));
  });
});
