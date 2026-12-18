---
"@ugas/runtime": minor
"@ugas/viewer": patch
---

[Changed] Gameplay Cues follow the merged §12.4 notification rules: every cue carries the instigator of the effect instance that caused it (`source`), also on a periodic execution, a queued instance's start and a `Remove`, and none for a region's application (`applyEffect(..., { source: null })`). A cue now also carries the instance's `level`. The viewer HUD shows the level. A controller checkpoint keeps each instance's instigator; an older checkpoint restores none.
