---
"@ugas/runtime": minor
---

[Changed] Prediction follows the merged §13.4, §13.8 and §8.8 text. `PredictionUpdate.included` is renamed `includedBases`, after the spec's `IncludedBases`, and its docs now say that a Base with an outcome is incorporated without being listed and that `resolvedThrough` counts Bases. The window, request and journal behaviour is unchanged, because it already matched the merged text.
