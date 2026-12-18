---
"@ugas/runtime": patch
---

[Fixed] An application whose live magnitude would close a dependency cycle is rejected (§9.1 test 4) instead of throwing, and a `RunInMerge` re-application that would close one is rejected too and leaves the instance as it was, instead of recursing until the stack overflows. A queued `RunInSequence` instance's live dependencies count from the moment it is queued.
