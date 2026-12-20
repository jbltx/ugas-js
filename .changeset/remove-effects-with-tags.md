---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] `RemoveEffectsWithTags` on an effect (§9.1 "Removal on application"): each successful application removes the target's instances of other effects whose `GrantedTags` or `EffectTags` match, after the application and in the same operation (`ApplyResult.removed`). A Cost or Cooldown that lists it refuses the grant (§8.3). The scenario driver reads it and `EffectTags` inline and from packs.
