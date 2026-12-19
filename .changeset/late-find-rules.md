---
"@ugas/runtime": minor
"@ugas/viewer": patch
---

[Changed] A non-predictable calculation a `PredictionClient` finds at a request's first prediction is reported as `predict` (when the controller changed) then `unwind`, an `AuthoritativeOnly` effect is no find (its seed is still drawn), and an instance State gives a predicting client runs none of its calculations when one is `Predictable: false` (§9.5 rule 4, §13.8.6). A find in an activation that is not in the journal (an incorporated Base, an attempt the authority started), also while speculation is discarded, no longer throws: the attempt stops where it is, and however it ends later its cleanup tasks never run on the client (§13.4 rule 5). Every request unwound for a late find is reported `unwind`, in a step, a cancel and a replay too. [Fixed] Only the request whose activation found is unwound, also when another request's first prediction set it off. The cues of other speculation in a step or a cancel that finds late are delivered once instead of lost. A `not-implemented` find puts the whole call back, update included.
