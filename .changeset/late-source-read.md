---
"@ugas/runtime": minor
---

[Changed] Late `Source` reads (§9.4.2): a live `Source` magnitude and a `Source` magnitude evaluated at a periodic execution keep their Attribute's Current Value once the instigator no longer exists (destroyed at §4.3 step 2, replaced by a world load, absent at a restore), one value per Attribute per instance. `SourceLastValues` holds every Attribute such a read reads; the load ignores keys no read uses. The runtime has no `Executions`, so no `OnExecution` capture. [Changed] §9.3 rule 4: an application whose source is on another clock is rejected with no handle and changes nothing, instead of throwing. An activation whose target is on another clock is treated as one with a target that no longer exists: `Range` fails with a `MaxRange`, otherwise it commits and selects nothing.
