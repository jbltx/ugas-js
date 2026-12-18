# @ugas/runtime

## 0.3.0

### Minor Changes

- 53da83d: [Added] Controller checkpoints: `captureState()` and `restoreState(checkpoint, { at, keepOrder })` save and restore one controller's whole gameplay state as plain JSON (§13.8.3). Also the speculation hooks a prediction client needs: `speculation`, `applyToOther`, and `authoritativeOnly` from an effect's `EffectTags` (§13.7, §13.8.4).
- 396598c: [Changed] Gameplay Cues follow the merged §12.4 notification rules: every cue carries the instigator of the effect instance that caused it (`source`), also on a periodic execution, a queued instance's start and a `Remove`, and none for a region's application (`applyEffect(..., { source: null })`). A cue now also carries the instance's `level`. The viewer HUD shows the level. A controller checkpoint keeps each instance's instigator; an older checkpoint restores none.
- 2c4e8b4: [Added] Gameplay Cues (§12). An effect's `GameplayCues` fire `Execute` on an Instant application and on each periodic execution, and `Add`/`Remove` when the count of active effects carrying the tag on a controller goes 0 → 1 / 1 → 0. Cues are plain data and never change gameplay: `ControllerGroup.drainCues()`, `world.drainCues()`, `snapshot.cues` for the last tick, and in a playtest observation the cues since the previous one. The viewer shows each cue on its instance with a ring coloured by its tag and lists the last few in the HUD; `window.ugas.drainCues()` returns them.
- f276977: [Added] Input buffering (§11.7), modifiers on Digital bindings (§11.6), binding `Priority` and `ConsumeInput` (§11.2, §11.5). A binding the runtime cannot honour (`HoldThreshold`, an unimplemented or unknown modifier) is left out without stopping the world, and listed in `refusedBindings()` on the `InputRouter` and `refusedBindings` in the snapshot.
- 9288966: [Changed] Input follows the §11 rewrite of the spec (jbltx/ugas#198): `HoldThreshold` bindings turn on at their exact hold instant instead of being refused, a hidden binding stays off until its own input is released (other bindings of the action still work), a set's `MaxBufferSize` drops that set's oldest buffered entry, modifiers apply to `Axis1D` bindings, and `RadialScaling` on one component clamps to ±`MaxRadius`.
- 6f07cfc: [Added] `PredictionClient`: network prediction for the owning client of one controller (§13.4, §13.5, §13.8). It predicts the requests it sends, journals each frame, discards speculation past its window, and on an authoritative update installs the checkpoint and replays the journal on top. Its refusals are `UgasError`s with a new `PredictionErrorCode`.
- 17372d1: [Changed] Prediction follows the merged §13.4, §13.8 and §8.8 text. `PredictionUpdate.included` is renamed `includedBases`, after the spec's `IncludedBases`, and its docs now say that a Base with an outcome is incorporated without being listed and that `resolvedThrough` counts Bases. The window, request and journal behaviour is unchanged, because it already matched the merged text.
- 3de5ed5: [Added] The scenario driver plays scenes, regions and movement from the spec's main branch: `world.scene` with `world.configurations`, `pack.scene`, `move` and `evaluate: "regions"` timeline entries, the `scene` check, and `position`, `regions`, `moved`, `entered` and `left` in run traces. `createWorld` takes an options object (`scene`, `group`, `onRegion`), and a world has `instanceIds`, `evaluateRegions()` and `regionsOf(id)`. A scene with an authoring error throws a `SceneRefusedError` before any controller is created (§18.2 rule 11), and a region `Filter` key other than `RequireTags` or `ExcludeTags` refuses the scene.

### Patch Changes

- 9bb3bd4: [Fixed] An application whose live magnitude would close a dependency cycle is rejected (§9.1 test 4) instead of throwing, and a `RunInMerge` re-application that would close one is rejected too and leaves the instance as it was, instead of recursing until the stack overflows. A queued `RunInSequence` instance's live dependencies count from the moment it is queued.
- 942b9a3: [Changed] A hold (`HoldThreshold`, §11.10) is ordered like a wait that began at its press (§10.7): at its instant it completes after the waits that began before the press and before those that began after, two holds complete in press order, and holds started by one input call follow the Action order (set `Priority`, then `Name`, then binding order). Before, a hold ran before every wait due at its instant. A hold due at a tick now completes after that tick's regions, and an input call at its instant comes first. A hold binding held when its set becomes active starts no hold until its input is released and pressed again (§11.10 rule 5); before, the hold started at the set change. `ControllerGroup.advanceUntil(t, waitsBefore)` and `nextOrder()` are the seam the world uses for this.
- a5ac356: [Changed] A run trace state has `position` whenever its controller has an anchor, in every scenario, not only in a scene scenario (spec jbltx/ugas#201). The traces of scenarios with anchored `pack.controllers` now carry it; a controller without an anchor still has no `position` key.

## 0.2.0

### Minor Changes

- 468f70c: [Added] Asynchronous activation validation (§8.8 Path A) on `GameplayController`: `startAsyncActivation`, `resolveAsyncValidation`, `cancelAttempt`, `ungrantAbilities`, `attempts()` and `attemptEvents`. A pending attempt consumes nothing, blocks its single-instance grant, and commits only on an ok result before its deadline with every requirement rechecked. Timeouts (`timeoutMs`, default `asyncValidation.defaultTimeoutMs` 5000) are milliseconds of real time on a monotonic clock the host drives (`ControllerGroup.monotonicMs`, `advanceMonotonic`, `deliverTimeouts`, option `monotonicClock`), never gameplay time; by default `advance(dt)` moves it by dt × 1000 ms. Attempt IDs are bounded and a reused ID with another payload throws. Error codes `invalid-timeout`, `request-identity-reused` and `request-budget-exhausted` and `time-backwards` join `RuntimeErrorCode`. The behaviour conformance fixtures of series A now pass.
- 699b0bf: [Added] Curves and levels (§9.4.2, §9.6, §9.9). A `ScalableFloat` magnitude with a `Curve`, on a modifier or a `Duration`, is `Curve(Level)` or `Value × Curve(Level)`. Curves are given to a `ControllerGroup` or a controller (`curves`); a curve with points out of order, and every curve of a repeated name, is listed by `refusedCurves()`, and a magnitude naming an unknown or refused curve fails its application. `applyEffect` takes a `level` (default 1); an ability's cost, cooldown and task effects use the grant level, and a configuration's startup effect its `Level`. A `RunInMerge` re-application takes the latest level. The scenario driver reads `world.curves` and a timeline `level`.
- aaa9078: [Added] `DeterministicRng`, the UGAS deterministic RNG (profile `ugas-pcg32-v1`, §9.5.1): raw words, `nextFloat()`, unbiased `nextInt(min, max)`, and `save()` / `restore()` of state and draw cursor with 64-bit values as decimal strings. The behaviour conformance fixtures of model `rng` now pass. Effects and abilities do not draw from it yet.
- d603325: [Added] With `trace: true`, a grade result carries `trace`, the run trace defined by the spec's `trace.schema.json`.
- 435238e: [Added] `loadGame` checks that each YAML file reads the same under YAML 1.1 and the YAML 1.2 core schema (§1.3, "Data Formats"), following the spec's `scripts/check_yaml_portability.py`. A plain scalar that does not, such as `yes`, `y`, `010`, `1_000`, `1:30`, `0b1`, `0o17`, `-0x1F`, `1e3`, a date or a `<<` merge key, is an issue naming the file, the line and column, and the text. `checkYamlPortability` and `portabilityProblem` are exported.

### Patch Changes

- 435238e: [Fixed] A `RunInMerge` re-application evaluates every magnitude again, as a new application does (§9.6, §9.4.2): a `Snapshot` `AttributeBased` magnitude is captured again from the latest application's context, and a live one reads the latest application's source from then on. Before, only curve magnitudes changed on a merge. The instance keeps its place in application order and its end time rule.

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
