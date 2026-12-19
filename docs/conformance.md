# Conformance

How the runtime is checked against the conformance corpora shipped in `@ugas/spec`.

## Conformance

```sh
pnpm -s conformance
```

It runs the four corpora shipped in `@ugas/spec` and prints a scoreboard per series:

- schema (`conformance`): the loader's validator must accept every `valid/` file and reject every `invalid/` file. This one is gating.
- core (`core-conformance`): run through the scenario driver in `packages/runtime/src/scenario/`, the same code as the [grading API](grading.md). All 171 pass. The 47 of series S save, restore and load a controller (§14); see below. The 15 of series H grant abilities from effects. The 171 include the 18 that build their controller from a genre pack (loaded by `conformance/pack.ts`). A test also runs the corpus at four update step sizes and expects the same results (`conformance/step-size.test.ts`).
- engine (`engine-conformance`, series E: several controllers, source and target, ability activation, scenes, regions and movement, granted abilities): all 52 scenarios pass.
- behaviour (`behavioral-conformance`): the 15 fixtures of model `rng` pass, played on `DeterministicRng` (`src/gc/rng.ts`, profile `ugas-pcg32-v1`, §9.5.1) by `conformance/rng-model.ts`. The 25 fixtures of series A (model `async`, §8.8 Path A) pass, played by `conformance/async-model.ts` on a real `GameplayController` through its asynchronous activation API; the player only builds the model's data (Mana, one ability per name and cost sharing that name's cooldown, marker effects for `blocked` and `commit_fails`) and translates names and error strings; it runs the controller in its ordinary units and drives the group's monotonic clock in milliseconds (`monotonicClock: 'host'`), which is the fixtures' `now`. The 66 fixtures of model `prediction` (series N, R4 and R8) pass. They are played by `conformance/prediction-model.ts` on a real `GameplayController` through `PredictionClient` (`src/gc/prediction.ts`); every protocol rule is the client's. The player builds a Mana attribute, one ability per node (cost, cooldown, owned tag, a hit on an enemy controller in the same group), a `Regen` periodic effect, splits `advance` into frames, turns the fixture's authoritative `state` into a `ControllerCheckpoint` and reads the observed state back from `captureState()`, with 1 time unit = 1 ms. `predictable: false` is a request with no seed; `local_failure` and `late_nonpredictable` are a task effect the runtime refuses on first use (`data-refused`, `not-implemented`), which the client unwinds. A node's `blocked_by` becomes the ability's `ActivationBlockedTags`: the tags of that label's cooldown and owned tags, and a tag every authoritative effect of that name grants, so the client's real §8.3 check refuses it. Random draws: a request's `seed` and a node's `draws` become the request's seed and words the player draws from the node's stream in `onApply`, and `rolls` lists them for the nodes whose stream the client still holds. Streams on their holders: model `rng`'s `derive` is `deriveSeed()`, and model `prediction`'s `tick_draws` gives `Regen` the stream of (`tick_seed`, Sub 0), drawn in the controller's `onExecution`, with `period.stream` read from and written to the instance's checkpoint stream. All 106 behaviour fixtures pass, also through the official `run_behavior_conformance.py --results`.

All scenarios run at four update step sizes, series S included.

`baseline.json` lists the core, engine and behaviour scenarios expected to pass. The run fails on a regression or on a pass that is not listed, so the list only grows. Its `superseded` list names pinned scenarios that spec main has since edited, with the reason: each must fail in its pinned form, and the scoreboard counts it as superseded, not as a failure. Its new form is played by a test of its own until the pin ships it. The list is empty at `1.0.0-draft.21`. The last line reads `baseline: ok`.

Saves, restores and loads (series S, §14). The driver plays three timeline entries and two checks:

- `{"at": t, "save": name}` calls `captureController` on the scenario's one controller once the instant's applications, removals, executions and expiries are done, and keeps the `GCSnapshot` as JSON text. Its `OwnerActorID` is `controller`, which is also every record's `InstigatorGC`. An inline world has one Attribute Set, `attributes`; a pack world has its controller's sets, in order, each with the attributes the scenario keeps and no other. A set with none of them is kept, empty, as the reference does; no scenario has one.
- `{"at": t, "restore": name}` calls `restoreController` on the same controller with that text parsed again, at `t`, after any save of the same instant. The controller keeps its event log and its clock, so `events` and `executions` checks span the restore. Nothing from the state it replaces survives: Base Values, records, handles and the handle sequence come from the document, magnitudes are evaluated again at each record's `Level`, owned tags are generated again. A restore emits no event. The handles the timeline's applications returned are kept, so a `remove_at` after a restore removes the restored instance with that handle, or nothing.
- `{"at": t, "id": id, "load": {…}}` calls `restoreController` on the same controller with a copy of the inline `GCSnapshot`, at the end of the instant, as a restore. The clock, the event log and the handles of the timeline go on; the state comes from the document alone. A refused load throws an `InvalidSavedStateError`, which the driver catches: it keeps the reason, and the controller is as it was. A load needs an `id`.
- A `saved` check observes `{ "document": <the GCSnapshot> }`. The comparer checks the document with the loader's own shape check (`checkSnapshot`), `OwnerActorID`, the names of the Attribute Sets in order and the attribute names of each, `base`, and `effects` record by record; `Handle`, `ActivationOrder` and `SourceLastValues` are never compared. `compareCore` knows the sets of an inline world; for a pack world the caller passes `snapshotSets(scenario, game)`.
- A `load` check observes `{ "outcome": "loaded" }` or `{ "outcome": "refused", "reason": <a §14.4.1 reason> }`. Outcome and reason are compared exactly.
- The trace has one `saved` or `restored` event per save or restore entry, with `save`, `timeline` and the state after it. A load has one event: `loaded`, or `refused` with `reason`, both with `load` (the entry's id) and `timeline`. A refused load's state is the state before it. A load has no `applied` and no other event.
- A save, a restore or a load in a scenario with several controllers or a scene is `scenario-invalid`.

## Grant scenarios

Series H (`H01` to `H15`), `S45` to `S53` and `G17` grant abilities. The driver plays them, and `gradeScenario` grades them.

- `world.grants` are granted with `GrantAbility` once the controller exists, in listed order, so they are in the trace's `initial` state.
- An inline world gets a stub ability (no cost, no cooldown, no task) for every name its `grants`, its effects' `GrantedAbilities` and its `grant` entries use. A loaded document that names another ability is refused with `unknown-reference`.
- A `grant` entry calls `grantAbility` with the applications of its instant and keeps the handle. `ungrant_at` calls `removeAbility` on it with the explicit removals.
- A `grants` check reads `grantedAbilities()`. `held_by` is the id of the first `apply` entry whose result handle is the holder's handle and is not a merge: the entry that started or queued the instance.
- A `saved` check compares `GrantedAbilities` without `Handle`, and `GrantHandles` as a count. It also checks grant order.
- A trace state has `grants` only when the world knows an ability. A `grant` entry has a `granted` event, and its `ungrant_at` an `ungranted` event when it removed the grant. An effect grant has no event.
- A pack controller makes its configuration's `GrantedAbilities` at creation, before its owned tags and startup effects, so they are in the trace's `initial` state. A pack world whose controller or applied effects grant, or that has a `grant` entry, has `grants` in every trace state (`G01` to `G17`, `S44`). A pack effect's `GrantedAbilities` is kept. A single pack controller takes `grant` entries and `grants` checks (`G17`); `ungrant` stays inline only.

`activate` also takes `handle` (`held_by`, `grant`, `position`). With two grants of the ability and no `handle`, it calls `tryActivateAbilityByName`.

### Abilities written inline (E37 to E52)

`E37` to `E52` write their abilities in `world.abilities`. The driver plays them; with the spec's `run_core_conformance.py --corpus conformance/engine --results`, all 52 engine scenarios pass (348 checks).

- `world.abilities` are given to the controllers as written, as ability entities (to a scene world, as its game's `gameplay_ability` entities), in place of the stubs. The runtime refuses what it must when it grants: a `Cost` that is not `Instant` makes no grant, and the effect still applies (`E47`). Every ability the scenario names must be one of them (`scenario-missing`). An inline world without `abilities` that activates or triggers is still unsupported.
- In such a world, `activate` without `handle` calls `tryActivateAbilityByName` unless the controller holds exactly one grant of the ability; with none, the attempt is rejected (Granted). An `active` check is false when the controller holds no grant of the ability.
- `{"at", "trigger": action}` attempts each grant whose `InputID` is the action, in grant order, with `tryActivateAbility`, every one whether or not an earlier one activated: no device, no binding, no buffer. Each attempt's events up to its `activated` or `rejected` carry the trigger's `timeline`.
- `{"at", "ungrant": ability, "handle": {"held_by": id}}` calls `removeAbility` on that grant with the applications of its instant, and the `ungrant` check observes `{ "removed": boolean }`. It has an `ungranted` event only when it removed the grant. One controller in an inline world only.
- A trace has no event for an ability's generated owned-tags effect, and lists a grant held by an instance no timeline entry applied (a region's, a startup effect's) with `"held_by": null`; a free grant has no `held_by`. The package's `trace.schema.json` does not allow `null` there yet, so `test/trace.test.ts` lets that one error through (`E48`).

`test/persistence-schema.test.ts` plays series S from the package and validates every saved document against the package's `gc_snapshot.json` and every trace against `trace.schema.json`. The official `run_core_conformance.py` passes `--results` on all 171 core scenarios (699 checks), and `--traces` matches the reference on all 171. The round-trip pass (`--round-trip`, §14.1) passes on its 113 scenarios (316 insertions, 482 checks), with `--results` and `--traces`.

The pack adapter refuses a scenario, rather than guessing, when an effect in the pack uses a field outside the core shape (an engine seam or a multi-controller feature), or when an `AttributeBased` magnitude is not constant for the whole scenario. The runtime itself drops nothing; these refusals live only in the scenario driver (`src/scenario/pack.ts`).

What the harness does not do: it does not run the official Python runners. It writes `conformance/out/observed-{core,behavior,engine}.json` for supported scenarios only, while the official runners' `--results` need every scenario.
