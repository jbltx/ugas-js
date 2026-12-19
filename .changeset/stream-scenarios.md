---
"@ugas/runtime": patch
---

[Added] The core scenario comparison reads random streams in saves: a `saved` check's `stream` (the controller stream) and an `effects` record's `Stream` (`State` and `Draws` compared exactly, `null` for none, left out asserts nothing). [Fixed] The scenario driver refuses as `scenario-invalid` a `Roll` whose `Min` is not below `Max`, `Executions` on a durational effect with no `Period`, and `world.seed` in a world with `controllers` or a `scene`.
