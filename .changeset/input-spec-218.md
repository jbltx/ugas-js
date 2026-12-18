---
"@ugas/runtime": minor
---

[Changed] Input follows the new §11 text (spec #218). A `DeadZone` now rescales between `InnerThreshold` and `OuterThreshold` (0 at or below the inner, full at or above the outer), on one component too: a behaviour change for existing dead zones. `OnDoubleTap` is implemented, per player, with inclusive `TapThreshold` and `DoubleTapWindow`. `ResponseCurve` acts on a vector's length and `SCurve` is `u²(3 − 2u)`; `Clamp` and `TriggerThreshold` act per component, and `TriggerThreshold` gives the sign. A `Radial` dead zone works on Axis3D, `Sensitivity` reads `MultiplierZ`, and `AxisSwizzle` reads letters as sources, refusing a string outside the eight valid ones as `data-refused`. An Axis3D composite takes `Forward` and `Backward`; on Axis2D they are `data-refused`. `setRawInput` and a playtest `set` take a vector input such as `Gamepad.LeftStick` as `[x, y]` in one call.
