---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] The runtime reads the two aliases of `@ugas/spec` 1.0.0-draft.36: a root `id` is another spelling of the root `name` (§1.3), and an attribute's `default`, `base` or `initial` is another spelling of `defaultBaseValue`. Each reads the same as its long form. A core scenario's world effects also take `id`.

[Added] The runtime reads the draft.36 shapes: an attribute set's `attributes` as a mapping keyed by attribute name (§6.5), a controller's `attributeSets` entry with `set` and `initial` (§4.6), and a tag entry with `name` in place of `tag` (§7). Each reads the same as its long form.

[Added] The runtime reads a modifier's `op`, another spelling of `operation`, and an operation written with a lower-case first letter (`add`, `addPost`, `multiply`, `override`) (§9.4). Each reads the same as its long form; a core scenario's world effects take them too, and a document at an older `$schema` with `op: multiply` still gets the Multiply note.
[Added] A saved effect record may carry `customMagnitudes` (spec PR 337); the runtime accepts and ignores it, since it refuses `CustomCalculation` magnitudes.
