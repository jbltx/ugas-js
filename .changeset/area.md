---
"@ugas/runtime": minor
---

[Added] An effect's `Area` (§17.3): `applyEffect` resolves its targets with one query at application, from `ApplyOptions.worldOrigin`, else the anchor of the GC applied to, else the instigator's, and applies the effect to each in distance then creation order, cut to `MaxTargets`, each as an ordinary application with its own handle, seed and events. The result lists them in `targets`; with no origin it is rejected. `Radius` may be a number, a curve or `AttributeBased`, read once. A `Cone` faces the instigator's orientation, `ControllerOptions.orientation` (a placement's `Rotation` in a world), +Z forward; `overlapCone` and `forwardOf` are exported. An ability whose `Cost` or `Cooldown` has an `Area` is not granted (`not-implemented`). The scenario driver keeps a pack effect's `Area`.
