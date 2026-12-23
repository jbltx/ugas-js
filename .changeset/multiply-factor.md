---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Changed] A `Multiply` magnitude is now the factor itself, as in `@ugas/spec` 1.0.0-draft.34. This is breaking in meaning: `1.5` is x1.5, `1` changes nothing, `0` gives 0. A channel that holds one modifier (a `Multiply` with no `channel` is its own) multiplies by its magnitude as written. A channel shared by two or more multiplies by `1 + Σ(f − 1)`. An Instant `Multiply` and a calculation's `Multiply` result multiply the Base Value by `f`. Convert host code by hand: an Execution Calculation that returns `operation: 'Multiply'`, a `CustomCalculation` or a `SetByCaller` value that feeds a `Multiply` must now give the old value + 1. `loadGame` adds a note for a document whose `$schema` names a version before 1.0.0-draft.34 and that holds a `Multiply`; the note names `ugas-migrate multiply`.
