# Spec status

Which `@ugas/spec` version is pinned, what of it the runtime follows, and what it does not implement yet.

## Spec status

The pin is `@ugas/spec` `1.0.0-draft.22`. Nothing is vendored: the conformance corpora and the arena example come from the installed package. `games/arena/entities/` is a copy of the package's arena example files, unchanged, with its `DamageByLevel` curve.

## Released and not implemented yet

- `Area` on an effect is still refused.
- §9.5 rule 4: a calculation with `Predictable: false` that the check before the speculative commit does not find (one reached otherwise than through the node's Cost, Cooldown or apply tasks) throws `not-implemented` under a `PredictionClient`; the request is unwound, not sent on as an unpredicted one.

## Followed and released

- Execution Calculations and their streams (§9.5, §9.5.1, §14.3.6, §15.5, §18.6): calculations a host registers by `CalculatorClass`, the controller stream of each GC, activation streams derived at Commit, and the effect stream the applier draws before the §9.1 tests. The order inside one execution (every calculation runs before anything is written; the `Modifiers`, then the results; a result is written as an Instant modifier) follows a maintainer decision that is not text yet. The scenario driver reads `world.seed` and inline `Roll` calculations as the maintainers described series D, before its PR. See [runtime-notes.md](runtime-notes.md).
- Abilities granted by an effect (§8.1, §8.3, §8.6, §9.8, §14): grants while an instance runs, grant handles and grant order, `removeAbility`, `tryActivateAbilityByName`, `GrantHandles` in saves. See [runtime-notes.md](runtime-notes.md#effect-grants).
- A request names the grant it activates by its handle (§8.8.1): `grant` on `startAsyncActivation` and on a prediction `RequestNode`. Naming only the ability is a convenience resolved to a handle before the request exists.
- [jbltx/ugas#246](https://github.com/jbltx/ugas/pull/246) (§9.8 rule 1, §8.8.1), followed, unreleased: notifications of an application come after the whole application; a request always carries a grant handle, and a by-name activation with no grant fails Granted locally and sends nothing.
- Destroying a GC (§4.3, §4.5, §8.6), a supplied target that no longer exists (§10), and the offline advance of a save (§14.5), with records that start or expire in the gap and the kept `SourceLastValues` a load and an advance require (§14.3.2, §14.4.1). See [runtime-notes.md](runtime-notes.md#destruction) and [persistence.md](persistence.md).
- Effect grants under prediction (§13.7, §13.8): a predicted application makes no grant, a predicted removal removes grants and cancels their attempts inside the speculation, and an installed State brings the grants each instance holds.

These were followed on spec `main` before draft.18 to draft.22 shipped them.

- [jbltx/ugas#175](https://github.com/jbltx/ugas/pull/175) (§8.3, §8.4, §8.6, §10.7, §10.8): block and cancel tags act on other grants only, a cancel reaches every attempt in activation order, a bad cost or cooldown is refused at grant, a `WaitAny` child can wait and the first to complete at once stops the rest, `WaitDelay` 0 is no wait.
- [jbltx/ugas#177](https://github.com/jbltx/ugas/pull/177) (§17.2): the GC identifier is creation order.
- [jbltx/ugas#179](https://github.com/jbltx/ugas/pull/179) (§11.10): input and tick time. Chords, `WhileHeld` on the press, set changes under a held input, and the equal-priority rule.
- [jbltx/ugas#181](https://github.com/jbltx/ugas/pull/181), [jbltx/ugas#201](https://github.com/jbltx/ugas/pull/201): the run trace. `GradeResult.trace` follows `conformance/core/trace.schema.json` of the package, and `pnpm conformance --traces <dir>` writes `<dir>/core/<id>.trace.json` and `<dir>/engine/<id>.trace.json` for the spec runner's `--traces`. A state has `position` whenever its controller has an anchor.
- [jbltx/ugas#183](https://github.com/jbltx/ugas/pull/183) (§4.3): a refused grant does not stop the controller. The ability is left out and reported.
- [jbltx/ugas#184](https://github.com/jbltx/ugas/pull/184), [jbltx/ugas#185](https://github.com/jbltx/ugas/pull/185) (§9.4.2, §9.6, §9.9): curves and levels. A `ScalableFloat` `Curve` is read on a modifier and on `Duration` at the application's level. Bad curves are refused and listed by `refusedCurves()`. `curve` entities of a game are the curves of its controllers: `createWorld`, `controllerFromConfig` without a group, and pack scenarios read them. Levels come from every source §9.9 lists. The scenario driver reads `world.curves` and a timeline `level`, and the grading API grades them.
- [jbltx/ugas#190](https://github.com/jbltx/ugas/pull/190) (§9.6, §9.4.2): a `RunInMerge` re-application evaluates every magnitude again.
- [jbltx/ugas#194](https://github.com/jbltx/ugas/pull/194) (§9.1, §9.4.2, §9.6): an application or a merge that would close a dependency cycle fails and changes nothing.
- [jbltx/ugas#196](https://github.com/jbltx/ugas/pull/196) (§17.4, §18): scenes, regions and movement in the scenario format. The scenario driver loads `world.scene` and `pack.scene` through `createWorld`, plays `move` and `evaluate: "regions"`, and observes a `scene` check. A region `Filter` with a key other than `RequireTags` or `ExcludeTags` refuses the scene. A refused scene has no trace.
- [jbltx/ugas#200](https://github.com/jbltx/ugas/pull/200) (§12.3, §12.4): cue notifications and the `CueContext`, with the instigator and the instance's `level`.
- [jbltx/ugas#203](https://github.com/jbltx/ugas/pull/203), [jbltx/ugas#204](https://github.com/jbltx/ugas/pull/204) (§11.5, §11.7, §11.10): input order, buffer sets and input mappings. A repeated `ActionSet` and `Platform` pair is refused with all its mappings.
- [jbltx/ugas#189](https://github.com/jbltx/ugas/pull/189) (§1.3): YAML portability. `loadGame` reports a plain scalar that reads differently under YAML 1.1 and 1.2.
- [jbltx/ugas#198](https://github.com/jbltx/ugas/pull/198), [jbltx/ugas#218](https://github.com/jbltx/ugas/pull/218), [jbltx/ugas#219](https://github.com/jbltx/ugas/pull/219) (§11.2, §11.5, §11.6, §11.10): bindings, modifiers on vectors, taps, composites, the `Custom` response curve and one value per Action. `MultiplierZ` is read from game files. Still refused: `Custom` modifiers.
- [jbltx/ugas#220](https://github.com/jbltx/ugas/pull/220), [jbltx/ugas#222](https://github.com/jbltx/ugas/pull/222), [jbltx/ugas#228](https://github.com/jbltx/ugas/pull/228) (§11.4, §11.8, §11.9, §11.10): remapping per local player with a `RemapResult`, a player that changes GC, several local players, and the component count of an input outside the catalogue, which the host declares with the `inputComponents` world option.
- [jbltx/ugas#199](https://github.com/jbltx/ugas/pull/199), [jbltx/ugas#202](https://github.com/jbltx/ugas/pull/202) (§8.8, §13.4, §13.8): prediction text, client cancel and replay checks. Looping cues after a rollback follow the net count, and a replay sends no `Execute`.
- [jbltx/ugas#205](https://github.com/jbltx/ugas/pull/205), [jbltx/ugas#221](https://github.com/jbltx/ugas/pull/221), [jbltx/ugas#224](https://github.com/jbltx/ugas/pull/224), [jbltx/ugas#225](https://github.com/jbltx/ugas/pull/225) (§9.5, §9.5.1, §13.8.3, §13.8.6): random draws under prediction, derived seeds, and stream positions as plain data on their holders, in checkpoints and installed State.
- Effect handles (§9.1, §9.9), decided after [jbltx/ugas#230](https://github.com/jbltx/ugas/pull/230) and now in the §9.9 text: every successful application takes the next effect handle, Instant included. A merge takes none and returns the handle it merged into.
- The startup effects rename (§4.6, §18.2). A controller's startup effects are `StartupEffects`, entries `{EffectClass, Level?}`; the old `ActiveEffects` key is refused. A placement's `StartupEffects` entries are `{EffectClass, Level?}` objects, applied at `Level` (1 when absent). The core format's `configuration.startup_effects` replaces `active_effects`.
- State persistence (§14): a controller's `GCSnapshot` and a world save, with the six refusals of §14.4.1. A load validates the document against the package's `gc_snapshot.json` or `world_save.json`. Series S passes, and the grading API grades it. See [persistence.md](persistence.md).
- Player control after a world load (§14.6, §11.9) follows a maintainer decision that is not text yet: each placement in the world with a `PlayerIndex` is the GC that player controls, and the load is a change of GC for every player.
- Generated effects take no handle (§9.9, §9.7). The `OwnedTags`, `StartupTags`, `ActivationOwnedTags` and region `GrantedTags` effects take handles below zero, one sequence per controller, so authored applications get the numbers the text gives them.
