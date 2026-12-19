---
"@ugas/runtime": patch
---

[Added] The scenario driver reads a `seed` on each `world.controllers` entry, on each configuration of `world.configurations` (every placement of it gets that Seed), and on an `activate` entry, which starts the attempt with the activation stream of (Seed, 0) as a `PredictionKey` gives it. [Changed] A world with `controllers` or a `scene` takes no `world.seed`: with an effect that has `Executions`, each controller entry or configuration needs its own `seed`. A malformed `seed`, one on a `pack.controllers` entry, or one on a timeline entry other than `activate`, is scenario-invalid.
