---
"@ugas/runtime": minor
---

[Added] The scenario driver plays offline advances (§14.5): the `advance` timeline entry (`by`, `as`, optional `timestamp`) on a save, an earlier advance or a written document, the `advance` and `missed` checks, `copies`, `activation_order`, `capture_timestamp` and `last_handles` in a `saved` check, and `advanced` and `refused` trace events. New fields on `CoreScenario` and `CoreObservation`. [Changed] `advanceSnapshot` and `advanceWorldSave` with `elapsed` above 0 write `LastEffectHandle` and `LastGrantHandle` in every snapshot, as the document as given has or defaults them, so an expiry in the gap can no longer lead to a handle issued twice. A value of 0 stays absent.
