---
"@ugas/runtime": minor
---

[Added] The scenario driver plays the `destroy` timeline entry (§4.3): it destroys the named controller with the other entries of its instant, and the id stays usable afterwards, by checks that read its final state and by `apply` and `activate` entries, which are rejected. A run trace has a `destroyed` event after the cleanup's events, and keeps the destroyed controller in `states` with its final state. New optional `destroy` on `CoreScenario` timeline entries. [Fixed] A scene trace names the right controller in a region event after another controller left the group.
