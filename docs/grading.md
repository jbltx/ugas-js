# Grading API

How to grade UGAS data against one scenario in the spec's core conformance format.

## Grading API

New, and may change before version 1.0.

It grades UGAS data against one scenario in the spec's core conformance format (`conformance/core/README.md` in `@ugas/spec`). It is meant for tools that grade data written by someone else, such as an agent benchmark. It uses the same driver and comparison as `pnpm conformance`.

```ts
import { gradeScenario, runtimeInfo } from '@ugas/runtime';
import { gradeScenarioDir } from '@ugas/runtime/node';

const result = gradeScenarioDir('games/duel', scenario, { step: 1 / 60, trace: true });
```

- `gradeScenarioDir(dataDir, scenario, options?)` reads `<dataDir>/entities/**` and records each file's sha256.
- `gradeScenario(game, scenario, options?)` takes a game already loaded with `loadGame`. It runs anywhere.
- `runtimeInfo()` gives the runtime version and the `@ugas/spec` version it runs with.
- Options: `step` (the update step, default one jump per instant), `relTol` and `absTol` (default and minimum 1e-9), `trace`.

A `pack` scenario is built from the given data, not from the spec's genre packs. `pack.name` is not used. An inline `world` scenario ignores the data.

It grades every part of the pinned format: levels and curves (`level`, `world.curves`, the data's `curve` entities), scenes, regions and movement, and saves, restores and loads of a controller (series S, §14).

The grant and ability parts of spec main (`world.grants`, `world.abilities`, `grant`, `trigger` and `ungrant` entries, the `grants` and `ungrant` checks, `grants` in a `saved` check) are played by the driver, but `gradeScenario` validates a scenario against the pinned `format.schema.json`, which does not know them yet. It refuses such a scenario with `scenario-invalid` until the next pin bump. See [conformance.md](conformance.md#grant-scenarios-on-spec-main).

The result:

- `status`: `graded`, `unsupported` or `error`. `pass` is true only when graded and every check passes.
- `error`: `stage`, `code` and `message`, with `issues` for data and schema problems. Codes: `data-invalid`, `data-refused`, `not-implemented` (always `unsupported`), `scenario-invalid`, `scenario-missing`, `runtime-error`.
- `observations`: the spec's `--results` shape, one per `expect` entry.
- `checks`: one per `expect` entry, with `expected`, `observed` and `diffs` (paths such as `current.Health` or `sequence[2].at`).
- `trace`: only with `trace: true` and a run that was executed. The spec's run trace (`@ugas/spec/conformance/core/trace.schema.json`): `scenario`, `duration`, `initial` and every effect and ability event in processing order, each with the complete state after it. With several controllers, `initial_states`, and `controller` and `states` on every event. A state has `position` when its controller has an anchor. In a scene scenario it also has `regions`, and the trace always uses the several-controllers form. It does not depend on `step`. A scenario of a refused scene has none.
- `states` (deprecated: use `trace`): every controller's state at each instant the scenario visits. With `trace`, also at every instant an event happens. It stays, unchanged, for results saved in this shape.
- `events` (deprecated, as `states`): every controller's effect events, in processing order.
- `refusedGrants`: grants refused when the scenario's controllers were created (§4.3), each `{ controller, ability, code, reason }`. Always present, empty when none. A scenario that activates a refused ability is `unsupported` when the code is `not-implemented`, and `error` when it is `data-refused`.
- A scenario with one controller names none, so its controller id is the empty string wherever the result names a controller (`states`, `events`, `refusedGrants`). With several controllers it is the scenario's own key.
- `replay`: the scenario, the file hashes and the options, enough to run it again.
- `runtime`: what `runtimeInfo()` returns.

Grading never throws for bad data or a bad scenario. Only an invalid option throws.

It is deterministic. The same files, scenario and options give a byte-identical `JSON.stringify(result)`. The result has no timestamps and no absolute paths. `checks` and `observations` do not depend on `step` or `trace`, and the trace frames do not depend on `step`.

Install the published package with `npm install @ugas/runtime` (Node 24 or newer). For unreleased work, link this checkout instead (for example `pnpm add link:../ugas-js/packages/runtime`).
