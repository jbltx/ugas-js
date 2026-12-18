import { describe, expect, test } from 'vitest';
import { DeterministicRng, RngError, RNG_PROFILE } from '../../src/gc/rng.ts';
import { DeterministicRng as Exported } from '../../src/index.ts';

const code = (f: () => unknown): string | undefined => {
  try { f(); } catch (e) { return e instanceof RngError ? e.code : 'other'; }
  return undefined;
};

describe('DeterministicRng (ugas-pcg32-v1, §9.5.1)', () => {
  test('Seed 42 / Sub 54 gives the published PCG words', () => {
    const rng = new DeterministicRng('42', 54);
    const words = Array.from({ length: 6 }, () => rng.next().toString(16).padStart(8, '0'));
    expect(words).toEqual(['a15c02b7', '7b47f409', 'ba1d3330', '83d2f293', 'bfa4784b', 'cbed606e']);
    expect(rng.draws).toBe(6);
    expect(Exported).toBe(DeterministicRng);
  });

  test('initialization state and increment, as unsigned decimal strings', () => {
    const rng = new DeterministicRng();
    expect(rng.state).toBe('1753877967969059832');
    expect(rng.increment).toBe('109');
    expect(rng.draws).toBe(0);
    const max = new DeterministicRng(18446744073709551615n, 65534);
    expect(max.state).toBe('9733062152960738121');
    expect(max.increment).toBe('131069');
  });

  test('floats are multiples of 2^-24 in [0, 1)', () => {
    const rng = new DeterministicRng('7', 3);
    expect(new DeterministicRng().nextFloat()).toBe(0.6303101778030396);
    for (let i = 0; i < 1000; i++) {
      const f = rng.nextFloat();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      expect(Number.isInteger(f * 2 ** 24)).toBe(true);
      expect(Math.fround(f)).toBe(f);
    }
  });

  test('integers stay in [min, max), across the full signed 32-bit span', () => {
    const rng = new DeterministicRng('99', 1);
    for (const [min, max] of [[0, 10], [-5, 5], [7, 8], [-(2 ** 31), 2 ** 31], [-1, 2 ** 31]] as const) {
      for (let i = 0; i < 200; i++) {
        const v = rng.nextInt(min, max);
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(min);
        expect(v).toBeLessThan(max);
      }
    }
  });

  test('invalid bounds fail without drawing; a rejected candidate counts as a draw', () => {
    const rng = new DeterministicRng();
    for (const [min, max] of [[0, 0], [6, 5], [-(2 ** 31) - 1, 0], [0, 2 ** 31 + 1], [0.5, 2]])
      expect(code(() => rng.nextInt(min, max))).toBe('invalid-range');
    expect(rng.draws).toBe(0);
    rng.next();
    expect(rng.nextInt(-1, 2 ** 31)).toBe(974992174);
    expect(rng.draws).toBe(3);
  });

  test('an exhausted work budget fails instead of biasing', () => {
    const rng = new DeterministicRng();
    rng.intBudget = 1;
    rng.next();
    expect(code(() => rng.nextInt(-1, 2 ** 31))).toBe('rng-budget');
    expect(rng.draws).toBe(2);
  });

  test('save / restore round trips the state and cursor', () => {
    const rng = new DeterministicRng('123456789', 9);
    rng.next();
    const saved = rng.save();
    expect(saved.profile).toBe(RNG_PROFILE);
    const ahead = [rng.next(), rng.nextFloat(), rng.nextInt(0, 100)];
    rng.restore(JSON.parse(JSON.stringify(saved)));
    expect(rng.draws).toBe(1);
    expect([rng.next(), rng.nextFloat(), rng.nextInt(0, 100)]).toEqual(ahead);
    const other = new DeterministicRng('1', 2);
    other.restore(saved);
    expect(other.next()).toBe(ahead[0]);
    expect(code(() => rng.restore({ ...saved, state: '-1' }))).toBe('invalid-argument');
    expect(code(() => rng.restore({ ...saved, increment: '2' }))).toBe('invalid-argument');
  });

  test('a different Sub is a distinct child stream of the same Seed', () => {
    const a = new DeterministicRng('42', 55);
    expect([a.next(), a.next()]).toEqual([2916272015, 861791403]);
    const b = new DeterministicRng('42', 54);
    expect(b.next()).not.toBe(2916272015);
    expect(code(() => new DeterministicRng('42', 65535))).toBe('invalid-argument');
    expect(code(() => new DeterministicRng('18446744073709551616', 0))).toBe('invalid-argument');
    expect(code(() => new DeterministicRng('01', 0))).toBe('invalid-argument');
  });

  test('two runs are identical', () => {
    const run = () => {
      const rng = new DeterministicRng('2024', 17);
      return Array.from({ length: 300 }, (_, i) => (i % 3 === 0 ? rng.next() : i % 3 === 1 ? rng.nextFloat() : rng.nextInt(-50, 50)));
    };
    expect(run()).toEqual(run());
  });
});
