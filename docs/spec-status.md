# Spec status

Which `@ugas/spec` version is pinned and which unreleased spec changes the runtime already follows.

## Spec status

The pin is `@ugas/spec` `1.0.0-draft.17`. Nothing is vendored: the conformance corpora and the arena example come from the installed package. `games/arena/entities/` is a copy of the package's arena example files, unchanged.

Followed, merged on spec `main`, not released yet:

- [jbltx/ugas#175](https://github.com/jbltx/ugas/pull/175): block and cancel tags act on other grants only, a cancel reaches every attempt in activation order, a bad cost or cooldown is refused at grant, a `WaitAny` child can wait and the first to complete at once stops the rest, `WaitDelay` 0 is no wait.
- [jbltx/ugas#177](https://github.com/jbltx/ugas/pull/177): the GC identifier is creation order. No change was needed: its scenario `E08` passes when run from spec `main`.
- [jbltx/ugas#179](https://github.com/jbltx/ugas/pull/179): input and tick time (§11.10). Chords, `WhileHeld` on the press, set changes under a held input, and the equal-priority rule.
- [jbltx/ugas#181](https://github.com/jbltx/ugas/pull/181): the run trace. `GradeResult.trace` follows `conformance/core/trace.schema.json` from spec `main`, and `pnpm conformance --traces <dir>` writes `<dir>/core/<id>.trace.json` and `<dir>/engine/<id>.trace.json` for the spec runner's `--traces`. The tests use a copy of the schema until the package ships it.
- [jbltx/ugas#183](https://github.com/jbltx/ugas/pull/183): a refused grant does not stop the controller (§4.3). The ability is left out and reported.
- [jbltx/ugas#184](https://github.com/jbltx/ugas/pull/184), [jbltx/ugas#185](https://github.com/jbltx/ugas/pull/185): curves and levels (§9.4.2, §9.6, §9.9). The runtime core reads a `ScalableFloat` `Curve` on a modifier and on `Duration` at the application's level, refuses bad curves with `refusedCurves()`, and carries levels from every source §9.9 lists. The scenario driver reads `world.curves` and a timeline `level`. Series M and `X22` of spec `main` pass, with traces equal to the reference's; the tests play copies of them (`packages/runtime/test/fixtures/spec-main/`). Waiting for the pin bump: `curve` entities in game files, series M in the conformance baseline, the arena example's curve, and grading a scenario with curves (the grading API validates scenarios against the pinned `format.schema.json`).
- [jbltx/ugas#190](https://github.com/jbltx/ugas/pull/190): a `RunInMerge` re-application evaluates every magnitude again (§9.6, §9.4.2): a `Snapshot` magnitude is captured again from the latest application, a live one follows its source. Scenario `E12` passes (Armor 10, 30, 40, one instance ending at 14); the tests play copies of `E09` to `E12` and `X23`.
- [jbltx/ugas#194](https://github.com/jbltx/ugas/pull/194): an application or a `RunInMerge` re-application whose live magnitudes would close a dependency cycle fails (§9.1 test 4, §9.4.2, §9.6), instead of throwing; a failed merge leaves the instance as it was. A queued `RunInSequence` instance's live dependencies count from the moment it is queued. Scenarios `E15` and `E16` pass; the tests play copies of them.
- [jbltx/ugas#189](https://github.com/jbltx/ugas/pull/189): YAML portability (§1.3, "Data Formats"). `loadGame` reports a plain scalar that reads differently under YAML 1.1 and 1.2 as an issue, following the spec's `scripts/check_yaml_portability.py`. No file of the pinned package or of `games/*/entities` trips it.
