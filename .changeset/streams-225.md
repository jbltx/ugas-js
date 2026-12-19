---
"@ugas/runtime": minor
---

[Added] Random streams on their holders (§9.5 rule 3, §13.8.3, §13.8.6, jbltx/ugas#224, jbltx/ugas#225). A controller checkpoint now carries the activation stream of each active attempt (`AttemptState.stream`) and the effect stream of each instance that holds one (`EffectInstanceState.stream`) as `{ profile, state, increment, draws }`; a checkpoint without them still restores. `PredictionClient` gives each predicted attempt its activation stream at Commit, and installing an update's State replaces the client's positions for the holders it lists; a holder whose stream State leaves out has none. `ApplyOptions.stream` gives an instance its effect stream, `ControllerOptions.onExecution` hands it to the host at each execution (an instance without one runs no calculation), and `GameplayController.attemptStream` and `effectStream` read them. The reserved, never-written `ControllerCheckpoint.rng` is removed: streams are on their holders.
