---
"@ugas/runtime": minor
---

[Added] The scenario driver plays the ability parts of the engine format on spec main (E37 to E52): abilities written inline in `world.abilities`, read as ability entities so the runtime refuses what it must (a `Cost` that is not `Instant` makes no grant); an `activate` entry by name or by `handle` in such a world; the `trigger` entry, which attempts every grant bound to the Input Action in grant order; the `ungrant` entry, `RemoveAbility` on a grant an instance holds, and the `ungrant` check (`removed`). An `active` check is false when the controller holds no grant of the ability. New fields on `CoreScenario` (`world.abilities`, `trigger`, `ungrant`), the `ungrant` expectation and `CoreObservation.removed`. [Fixed] A run trace no longer has events for the generated effect of an ability's owned tags, and lists a grant a region's instance holds without `held_by`.
