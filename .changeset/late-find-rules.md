---
"@ugas/runtime": minor
"@ugas/viewer": patch
---

[Changed] A non-predictable calculation a `PredictionClient` finds at a request's first prediction is reported as `predict` (when the controller changed) then `unwind`, an `AuthoritativeOnly` effect is no find (its seed is still drawn), and an instance State gives a predicting client runs none of its calculations when one is `Predictable: false` (§9.5 rule 4, §13.8.6). A find in an activation that is not in the journal (an incorporated Base, an attempt the authority started) no longer throws: the attempt stops where it is (§13.4 rule 5). [Fixed] The cues of other speculation in a step that finds late are delivered once instead of lost.
