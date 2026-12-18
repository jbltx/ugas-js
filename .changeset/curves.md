---
"@ugas/runtime": minor
---

[Added] Curves and levels (§9.4.2, §9.6, §9.9). A `ScalableFloat` magnitude with a `Curve`, on a modifier or a `Duration`, is `Curve(Level)` or `Value × Curve(Level)`. Curves are given to a `ControllerGroup` or a controller (`curves`); a curve with points out of order, and every curve of a repeated name, is listed by `refusedCurves()`, and a magnitude naming an unknown or refused curve fails its application. `applyEffect` takes a `level` (default 1); an ability's cost, cooldown and task effects use the grant level, and a configuration's startup effect its `Level`. A `RunInMerge` re-application takes the latest level. The scenario driver reads `world.curves` and a timeline `level`.
