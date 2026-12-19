---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] The browser hook runs `save`, `load` (with `elapsed`) and `destroy` playtest steps: `window.ugas.save()`, `load(data, { elapsed? })` and `destroy(id)`, with the headless host's meaning. After a load each body moves to its loaded pose at rest, and bodies are created or removed for instances that exist again or no longer exist; after a destroy the instance's body goes. Physics state (velocities, contacts) is not saved. `ViewerPort` gains `save()`, `load(data, options?)` and `destroy(id)`, and `world.load(data, { elapsed })` advances the save by offline time first (§14.5).
