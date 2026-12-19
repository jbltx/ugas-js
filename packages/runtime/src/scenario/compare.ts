// Comparing observations with core expectations, after the run (conformance/core/README.md,
// "Tolerance"). Mirrors the spec's scripts/run_core_conformance.py.
import { checkSnapshot, isWaiting, type AttributeSetLayout } from '../persistence.ts';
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
  for (const k of ['current', 'base', 'tags', 'all_tags', 'count', 'outcome', 'reason', 'sequence', 'affordable', 'active', 'removed', 'effects', 'grants',
    'issues_grant_handles', 'list', 'copies', 'activation_order', 'capture_timestamp', 'last_handles', 'stream'])
    if (e[k] !== undefined) out[k] = e[k];
  return out;
}

/**
 * The comparison of one expectation with its observation: structured `diffs`, one per differing
 * field, and the `problems` the conformance scoreboard prints. Both are empty on a pass. `sets` is
 * the Attribute Sets a snapshot of the scenario holds (driver.ts `snapshotSets`): a `saved` check
 * compares the document's set names and each set's attribute names with them.
 */
export function judgeCoreExpectation(exp: CoreExpectation, obs: unknown, tol: Tolerance = DEFAULT,
  sets?: readonly AttributeSetLayout[]): { diffs: Diff[]; problems: string[] } {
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
      // A reported count asserts nothing: the advance pass compares it with the run's other observations.
      if (exp.report) { if (!isNum(obs.count) || !Number.isInteger(obs.count)) diff('count', 'an integer', obs.count); }
      else if (exp.count === undefined || !intEqual(obs.count, exp.count)) diff('count', exp.count ?? null, obs.count);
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
    case 'ungrant':
      exact('removed', exp.removed, obs.removed);
      break;
    case 'scene':
      exact('loaded', exp.loaded, obs.loaded);
      break;
    case 'grants':
      // The whole list in grant order; handle numbers never appear (README, "grants").
      if (!grantsEqual(exp.grants, obs.grants)) diff('grants', exp.grants, obs.grants);
      break;
    case 'saved':
      judgeSaved(exp, obs.document, tol, diff, problems, sets);
      break;
    case 'load':
      exact('outcome', exp.outcome, obs.outcome);
      exact('reason', seen(exp.reason), seen(obs.reason));
      break;
    case 'advance':
      exact('outcome', exp.outcome, obs.outcome);
      exact('reason', seen(exp.reason), seen(obs.reason));
      if (exp.issues_grant_handles !== undefined) exact('issues_grant_handles', exp.issues_grant_handles, obs.issues_grant_handles);
      break;
    case 'missed': {
      // In order; `first_at` and `period` within the tolerance, the rest exactly (README, "missed").
      const got = obs.list;
      if (exp.report || exp.list === undefined) {
        // A reported list: each entry needs its `effect` and a positive `count` (README, "report").
        const ok = Array.isArray(got) && got.every((g) => isObj(g) && typeof g.effect === 'string' && isNum(g.count) && Number.isInteger(g.count) && g.count > 0);
        if (!ok) diff('list', 'entries with an effect and a positive count', got);
        break;
      }
      const want = exp.list;
      const ok = Array.isArray(got) && got.length === want.length && want.every((w, i) => {
        const g: unknown = got[i];
        return isObj(g) && g.effect === w.effect && g.apply === w.apply && numbersEqual(g.first_at, w.first_at, tol) &&
          numbersEqual(g.period, w.period, tol) && intEqual(g.count, w.count) && g.on_application === w.on_application;
      });
      if (!ok) diff('list', want, got);
      break;
    }
  }
  return { diffs, problems };
}

/**
 * The fields of an expected record a `saved` check compares (README, "Expectations"); `Handle`,
 * `ActivationOrder` and `SourceLastValues` are never compared. `QueueIndex` is written flat.
 */
const RECORD_FIELDS = ['EffectClass', 'DurationPolicy', 'Level', 'InstigatorGC', 'SourceAbility', 'RemainingDuration',
  'PeriodicState', 'QueueIndex', 'CapturedAttributes', 'SetByCallerMagnitudes', 'Stream', 'GrantHandles'] as const;
/** Integer record fields, compared exactly; every other number within the tolerance. */
const INTEGER_FIELDS = new Set(['Level', 'ExecutionCount', 'QueueIndex']);

function valuesEqual(want: unknown, got: unknown, tol: Tolerance, key: string): boolean {
  if (isObj(want)) {
    if (!isObj(got)) return false;
    const w = Object.keys(want), g = Object.keys(got);
    return w.length === g.length && w.every((k) => Object.hasOwn(got, k) && valuesEqual(want[k], got[k], tol, k));
  }
  if (isNum(want)) return INTEGER_FIELDS.has(key) ? intEqual(got, want) : numbersEqual(got, want, tol);
  if (Array.isArray(want)) return Array.isArray(got) && got.length === want.length && want.every((w, i) => valuesEqual(w, got[i], tol, key));
  return got === want;
}

/** A `saved` check: a well-formed snapshot (§14.4.1 rules that need no game data), then `base` and `effects`. */
function judgeSaved(exp: Extract<CoreExpectation, { check: 'saved' }>, doc: unknown, tol: Tolerance,
  diff: (path: string, want: unknown, got: unknown) => void, problems: string[], sets?: readonly AttributeSetLayout[]): void {
  try {
    checkSnapshot(doc, 'document');
  } catch (e) {
    diff('document', 'a GCSnapshot', doc);
    problems.push(`document: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  if (doc.OwnerActorID !== 'controller') diff('document.OwnerActorID', 'controller', doc.OwnerActorID);
  if (sets) {
    const names = doc.AttributeSets.map((x) => x.Name);
    const want = sets.map((x) => x.name);
    if (names.length !== want.length || names.some((n, i) => n !== want[i])) diff('document.AttributeSets', want, names);
    else sets.forEach((x, i) => {
      const held = doc.AttributeSets[i]!.Attributes.map((a) => a.Name).sort();
      const wanted = [...x.attributes].sort();
      if (held.length !== wanted.length || held.some((n, k) => n !== wanted[k])) diff(`document.AttributeSets.${x.name}`, wanted, held);
    });
  }
  // What an advance changes (§14.5).
  if (exp.copies !== undefined) {
    const copies = doc.AttributeSets.some((set) => set.Attributes.some((a) => a.CurrentValue !== undefined));
    if (copies !== exp.copies) diff('copies', exp.copies, copies);
  }
  if (exp.activation_order !== undefined) {
    const running = doc.ActiveEffects.filter((r) => !isWaiting(r));
    const ok = exp.activation_order ? running.every((r) => r.ActivationOrder !== undefined) : running.every((r) => r.ActivationOrder === undefined);
    if (!ok) diff('activation_order', exp.activation_order, running.map((r) => r.ActivationOrder ?? null));
  }
  if (exp.capture_timestamp !== undefined) {
    const got = doc.CaptureTimestamp ?? null;
    if (exp.capture_timestamp === null ? got !== null : !numbersEqual(got, exp.capture_timestamp, tol)) diff('capture_timestamp', exp.capture_timestamp, got);
  }
  if (exp.last_handles !== undefined) {
    for (const [key, field] of [['effect', 'LastEffectHandle'], ['grant', 'LastGrantHandle']] as const) {
      const want = exp.last_handles[key];
      if (want === undefined) continue;
      const raw = doc[field];
      const got = raw === undefined ? null : Number(raw);
      if (want === null ? got !== null : !intEqual(got, want)) diff(`last_handles.${key}`, want, got);
    }
  }
  // The controller stream (§14.3.6): State and Draws exactly, Profile and Increment not.
  if (exp.stream !== undefined) judgeStream('stream', exp.stream, doc.Stream, diff);
  if (exp.base) {
    const bases = new Map(doc.AttributeSets.flatMap((set) => set.Attributes.map((a) => [a.Name, a.BaseValue] as const)));
    for (const [name, w] of Object.entries(exp.base)) if (!numbersEqual(bases.get(name), w, tol)) diff(`base.${name}`, w, bases.get(name));
  }
  // Grant order is ascending Handle (§8.1, §14.2), and a record's GrantHandles are in declaration order.
  const handles = doc.GrantedAbilities.map((g) => Number(g.Handle));
  if (handles.some((h, i) => i > 0 && h <= handles[i - 1]!)) diff('document.GrantedAbilities', 'grant order (ascending Handle)', handles);
  for (const r of doc.ActiveEffects as unknown as { Handle: string; GrantHandles?: string[] }[]) {
    const held = (r.GrantHandles ?? []).map(Number);
    if (held.some((h, i) => i > 0 && h <= held[i - 1]!)) diff(`document.ActiveEffects[${r.Handle}].GrantHandles`, 'ascending', held);
  }
  if (exp.grants) {
    const got = doc.GrantedAbilities.map(({ Handle: _, ...g }) => g);
    if (!grantsEqual(exp.grants, got)) diff('grants', exp.grants, got);
  }
  if (exp.effects) {
    const got = doc.ActiveEffects as unknown as Record<string, unknown>[];
    if (got.length !== exp.effects.length) {
      diff('effects', exp.effects.map((r) => r.EffectClass), got.map((r) => r.EffectClass));
      return;
    }
    exp.effects.forEach((w, i) => {
      const g = got[i]!;
      for (const field of RECORD_FIELDS) {
        const key = field === 'QueueIndex' ? 'ExecutionPolicyState' : field;
        const want = field === 'QueueIndex' ? (w.QueueIndex === undefined ? undefined : { QueueIndex: w.QueueIndex }) : w[field];
        if (key === 'Stream') {
          // Left out asserts nothing; null: the record has none.
          if (want === null) { if (Object.hasOwn(g, key)) diff(`effects[${i}].Stream`, null, g[key]); }
          else if (want !== undefined) judgeStream(`effects[${i}].Stream`, want, g[key], diff);
        } else if (want === undefined) {
          if (Object.hasOwn(g, key)) diff(`effects[${i}].${key}`, null, g[key]);
        } else if (key === 'GrantHandles') {
          // A count: the handle numbers are the runtime's.
          const n = Array.isArray(g[key]) ? (g[key] as unknown[]).length : undefined;
          if (n !== want) diff(`effects[${i}].GrantHandles`, want, n);
        } else if (!valuesEqual(want, g[key], tol, key)) diff(`effects[${i}].${key}`, want, g[key]);
      }
    });
  }
}

/**
 * A saved stream (§9.5.1, §14.3.6) against `{ State, Draws }`: `State` as decimal text and `Draws`
 * as an integer, both exactly; `Profile` and `Increment` are not compared.
 */
function judgeStream(path: string, want: unknown, got: unknown, diff: (path: string, want: unknown, got: unknown) => void): void {
  const w = want as { State?: unknown; Draws?: unknown };
  if (!isObj(got)) { diff(path, want, got ?? null); return; }
  if (got.State !== w.State) diff(`${path}.State`, w.State, got.State);
  if (!intEqual(got.Draws, w.Draws as number)) diff(`${path}.Draws`, w.Draws, got.Draws);
}

/** Two grant lists: the same entries in the same order, each with the same keys and values. */
function grantsEqual(want: readonly unknown[], got: unknown): boolean {
  if (!Array.isArray(got) || got.length !== want.length) return false;
  return want.every((w, i) => {
    const g: unknown = got[i];
    if (!isObj(w) || !isObj(g)) return false;
    const wk = Object.keys(w), gk = Object.keys(g);
    return wk.length === gk.length && wk.every((k) => Object.hasOwn(g, k) && (k === 'level' || k === 'Level' ? intEqual(g[k], w[k] as number) : g[k] === w[k]));
  });
}

/** Differences between one core expectation and its observation; empty means pass. */
export function compareCoreExpectation(exp: CoreExpectation, obs: unknown, tol: Tolerance = DEFAULT,
  sets?: readonly AttributeSetLayout[]): string[] {
  return judgeCoreExpectation(exp, obs, tol, sets).problems;
}

/**
 * All differences for one core scenario; empty means pass. `sets` as for `judgeCoreExpectation`;
 * an inline world with one controller has its own (one set, `attributes`, with its attributes).
 */
export function compareCore(scenario: CoreScenario, observations: readonly CoreObservation[], tol: Tolerance = DEFAULT,
  sets: readonly AttributeSetLayout[] | undefined = inlineSets(scenario)): string[] {
  if (!Array.isArray(observations) || observations.length !== scenario.expect.length)
    return [`expected ${scenario.expect.length} observations, got ${Array.isArray(observations) ? observations.length : 'none'}`];
  return scenario.expect.flatMap((e, i) =>
    compareCoreExpectation(e, observations[i], tol, sets).map((p) => `expect[${i}] ${e.check}: ${p}`));
}

/** The one Attribute Set of an inline world's snapshot (README, "Saves and restores"), or undefined. */
function inlineSets(s: CoreScenario): AttributeSetLayout[] | undefined {
  if (!s.world || s.world.controllers || s.world.scene) return undefined;
  return [{ name: 'attributes', attributes: (s.world.attributes ?? []).map((a) => (a as { Name: string }).Name) }];
}
