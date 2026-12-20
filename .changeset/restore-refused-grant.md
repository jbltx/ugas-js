---
"@ugas/runtime": patch
"@ugas/viewer": patch
---

[Changed] A load now refuses a `GrantedAbilities` entry whose ability the runtime refuses to grant, including one the data has but the runtime cannot read, with `content-mismatch` (§14.4.1). An ability no data defines is still `unknown-reference`.
