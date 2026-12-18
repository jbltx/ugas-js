# @ugas/runtime

## 0.1.0

### Minor Changes

- 59aaae4: [Added] The headless runtime and the fixed viewer, up to milestone 3.
  
  - **Runtime.** Game data is loaded and validated against `@ugas/spec`. A scene becomes a world of Gameplay Controllers with attributes, tags, effects, regions, abilities, ability tasks, spatial targeting, the default team model and input routing.
  - **Playtest.** A script of `set`, `advance` and `observe` steps runs headless from the CLI or in the browser through `window.ugas`, with the same result on every run.
  - **Viewer.** Placements, regions and a HUD drawn from the runtime snapshot. It writes to the runtime only through anchor poses and raw input.
- 59aaae4: [Added] A grading API for scenarios in the core conformance format.
  
  - **`gradeScenarioDir(dataDir, scenario, options?)`** from `@ugas/runtime/node`, and **`gradeScenario(game, scenario, options?)`** from `@ugas/runtime`, play a scenario against data from any directory.
  - **Result.** One entry per `expect` with pass or fail, expected and observed values, the observations in the spec's results shape, state frames, the event log and the inputs to reproduce the run.
  - **Errors.** Bad data or a bad scenario does not throw. `error.code` tells a data mistake from a runtime limit.
  - **Deterministic.** The same files, scenario and options give a byte-identical result.
  - **`runtimeInfo()`** gives the package version and the spec version it runs with.
- 41a371b: [Changed] Input follows §11.10 "Input and Time" of [jbltx/ugas#179](https://github.com/jbltx/ugas/pull/179).
  
  - **Chords.** Several `Inputs` of one `Digital` binding must all be on. Several bindings of one Action are alternatives. Axis and composite bindings are on when one input is.
  - **`WhileHeld`.** It triggers when the Action turns on, then once at each later update while it is on.
  - **Set changes.** A set that becomes active under a held input keeps the Action off until the next press. A set that stops being active turns its Actions off without `OnReleased`, and `WaitInputRelease` completes.
  - **Equal priority.** The set whose `Name` comes first in ordinal order wins.
- 3e36283: [Added] `@ugas/runtime` is published to npm.
  
  - **Built package.** The tarball ships compiled JavaScript and `.d.ts` in `dist/`, so it runs from `node_modules` on Node 24 with no flags. The `ugas-play` CLI is included.
  - **Release flow.** Merging the `chore: release` PR publishes the package with provenance through npm trusted publishing. See `RELEASING.md`.
- 41a371b: [Changed] A refused grant no longer stops the controller, as [jbltx/ugas#183](https://github.com/jbltx/ugas/pull/183) states.
  
  - **Controller.** `controllerFromConfig` and `createWorld` create the controller without the ability. An extension task, a cost or cooldown of the wrong kind, an unreadable ability or an unknown ability name are refusals.
  - **`grantAbility`.** It returns `null` for a refused grant and changes nothing. `refusedGrants()` lists `{ ability, code, reason }` in grant order. `tryActivateAbility(null)` fails the `Granted` check.
  - **Snapshot.** Each instance has `refusedAbilities`, with the same shape.
  - **Grading.** `GradeResult.refusedGrants` lists `{ controller, ability, code, reason }`, empty when none. A scenario that activates a refused ability is `unsupported` for `not-implemented` and `error` for `data-refused`.
- 59aaae4: [Changed] The runtime targets `@ugas/spec` `1.0.0-draft.17`.
  
  - **Teams from data.** A controller's team comes from its configuration's `Team`, and a placement's `Team` replaces it. The snapshot carries `team`, and the HUD shows it.
  - **Controlled instance.** It is the placement with `PlayerIndex: 0`. The `Faction.Player` tag no longer marks it.
  - **Corpora.** The engine series is loaded from the package. Core is 91 scenarios.

### Patch Changes

- 59aaae4: [Fixed] Abilities follow the rules stated by [jbltx/ugas#175](https://github.com/jbltx/ugas/pull/175).
  
  - **A grant never blocks or cancels itself.** `BlockAbilitiesWithTags` and `CancelAbilitiesWithTags` act on other grants only.
  - **Bad cost or cooldown.** A `Cost` that is not `Instant`, or a `Cooldown` that breaks the cooldown rule, refuses the grant with the reason. It no longer fails at the first Commit.
  - **`WaitAny` children.** An instantaneous task is refused as a child. Children stop activating at the first one that completes at once.
