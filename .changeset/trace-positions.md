---
"@ugas/runtime": patch
---

[Changed] A run trace state has `position` whenever its controller has an anchor, in every scenario, not only in a scene scenario (spec jbltx/ugas#201). The traces of scenarios with anchored `pack.controllers` now carry it; a controller without an anchor still has no `position` key.
