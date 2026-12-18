# Runtime notes

What the runtime refuses, the choices it makes where the spec leaves room, and its known limits.

## What the runtime refuses

The runtime throws, naming the field, instead of ignoring what it cannot model (`src/gc/effects.ts`, `normalizeEffect`; `src/gc/from-config.ts`):

- effect fields `Executions`, `Area`, `GrantedAbilities`, and any unknown field;
- an ability normalised on its own (`normalizeAbility`) with an extension task type (§10.7), `AsyncValidation.Required` (§8.8), or an instantaneous core task as a `WaitAny` child (§10.7);
- an `OnTap` or `OnDoubleTap` action on a granted `InputID`, at world creation;
- magnitude types other than `ScalableFloat` and `AttributeBased` on a modifier, such as `SetByCaller` and `CustomCalculation`;
- a `ScalableFloat` with a `CurveInput` other than `Level`, or a field beyond `Value`, `Curve` and `CurveInput`; a `Period` that reads a `Curve` (§9.4.2);
- an `AttributeBased` `Period`;
- controller configuration errors: unknown attribute sets, an attribute declared by two sets, a missing set dependency (§6.4), an override of an attribute the set does not declare, a bad `ActiveEffects` entry;
- `AttributeOverrides` naming an attribute the controller does not register.

`EffectTags`, `GameplayCues` and `Metadata` are accepted and have no effect.

Curves are given to a `ControllerGroup` or a controller (`curves`). A curve whose points are not in strictly ascending `In`, and every curve of a repeated name, is refused without stopping the load; `refusedCurves()` lists it (§9.4.2).

A refused grant does not throw (§4.3). The controller is created without the ability, and activating it fails the `Granted` check. Refusals: an extension task type, `AsyncValidation.Required`, an instantaneous `WaitAny` child, a cooldown that is not durational or grants no `Cooldown.*` tag, a cost that is not `Instant`, a cost or cooldown effect that cannot be found, and an ability name the game does not define. `grantAbility` returns `null` for them. The refusal shows in `refusedGrants()` on the controller, in `refusedAbilities` in the snapshot, and in `refusedGrants` in a grading result. `pnpm validate` checks schemas and references only; it does not report refused grants.

Not errors, by rule (§9.1):

- A modifier on an attribute the target does not register is skipped. The rest of the effect applies.
- An application is rejected, with a `rejected` event and no change, when a magnitude's backing attribute is not registered, when a magnitude names a curve that is unknown or refused, or when a `HasDuration` effect's `Duration` does not evaluate to a finite value above zero.

## Runtime choices

Where the spec leaves room, the runtime does this:

- Same instant (§9.3 rule 7): two due times differ by at most 5e-11 absolutely or 1e-12 relatively (`TIME_RESOLUTION` in `src/gc/controller.ts`).
- Region evaluation (§17.4 rule 4): once at load and on every advance.
- A point on a region's surface is inside.
- Within one region evaluation, all applications run before all removals.
- Startup (§18.2): `AttributeOverrides` are applied as Base Values before the configuration's `ActiveEffects`.
- Everything evaluated at application (§9.4.2: a `Duration`, a `Snapshot` magnitude) is evaluated when the application is made. A queued `RunInSequence` instance keeps those values; only its clocks wait for it to start.
- Levels (§9.9): `applyEffect(effect, { level })`, 1 by default; an ability's cost, cooldown and task effects at the grant level; a configuration's `ActiveEffects` entry at its `Level`; scene `StartupEffects` and regions at 1. A level that is not an integer of at least 1 throws on `applyEffect` and refuses a grant.
- A `RunInMerge` re-application takes the latest level and evaluates its curve magnitudes again, in place (§9.6). An `AttributeBased` magnitude, `Snapshot` or live, keeps what it had.
- Commit tests cost and cooldown before applying either.
- At grant, only the cost and cooldown effects' `DurationPolicy` and `GrantedTags` are read. The rest of an effect is checked when it is first applied, so a cooldown with a `CustomCalculation` duration is granted and fails at its first Commit. A cost or cooldown effect that cannot be found refuses the grant.
- An ability name the game does not define, or a cost or cooldown effect that cannot be found, is a `data-refused` refusal (§4.3 does not name these cases).
- A refused grant is listed each time it is attempted.
- Input (§11.10 rule 5): an action latched off by a set change stays off until all its bindings are off. A set change is seen before each input call and at the end of each tick's input.
- Asynchronous activation (§8.8 Path A) is an API, not data: `startAsyncActivation({ attemptId, ability, timeoutMs? })` runs the §8.3 checks and enters `PendingConfirmation` with a deadline of `monotonicMs` + `timeoutMs` on the group's monotonic clock; `resolveAsyncValidation(id, ok)` rechecks every requirement and commits (§8.4) or rejects; `cancelAttempt(id)`; `ungrantAbilities(handles)` retires attempts in start order; `attempts()` and `attemptEvents` read the state. A request names the ability, not a grant: the first current grant of it. Defaults: `asyncValidation.defaultTimeoutMs` 5000 and `maxAttemptIds` 64; every new ID counts for the controller's lifetime. Errors are `UgasError`s coded `invalid-timeout`, `request-identity-reused`, `request-budget-exhausted`. A timeout is real time in milliseconds on a monotonic clock the host supplies (`ControllerGroup.monotonicMs`), never gameplay time: the runtime reads no wall clock. By default (`monotonicClock: 'advance'`) moving gameplay time moves it by dt × 1000 ms, and each flush delivers the due timeouts after the tick-time events of the call. With `new ControllerGroup({ monotonicClock: 'host' })` only `group.advanceMonotonic(ms, { deliver? })` moves it, so pause, time scale and step size do not affect timeouts; `deliver: false` moves the clock without delivering yet, and `deliverTimeouts()` delivers. Due timeouts are delivered in deadline order, then in the order their attempts became pending. A result at or after the deadline fails even before its timeout is delivered. A backwards move throws `time-backwards`. `normalizeAbility` still refuses `AsyncValidation.Required`: abilities from data activate synchronously.
- Generated effects have names in angle brackets, which no entity can use: `<OwnedTags>`, `<StartupTags>`, `<Region NAME GrantedTags>`.

## Known limits

- Scene `Extends` is ignored.
- Placements with `Enabled: false` are skipped.
- `curve` entities in game files are not loaded yet: the pinned `@ugas/spec` does not know them. A `Game` gives no curves to its controllers, so `GradeResult` and the snapshot have no curve refusals.
- Input buffering, modifiers on Digital actions, binding `Priority`, `ConsumeInput`, rebinding and more than one local player are not implemented.
- Input is routed once per tick. A tag change made between two ticks is seen before that tick's input calls, whatever the call order.
- The headless host has no gravity and no collisions.
- The mover is the only movement. Bodies pushed by the player keep sliding for a while; there is no damping.
- The viewer bundle is one large chunk (about 3.5 MB); Vite warns on build.
