---
"@ugas/runtime": patch
---

[Added] The scenario driver plays world saves (conformance/core README, "World saves"): in a scene scenario a `save` is a world save, a `restore` puts the world back, a `load` takes a written world save and an `advance` advances one as a whole, with each `missed` entry naming its `owner`; with several controllers and no scene a `save` with `controller` captures that controller alone, and its `restore` replaces it in place. Scenario time never jumps across a world load: `events`, `executions` and trace times stay on it, by identity across the GCs an id held. A `saved` check of a world save compares `time`, `instances`, `order`, `copies` and `capture_timestamp`, or one instance's snapshot with `regions`. [Changed] Every controller of an inline scene world saves one Attribute Set named `attributes`, whatever its configuration.
