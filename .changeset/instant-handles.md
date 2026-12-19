---
"@ugas/runtime": patch
---

[Changed] An Instant effect application returns a handle and takes the next number of the controller's handle sequence (§9.1, §9.9), and its `applied` event carries it. Handle numbers after an Instant are higher than before. The handle names no instance: `removeEffect` on it removes nothing and returns `false`.
