---
"@ugas/runtime": minor
---

[Added] Controller checkpoints: `captureState()` and `restoreState(checkpoint, { at, keepOrder })` save and restore one controller's whole gameplay state as plain JSON (§13.8.3). Also the speculation hooks a prediction client needs: `speculation`, `applyToOther`, and `authoritativeOnly` from an effect's `EffectTags` (§13.7, §13.8.4).
