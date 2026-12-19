---
"@ugas/runtime": minor
"@ugas/viewer": patch
---

[Changed] An area application (§17.3) has its own result: `applyEffect` on an effect with an `Area` no longer returns `targets` and returns `{ outcome: 'area', handle: null }`, made or not, and the new `applyEffectInArea` returns `{ made, targets }`, each target with the handle its application returned. Each target's application gets the area application's origin as its world origin, also when it came from an anchor.
