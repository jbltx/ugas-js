---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] The runtime reads the two aliases of `@ugas/spec` 1.0.0-draft.36: a root `id` is another spelling of the root `name` (§1.3), and an attribute's `default`, `base` or `initial` is another spelling of `defaultBaseValue`. Each reads the same as its long form. A core scenario's world effects also take `id`.
