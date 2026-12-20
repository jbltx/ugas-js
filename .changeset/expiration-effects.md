---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] `ExpirationEffects` on a `HasDuration` effect (§9.2 "Expiration effects"): when an instance expires, never when it is removed, its listed effects are applied to the target in order, in the same operation, with the instance's level, instigator and source ability; a client's simulated step applies none (§13.7); an instance an expiry applied that expires at that same instant applies none of its list, so a chain makes at most one link in an instant. An unknown entry applies nothing and is listed in `refusedExpirationEffects()`. `advanceSnapshot` and `advanceWorldSave` list these applications in a new `expirations` field (`MissedExpiration`, §14.5; its `Effects` hold only the names the game has) and make none. The scenario driver reads the field inline and from packs, and a `missed` check's `expirations`.
[Changed] The results of `advanceSnapshot` and `advanceWorldSave` have a new `expirations` field next to `missed`, which is unchanged: a caller that compares the whole result object for equality sees the extra field.
