---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Changed] The pin moves to `@ugas/spec` 1.0.0-draft.33. Game data can now write an ability's `effects` list in place of its apply tasks, leave out an effect's `durationPolicy` (`HasDuration` with a `duration`, else `Instant`), write a number `period` (a `period` with neither `duration` nor `durationPolicy` is refused), and use the short `kind` values `Effect`, `Ability` and `Controller`. Each is read as its long form, and data written in the long form loads and plays as before.
