// Comparing observations with core expectations, after the run (conformance/core/README.md,
// "Tolerance"). Mirrors the spec's scripts/run_core_conformance.py.
import type { CoreExpectation, CoreObservation, CoreScenario } from './types.ts';

/** The corpus's own tolerance, and the floor of any other. */
export const TOL = 1e-9;

export interface Tolerance { relTol: number; absTol: number }

const DEFAULT: Tolerance = { relTol: TOL, absTol: TOL };

/** One differing field: `path` such as `current.Health`, `tags.State.Burning`, `count`, `sequence[2].at`. */
export interface Diff { path: string; expected: unknown; observed: unknown }

const isNum = (v: unknown): v is number => typeof v === 'number';
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/** A missing observed value is `null`, so it survives JSON. */
const seen = (v: unknown): unknown => (v === undefined ? null : v);

/** Within `absTol` absolute or `relTol` relative, whichever is larger. A boolean is never a number. */
export function numbersEqual(actual: unknown, expected: number, tol: Tolerance = DEFAULT): boolean {
  if (!isNum(actual) || !Number.isFinite(actual)) return false;
  const bound = Math.max(tol.relTol * Math.max(Math.abs(actual), Math.abs(expected)), tol.absTol);
  return Math.abs(actual - expected) <= bound;
}

const intEqual = (actual: unknown, expected: number) =>
  isNum(actual) && Number.isInteger(actual) && actual === expected;

/** The value part of an expectation: what it asserts, without what locates it. */
export function expectedValue(exp: CoreExpectation): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const e = exp as unknown as Record<string, unknown>;
  for (const k of ['current', 'base', 'tags', 'all_tags', 'count', 'outcome', 'sequence', 'affordable', 'active'])
    if (e[k] !== undefined) out[k] = e[k];
  return out;
}

/**
 * The comparison of one expectation with its observation: structured `diffs`, one per differing
 * field, and the `problems` the conformance scoreboard prints. Both are empty on a pass.
 */
export function judgeCoreExpectation(exp: CoreExpectation, obs: unknown, tol: Tolerance = DEFAULT): { diffs: Diff[]; problems: string[] } {
  if (!isObj(obs))
    return { diffs: [{ path: '', expected: expectedValue(exp), observed: seen(obs) }],
      problems: [`observation must be an object, got ${JSON.stringify(obs)}`] };
  const diffs: Diff[] = [];
  const problems: string[] = [];
  const diff = (path: string, want: unknown, got: unknown) => {
    diffs.push({ path, expected: want, observed: seen(got) });
    problems.push(`${path}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  };
  const exact = (path: string, want: unknown, got: unknown) => { if (got !== want) diff(path, want, got); };
  switch (exp.check) {
    case 'state':
      for (const key of ['current', 'base', 'tags', 'all_tags'] as const) {
        const want = exp[key];
        if (!want) continue;
        const got = obs[key];
        if (!isObj(got)) {
          diffs.push({ path: key, expected: want, observed: seen(got) });
          problems.push(`${key}: missing from the observation`);
          continue;
        }
        const isExact = key === 'tags' || key === 'all_tags';
        for (const [name, w] of Object.entries(want)) {
          const g = Object.hasOwn(got, name) ? got[name] : undefined;
          const ok = isExact ? intEqual(g, w) : numbersEqual(g, w, tol);
          if (!ok) diff(`${key}.${name}`, w, g);
        }
      }
      break;
    case 'executions':
      if (!intEqual(obs.count, exp.count)) diff('count', exp.count, obs.count);
      break;
    case 'application':
    case 'activation':
      exact('outcome', exp.outcome, obs.outcome);
      break;
    case 'events': {
      const got = obs.sequence;
      const want = exp.sequence;
      const ok = Array.isArray(got) && got.length === want.length &&
        want.every((w, i) => isObj(got[i]) && got[i].event === w.event && numbersEqual(got[i].at, w.at, tol));
      if (ok) break;
      // One problem for the whole sequence (the scoreboard's form); a diff per differing element.
      problems.push(`sequence: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
      if (!Array.isArray(got)) { diffs.push({ path: 'sequence', expected: want, observed: seen(got) }); break; }
      for (let i = 0; i < Math.max(want.length, got.length); i++) {
        const w = want[i];
        const g: unknown = got[i];
        if (w === undefined || !isObj(g)) { diffs.push({ path: `sequence[${i}]`, expected: seen(w), observed: seen(g) }); continue; }
        if (g.event !== w.event) diffs.push({ path: `sequence[${i}].event`, expected: w.event, observed: seen(g.event) });
        if (!numbersEqual(g.at, w.at, tol)) diffs.push({ path: `sequence[${i}].at`, expected: w.at, observed: seen(g.at) });
      }
      break;
    }
    case 'affordable':
      exact('affordable', exp.affordable, obs.affordable);
      break;
    case 'active':
      exact('active', exp.active, obs.active);
      break;
    case 'scene':
      exact('loaded', exp.loaded, obs.loaded);
      break;
  }
  return { diffs, problems };
}

/** Differences between one core expectation and its observation; empty means pass. */
export function compareCoreExpectation(exp: CoreExpectation, obs: unknown, tol: Tolerance = DEFAULT): string[] {
  return judgeCoreExpectation(exp, obs, tol).problems;
}

/** All differences for one core scenario; empty means pass. */
export function compareCore(scenario: CoreScenario, observations: readonly CoreObservation[], tol: Tolerance = DEFAULT): string[] {
  if (!Array.isArray(observations) || observations.length !== scenario.expect.length)
    return [`expected ${scenario.expect.length} observations, got ${Array.isArray(observations) ? observations.length : 'none'}`];
  return scenario.expect.flatMap((e, i) =>
    compareCoreExpectation(e, observations[i], tol).map((p) => `expect[${i}] ${e.check}: ${p}`));
}
