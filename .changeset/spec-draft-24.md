---
"@ugas/runtime": minor
---

[Changed] The runtime follows `@ugas/spec` `1.0.0-draft.24`. The grading API grades the engine scenarios `E62` to `E101`: a `seed` per controller, per configuration and on an `activate` entry, world saves in scene scenarios (`save`, `restore`, `load` and `advance` of a world, `missed` entries with `owner`), and the snapshot of one controller among several. All 202 core scenarios, all 101 engine scenarios and all 107 behaviour fixtures pass.
