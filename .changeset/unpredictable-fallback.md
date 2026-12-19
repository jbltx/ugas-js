---
"@ugas/runtime": minor
---

[Changed] A calculation with `Predictable: false` that a `PredictionClient` finds only once the request is speculating (an ability it cannot read by name, a dependent node's, an effect the host applies from `onApply`) no longer throws `not-implemented`: the request's speculation is unwound, with its frame action count and ordering keys, and the request is sent to the authority unpredicted, as if the check before the speculative commit had found it (§9.5 rule 4, §13.4). Found once the request stands (a task in a step, one a cancellation sets off, a replay), the request leaves the journal, is not sent again, and the speculation is rebuilt from the last installed checkpoint. An application no predicted request makes still throws `not-implemented`.
