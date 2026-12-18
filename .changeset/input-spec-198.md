---
"@ugas/runtime": minor
---

[Changed] Input follows the §11 rewrite of the spec (jbltx/ugas#198): `HoldThreshold` bindings turn on at their exact hold instant instead of being refused, a hidden binding stays off until its own input is released (other bindings of the action still work), a set's `MaxBufferSize` drops that set's oldest buffered entry, modifiers apply to `Axis1D` bindings, and `RadialScaling` on one component clamps to ±`MaxRadius`.
