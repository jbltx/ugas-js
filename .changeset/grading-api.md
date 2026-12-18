---
'@ugas/runtime': minor
---

[Added] A grading API for scenarios in the core conformance format.

- **`gradeScenarioDir(dataDir, scenario, options?)`** from `@ugas/runtime/node`, and **`gradeScenario(game, scenario, options?)`** from `@ugas/runtime`, play a scenario against data from any directory.
- **Result.** One entry per `expect` with pass or fail, expected and observed values, the observations in the spec's results shape, state frames, the event log and the inputs to reproduce the run.
- **Errors.** Bad data or a bad scenario does not throw. `error.code` tells a data mistake from a runtime limit.
- **Deterministic.** The same files, scenario and options give a byte-identical result.
- **`runtimeInfo()`** gives the package version and the spec version it runs with.
