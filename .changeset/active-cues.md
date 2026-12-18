---
"@ugas/runtime": minor
---

[Added] `GameplayController.activeCues()`, `world.activeCues()` and `ViewerPort.activeCues()` read the looping cues that are on (§12.4 `GetActiveCues`): each an `Add` cue at the current time with the context of the first-activated running instance and its count, in the order those instances became active, so a host can start them from restored state. [Fixed] A prediction that is unwound partway no longer leaves its cues in the group's cue log. [Changed] A request whose seed is missing or not a valid unsigned 64-bit decimal is not predicted; it goes to the authority.
