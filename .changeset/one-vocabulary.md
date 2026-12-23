---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Changed] The tolerated spellings (a root `id`; an attribute's `default`, `base` or `initial`; a modifier's `op` and a lower-case operation; an attribute set's `attributes` mapping; a controller entry's `set` and `initial`; a tag entry's `name`; a `duration` group; a period's `seconds`) still load, but each now gives a load note: `loadGame` rewrites them with the spec's `formatSpelling` before schema validation, so issues name the rewritten paths. Core scenarios C19, C20, F08 and P18 left the spec corpus (243 core).
