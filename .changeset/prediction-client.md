---
"@ugas/runtime": minor
---

[Added] `PredictionClient`: network prediction for the owning client of one controller (§13.4, §13.5, §13.8). It predicts the requests it sends, journals each frame, discards speculation past its window, and on an authoritative update installs the checkpoint and replays the journal on top. Its refusals are `UgasError`s with a new `PredictionErrorCode`.
