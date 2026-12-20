---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] `OverflowPolicy` on an effect with `MaxInstances` (§9.6 "At the cap"): `Reject` (default), `RefreshDuration` (outcome `refreshed`, returns the oldest instance's handle) and `ReplaceOldest` (the new instance is made, then the oldest is removed, `ApplyResult.replaced`). The scenario driver reads it inline and checks the `refreshed` outcome and event.
