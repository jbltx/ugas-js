// Behaviour fixtures of models `prediction` and `rng` from spec main that the pinned package does not ship yet, or ships in an
// older form (test/fixtures/README.md), played through the adapter's prediction and rng models.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { adapter, type BehaviorFixture } from '../../conformance/adapter.ts';
import type { Json } from '../../src/scenario/types.ts';

const dir = new URL('../fixtures/spec-main/', import.meta.url);
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as BehaviorFixture)
  .filter((f) => f.model === 'prediction' || f.model === 'rng');

/** The runner's comparison: exact, except `state.period.elapsed` within 1e-9 (relative or absolute). */
function equal(actual: Json | undefined, expected: Json, path: string): boolean {
  if (typeof expected === 'number') {
    if (typeof actual !== 'number') return false;
    if (path === 'state.period.elapsed') return Math.abs(actual - expected) <= Math.max(1e-9 * Math.max(Math.abs(actual), Math.abs(expected)), 1e-9);
    return actual === expected;
  }
  if (Array.isArray(expected))
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => equal(actual[i], e, path));
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const keys = (o: object) => Object.keys(o).sort().join();
    return keys(actual) === keys(expected) && Object.entries(expected).every(([k, v]) => equal((actual as Record<string, Json>)[k], v, `${path}.${k}`));
  }
  return actual === expected;
}

describe('prediction and rng fixtures of spec main', () => {
  test('N9 and the fixtures of jbltx/ugas#202, #205 and #225 are among them', () => {
    expect(fixtures.map((f) => f.id).sort()).toEqual([
      'N1-blocked-at-prediction', 'N2-replay-rechecks-blocking-state', 'N3-numeric-representation',
      'N5-reconnect-clears-identities', 'N6-cancel-ends-local-activation', 'N6-cancel-wins', 'N9-watermark-allocation-boundary',
      'R4-authority-fallback', 'R4-late-nonpredictable', 'R4-replay-restores-stream', 'R4-streams-per-seed-and-sub',
      'R7-derived-seed', 'R7-derived-stream', 'R7-seeds-in-draw-order',
      'R8-a-withheld-stream-is-not-drawn', 'R8-holders-do-not-share-a-cursor', 'R8-state-names-no-controller-stream', 'R8-update-rebases-a-stream',
    ]);
  });

  test.each(fixtures.map((f) => [f.id, f] as const))('%s', (_id, fixture) => {
    const observed = adapter.behavior(fixture);
    if (typeof observed === 'symbol') throw new Error('unsupported');
    fixture.steps.forEach((step, i) => {
      const obs = observed[i]!;
      expect(obs.error, `step ${i} error`).toBe(step.error ?? null);
      for (const [key, value] of Object.entries(step.expect ?? {}))
        expect(equal(obs[key], value, key), `step ${i} ${key}: ${JSON.stringify(obs[key])}`).toBe(true);
    });
  });

  test('elapsed is compared within 1e-9 and nothing else is', () => {
    expect(equal({ elapsed: 5.000000000000001 }, { elapsed: 5 }, 'state.period')).toBe(true);
    expect(equal({ elapsed: 5.1 }, { elapsed: 5 }, 'state.period')).toBe(false);
    expect(equal(100.000000000001, 100, 'state.mana')).toBe(false);
  });
});
