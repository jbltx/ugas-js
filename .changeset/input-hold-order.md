---
"@ugas/runtime": patch
---

[Changed] A hold (`HoldThreshold`, §11.10) is ordered like a wait that began at its press (§10.7): at its instant it completes after the waits that began before the press and before those that began after, two holds complete in press order, and holds started by one input call follow the Action order (set `Priority`, then `Name`, then binding order). Before, a hold ran before every wait due at its instant. A hold due at a tick now completes after that tick's regions, and an input call at its instant comes first. A hold binding held when its set becomes active starts no hold until its input is released and pressed again (§11.10 rule 5); before, the hold started at the set change. `ControllerGroup.advanceUntil(t, waitsBefore)` and `nextOrder()` are the seam the world uses for this.
