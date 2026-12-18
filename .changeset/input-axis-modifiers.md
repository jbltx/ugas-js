---
"@ugas/runtime": minor
---

[Added] Axis2D and Axis3D bindings carry a vector and run their modifiers on it (§11.5, §11.6): per-component dead zones, inversion, scale, sensitivity and swizzle, a radial dead zone on Axis2D, `RadialScaling` and `Normalize` on the length. The mover reads the `Move` action's value after modifiers, from any binding. `OnTap` triggers at a release no later than `TapThreshold` after the press, and a world with an `OnTap` or `OnDoubleTap` grant no longer throws: `OnDoubleTap` bindings are refused as `not-implemented`, like axis modifiers the spec does not define on a vector. `InputRouter.vectorValue` and `vectorModifierStep` are new.
