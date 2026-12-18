---
"@ugas/runtime": minor
---

[Added] Random draws under prediction (§9.5.1, jbltx/ugas#205). Each node a `PredictionClient` applies owns the `DeterministicRng` of the request's `seed` and its Sub, started again each time the node is applied, so a replay draws the same words. The new `onApply` option hands the host each applied node and its stream, and `stream(base, sub)` returns it later. An unwound or declined prediction leaves no stream, a rollback or a discard drops them, and a cancelled node keeps its stream.
