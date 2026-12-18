---
"@ugas/runtime": minor
---

[Added] The scenario driver plays scenes, regions and movement from the spec's main branch: `world.scene` with `world.configurations`, `pack.scene`, `move` and `evaluate: "regions"` timeline entries, the `scene` check, and `position`, `regions`, `moved`, `entered` and `left` in run traces. `createWorld` takes an options object (`scene`, `group`, `onRegion`), and a world has `instanceIds`, `evaluateRegions()` and `regionsOf(id)`. A scene with an authoring error throws a `SceneRefusedError` before any controller is created (§18.2 rule 11), and a region `Filter` key other than `RequireTags` or `ExcludeTags` refuses the scene.
