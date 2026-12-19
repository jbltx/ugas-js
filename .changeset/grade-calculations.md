---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] The grading API takes Execution Calculations: `GradeOptions.calculations` registers them by `CalculatorClass`, so a pack effect may have `Executions` wherever the run reaches it (an applied effect, a startup effect, an ability's cost, cooldown and task effects, a region's effects). An effect naming a calculation not given still grades as `unsupported` (`not-implemented`), and a region's application now keeps that code instead of a `runtime-error`. `replay.options.calculations` records the names given, sorted.
