# Conformance

How the runtime is checked against the conformance corpora shipped in `@ugas/spec`.

## Conformance

```sh
pnpm -s conformance
```

It runs the four corpora shipped in `@ugas/spec` and prints a scoreboard per series:

- schema (`conformance`): the loader's validator must accept every `valid/` file and reject every `invalid/` file. This one is gating.
- core (`core-conformance`): run through the scenario driver in `packages/runtime/src/scenario/`, the same code as the [grading API](grading.md). Of its 145 scenarios, 107 pass: every series but S. The 38 scenarios of series S save, restore and load a controller (§14), which the runtime does not implement yet: they are unsupported. The 107 include the 16 that build their controller from a genre pack (loaded by `conformance/pack.ts`). A test also runs the corpus at four update step sizes and expects the same results (`conformance/step-size.test.ts`).
- engine (`engine-conformance`, series E: several controllers, source and target, ability activation, scenes, regions and movement): all 36 scenarios pass.
- behaviour (`behavioral-conformance`): the 15 fixtures of model `rng` pass, played on `DeterministicRng` (`src/gc/rng.ts`, profile `ugas-pcg32-v1`, §9.5.1) by `conformance/rng-model.ts`. The 25 fixtures of series A (model `async`, §8.8 Path A) pass, played by `conformance/async-model.ts` on a real `GameplayController` through its asynchronous activation API; the player only builds the model's data (Mana, one ability per name and cost sharing that name's cooldown, marker effects for `blocked` and `commit_fails`) and translates names and error strings; it runs the controller in its ordinary units and drives the group's monotonic clock in milliseconds (`monotonicClock: 'host'`), which is the fixtures' `now`. The 66 fixtures of model `prediction` (series N, R4 and R8) pass. They are played by `conformance/prediction-model.ts` on a real `GameplayController` through `PredictionClient` (`src/gc/prediction.ts`); every protocol rule is the client's. The player builds a Mana attribute, one ability per node (cost, cooldown, owned tag, a hit on an enemy controller in the same group), a `Regen` periodic effect, splits `advance` into frames, turns the fixture's authoritative `state` into a `ControllerCheckpoint` and reads the observed state back from `captureState()`, with 1 time unit = 1 ms. `predictable: false` is a request with no seed; `local_failure` and `late_nonpredictable` are a task effect the runtime refuses on first use (`data-refused`, `not-implemented`), which the client unwinds. A node's `blocked_by` becomes the ability's `ActivationBlockedTags`: the tags of that label's cooldown and owned tags, and a tag every authoritative effect of that name grants, so the client's real §8.3 check refuses it. Random draws: a request's `seed` and a node's `draws` become the request's seed and words the player draws from the node's stream in `onApply`, and `rolls` lists them for the nodes whose stream the client still holds. Streams on their holders: model `rng`'s `derive` is `deriveSeed()`, and model `prediction`'s `tick_draws` gives `Regen` the stream of (`tick_seed`, Sub 0), drawn in the controller's `onExecution`, with `period.stream` read from and written to the instance's checkpoint stream. All 106 behaviour fixtures pass, also through the official `run_behavior_conformance.py --results`.

All supported scenarios run at four update step sizes.

`baseline.json` lists the core, engine and behaviour scenarios expected to pass. The run fails on a regression or on a pass that is not listed, so the list only grows. Its `superseded` list names pinned scenarios that spec main has since edited, with the reason: each must fail in its pinned form, and the scoreboard counts it as superseded, not as a failure. Its new form is played by a test of its own until the pin ships it. The list is empty at `1.0.0-draft.20`. The last line reads `baseline: ok`.

The pack adapter refuses a scenario, rather than guessing, when an effect in the pack uses a field outside the core shape (an engine seam or a multi-controller feature), or when an `AttributeBased` magnitude is not constant for the whole scenario. The runtime itself drops nothing; these refusals live only in the scenario driver (`src/scenario/pack.ts`).

What the harness does not do: it does not run the official Python runners. It writes `conformance/out/observed-{core,behavior,engine}.json` for supported scenarios only, while the official runners' `--results` need every scenario.
