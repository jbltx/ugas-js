---
"@ugas/runtime": minor
---

[Added] Input buffering (§11.7), modifiers on Digital bindings (§11.6), binding `Priority` and `ConsumeInput` (§11.2, §11.5). A binding the runtime cannot honour (`HoldThreshold`, an unimplemented or unknown modifier) is left out without stopping the world, and listed in `refusedBindings()` on the `InputRouter` and `refusedBindings` in the snapshot.
