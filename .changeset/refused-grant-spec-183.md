---
'@ugas/runtime': minor
---

[Changed] A refused grant no longer stops the controller, as [jbltx/ugas#183](https://github.com/jbltx/ugas/pull/183) states.

- **Controller.** `controllerFromConfig` and `createWorld` create the controller without the ability. An extension task, a cost or cooldown of the wrong kind, an unreadable ability or an unknown ability name are refusals.
- **`grantAbility`.** It returns `null` for a refused grant and changes nothing. `refusedGrants()` lists `{ ability, code, reason }` in grant order. `tryActivateAbility(null)` fails the `Granted` check.
- **Snapshot.** Each instance has `refusedAbilities`, with the same shape.
- **Grading.** `GradeResult.refusedGrants` lists `{ controller, ability, code, reason }`, empty when none. A scenario that activates a refused ability is `unsupported` for `not-implemented` and `error` for `data-refused`.
