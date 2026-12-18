---
"@ugas/runtime": minor
---

[Changed] `PredictionClient.cancel` now ends the predicted activation as §8.6 does: cleanup tasks run, owned tags and presentation go, cost and cooldown stay. The cancellation survives rollback, so a replay or an installed checkpoint that still holds the attempt active ends it again, and the record is retired once the watermark has passed the request and no installed checkpoint holds the attempt. Replay excludes the attempt being replayed from the conflicting-activation check, and neither a replay nor an installed checkpoint emits cues. `GameplayController.tryActivateAbility` takes an optional `{ attemptId }`, a checkpoint's active attempt keeps it as `attemptId`, `cancelAttempt` also ends an active attempt given that ID, and `predictedAttemptId(base, sub)` names a predicted node's attempt (jbltx/ugas#202).
