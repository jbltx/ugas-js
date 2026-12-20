---
"@ugas/runtime": patch
"@ugas/viewer": patch
---

[Changed] A load accepts an effect record whose `SourceAbility` names an ability the data defines and the runtime cannot read: the instance keeps the name (§14.3.2, §14.4.1). It was refused as `unknown-reference`. A name no data defines is still refused.
