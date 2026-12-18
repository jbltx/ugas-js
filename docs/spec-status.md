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
