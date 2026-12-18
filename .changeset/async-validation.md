---
"@ugas/runtime": minor
---

[Added] Asynchronous activation validation (§8.8 Path A) on `GameplayController`: `startAsyncActivation`, `resolveAsyncValidation`, `cancelAttempt`, `ungrantAbilities`, `attempts()` and `attemptEvents`. A pending attempt consumes nothing, blocks its single-instance grant, and commits only on an ok result before its deadline with every requirement rechecked. Timeouts (`timeoutMs`, default `asyncValidation.defaultTimeoutMs` 5000) are milliseconds of real time on a monotonic clock the host drives (`ControllerGroup.monotonicMs`, `advanceMonotonic`, `deliverTimeouts`, option `monotonicClock`), never gameplay time; by default `advance(dt)` moves it by dt × 1000 ms. Attempt IDs are bounded and a reused ID with another payload throws. Error codes `invalid-timeout`, `request-identity-reused` and `request-budget-exhausted` and `time-backwards` join `RuntimeErrorCode`. The behaviour conformance fixtures of series A now pass.
