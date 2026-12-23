---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] The runtime reads the draft.35 short forms of `@ugas/spec` 1.0.0-draft.35: an effect's `duration` group (`{policy, seconds}`), a period's `seconds`, qualified `Set.Attribute` names, a root `description` and a tag registry `name`. `loadGame` holds every document in its long form, written out by the spec's own `longForm`; saves, snapshots and reports keep bare attribute names.

`loadGame` (and `validate`) refuses a document whose `$schema` names a version newer than the `@ugas/spec` the runtime ships with, with an issue that names both versions and says to upgrade `@ugas/runtime`.
