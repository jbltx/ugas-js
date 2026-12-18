---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] Gameplay Cues (§12). An effect's `GameplayCues` fire `Execute` on an Instant application and on each periodic execution, and `Add`/`Remove` when the count of active effects carrying the tag on a controller goes 0 → 1 / 1 → 0. Cues are plain data and never change gameplay: `ControllerGroup.drainCues()`, `world.drainCues()`, `snapshot.cues` for the last tick, and in a playtest observation the cues since the previous one. The viewer shows each cue on its instance with a ring coloured by its tag and lists the last few in the HUD; `window.ugas.drainCues()` returns them.
