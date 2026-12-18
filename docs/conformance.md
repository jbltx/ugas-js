# Conformance

How the runtime is checked against the conformance corpora shipped in `@ugas/spec`.

## Conformance

```sh
pnpm -s conformance
```

It runs the four corpora shipped in `@ugas/spec` and prints a scoreboard per series:

- schema (`conformance`): the loader's validator must accept every `valid/` file and reject every `invalid/` file. This one is gating.
- core (`core-conformance`): run through the scenario driver in `packages/runtime/src/scenario/`, the same code as the [grading API](grading.md). All 91 scenarios pass, including the 16 that build their controller from a genre pack (loaded by `conformance/pack.ts`). A test also runs the corpus at four update step sizes and expects the same results (`conformance/step-size.test.ts`).
- engine (`engine-conformance`, series E: several controllers, source and target, ability activation): all 7 scenarios pass.
- behaviour (`behavioral-conformance`): the 12 fixtures of model `rng` pass, played on `DeterministicRng` (`src/gc/rng.ts`, profile `ugas-pcg32-v1`, §9.5.1) by `conformance/rng-model.ts`. The 25 fixtures of series A (model `async`, §8.8 Path A) pass, played by `conformance/async-model.ts` on a real `GameplayController` through its asynchronous activation API; the player only builds the model's data (Mana, one ability per name and cost sharing that name's cooldown, marker effects for `blocked` and `commit_fails`) and translates names and error strings; it runs the controller in its ordinary units and drives the group's monotonic clock in milliseconds (`monotonicClock: 'host'`), which is the fixtures' `now`. The 53 fixtures of model `prediction` (series N and the two R4 fixtures) pass, played by `conformance/prediction-model.ts` on a real `GameplayController` through `PredictionClient` (`src/gc/prediction.ts`); every protocol rule is the client's. The player builds a Mana attribute, one ability per node (cost, cooldown, owned tag, a hit on an enemy controller in the same group), a `Regen` periodic effect, splits `advance` into frames, turns the fixture's authoritative `state` into a `ControllerCheckpoint` and reads the observed state back from `captureState()`, with 1 time unit = 1 ms. `predictable: false` is a request with no seed; `local_failure` and `late_nonpredictable` are a task effect the runtime refuses on first use (`data-refused`, `not-implemented`), which the client unwinds. All 90 behaviour fixtures pass, and so does the official `run_behavior_conformance.py` on `conformance/out/observed-behavior.json`.

All supported scenarios run at four update step sizes.

`baseline.json` lists the core, engine and behaviour scenarios expected to pass. The run fails on a regression or on a pass that is not listed, so the list only grows. The last line reads `baseline: ok`.

The pack adapter refuses a scenario, rather than guessing, when an effect in the pack uses a field outside the core shape (an engine seam or a multi-controller feature), or when an `AttributeBased` magnitude is not constant for the whole scenario. The runtime itself drops nothing; these refusals live only in the scenario driver (`src/scenario/pack.ts`).

What the harness does not do: it does not run the official Python runners. It writes `conformance/out/observed-{core,behavior,engine}.json` for supported scenarios only, while the official runners' `--results` need every scenario.
