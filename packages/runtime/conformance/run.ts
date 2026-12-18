// Runs the three UGAS conformance corpora through the adapter and prints a scoreboard.
// Usage: pnpm conformance. Exit code 1 when the passing set differs from baseline.json
// or the schema corpus is not 100%.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fileUrl, files } from '@ugas/spec';
import { parse } from 'yaml';
import { validateEntity } from '../src/validate.ts';
import { adapter as defaultAdapter, UNSUPPORTED } from './adapter.ts';
import type { BehaviorFixture, BehaviorObservation, ConformanceAdapter, CoreObservation, CoreScenario } from './adapter.ts';
import { compareBehavior, compareCore } from './compare.ts';

export type Status = 'pass' | 'fail' | 'unsupported';
export interface CaseResult { id: string; series: string; status: Status; problems: string[] }
export interface SchemaResult { path: string; shouldPass: boolean; ok: boolean }
export interface Report {
  schema: SchemaResult[];
  core: CaseResult[];
  behavior: CaseResult[];
  /** Series E, from the vendored engine corpus. */
  engine: CaseResult[];
  observedCore: Record<string, CoreObservation[]>;
  observedEngine: Record<string, CoreObservation[]>;
  observedBehavior: Record<string, BehaviorObservation[]>;
}
export interface Baseline { core: string[]; behavior: string[]; engine: string[] }

const readJson = (path: string): unknown => JSON.parse(readFileSync(fileUrl(path), 'utf8'));

export const loadCore = (): CoreScenario[] =>
  files({ kind: 'core-conformance' }).map((r) => readJson(r.path) as CoreScenario);
export const loadBehavior = (): BehaviorFixture[] =>
  files({ kind: 'behavioral-conformance' }).map((r) => readJson(r.path) as BehaviorFixture);

/** The engine corpus (series E), vendored from the spec's main branch until a release ships it (vendor/engine/VENDORED.md). */
export function loadEngine(): CoreScenario[] {
  const dir = new URL('./vendor/engine/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8')) as { scenarios: string[] };
  return manifest.scenarios.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')) as CoreScenario);
}

export function loadBaseline(): Baseline {
  return JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')) as Baseline;
}

function judge<C extends { id: string }, O>(
  item: C, run: (c: C) => O[] | typeof UNSUPPORTED, compare: (c: C, o: O[]) => string[], observed: Record<string, O[]>,
): CaseResult {
  const series = item.id[0] ?? '?';
  let out: O[] | typeof UNSUPPORTED;
  try {
    out = run(item);
  } catch (e) {
    return { id: item.id, series, status: 'fail', problems: [`adapter threw: ${String(e)}`] };
  }
  if (out === UNSUPPORTED) return { id: item.id, series, status: 'unsupported', problems: [] };
  observed[item.id] = out;
  const problems = compare(item, out);
  return { id: item.id, series, status: problems.length ? 'fail' : 'pass', problems };
}

export function runAll(adapter: ConformanceAdapter = defaultAdapter): Report {
  const schema = files({ kind: 'conformance' }).map((r) => {
    const shouldPass = r.path.startsWith('conformance/valid/');
    const entity = parse(readFileSync(fileUrl(r.path), 'utf8'), { version: '1.1' });
    return { path: r.path, shouldPass, ok: validateEntity(entity) === shouldPass };
  });
  const observedCore: Record<string, CoreObservation[]> = {};
  const observedBehavior: Record<string, BehaviorObservation[]> = {};
  const core = loadCore().map((s) => judge(s, (x) => adapter.core(x), compareCore, observedCore));
  const behavior = loadBehavior().map((f) => judge(f, (x) => adapter.behavior(x), compareBehavior, observedBehavior));
  const observedEngine: Record<string, CoreObservation[]> = {};
  const engine = loadEngine().map((s) => judge(s, (x) => adapter.core(x), compareCore, observedEngine));
  return { schema, core, behavior, engine, observedCore, observedBehavior, observedEngine };
}

export const passing = (results: CaseResult[]): string[] =>
  results.filter((r) => r.status === 'pass').map((r) => r.id).sort();

/** Differences between the passing sets and the baseline; empty means as expected. */
export function baselineDiff(report: Report, baseline: Baseline): string[] {
  const out: string[] = [];
  for (const key of ['core', 'behavior', 'engine'] as const) {
    const now = new Set(passing(report[key]));
    const want = new Set(baseline[key]);
    for (const id of want) if (!now.has(id)) out.push(`${key}: ${id} regressed (listed in baseline.json, no longer passes)`);
    for (const id of now) if (!want.has(id)) out.push(`${key}: ${id} now passes; add it to conformance/baseline.json`);
  }
  return out;
}

function table(title: string, results: CaseResult[]): string[] {
  const bySeries = new Map<string, Record<Status, number>>();
  for (const r of results) {
    const row = bySeries.get(r.series) ?? { pass: 0, fail: 0, unsupported: 0 };
    row[r.status]++;
    bySeries.set(r.series, row);
  }
  const fmt = (name: string, s: Record<Status, number>) =>
    `  ${name.padEnd(6)} ${String(s.pass).padStart(4)} pass ${String(s.fail).padStart(4)} fail ${String(s.unsupported).padStart(4)} unsupported`;
  const total = { pass: 0, fail: 0, unsupported: 0 };
  const lines = [`${title} (${results.length})`];
  for (const [series, s] of [...bySeries].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(fmt(series, s));
    for (const k of ['pass', 'fail', 'unsupported'] as const) total[k] += s[k];
  }
  lines.push(fmt('total', total));
  return lines;
}

function main(): number {
  const report = runAll();
  const accepted = report.schema.filter((s) => s.shouldPass);
  const rejected = report.schema.filter((s) => !s.shouldPass);
  const lines = [
    `schema corpus: ${accepted.filter((s) => s.ok).length}/${accepted.length} valid accepted, ` +
      `${rejected.filter((s) => s.ok).length}/${rejected.length} invalid rejected`,
    ...table('core conformance', report.core),
    ...table('behaviour conformance', report.behavior),
    ...table('engine conformance (vendored, spec main 09112fa)', report.engine),
  ];
  for (const r of [...report.core, ...report.behavior, ...report.engine].filter((x) => x.status === 'fail'))
    lines.push(`FAIL ${r.id}`, ...r.problems.map((p) => `  ${p}`));

  const outDir = new URL('./out/', import.meta.url);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(new URL('observed-core.json', outDir), JSON.stringify(report.observedCore, null, 2) + '\n');
  writeFileSync(new URL('observed-behavior.json', outDir), JSON.stringify(report.observedBehavior, null, 2) + '\n');
  writeFileSync(new URL('observed-engine.json', outDir), JSON.stringify(report.observedEngine, null, 2) + '\n');
  lines.push(
    `wrote ${fileURLToPath(outDir)}observed-{core,behavior,engine}.json (supported scenarios only; ` +
      `the official runners' --results needs every scenario, so they pass only once all are supported)`,
  );

  const problems = baselineDiff(report, loadBaseline());
  for (const s of report.schema.filter((x) => !x.ok))
    problems.push(`schema: ${s.path} was ${s.shouldPass ? 'rejected' : 'accepted'}`);
  lines.push(problems.length ? `baseline: MISMATCH\n${problems.map((p) => `  ${p}`).join('\n')}` : 'baseline: ok');
  console.log(lines.join('\n'));
  return problems.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main();
