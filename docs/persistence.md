# Persistence

Saving and loading gameplay state (spec §14). A save is plain JSON. Load it into a world created from the same game data and continue: the later events are those of the run that never saved. The exceptions are listed under [Not saved](#not-saved).

## API

```ts
import { createWorld, captureController, restoreController, InvalidSavedStateError } from '@ugas/runtime';

const text = JSON.stringify(world.save());               // or world.save({ captureTimestamp })
const fresh = createWorld(world.game, world.sceneName);
fresh.load(JSON.parse(text));
```

- `world.save({ captureTimestamp? })` returns a `WorldSave` (§14.6). `captureTimestamp` is the host's clock reading; it is written only when given. The runtime reads no clock of its own.
- `world.load(data, { elapsed? })` replaces the world; with `elapsed`, the save is first advanced by that many seconds of offline time (§14.5, `advanceWorldSave`). The clock is set to the save's `Time`. A load evaluates no region and emits no event and no cue. Every instance is a new controller: take them again with `world.controller(id)`. `world.subscribeLoad(listener)` is called once when a load completes, never for a refused one. A host that shows looping cues drains the cues, then reads `world.activeCues()` (§12.4).
- `WorldOptions.actorId(gc)` names a GC the host keeps outside the world, for `InstigatorGC` (as `captureController`'s `actorId`).
- A world holds no scene from the completion of its scene's unload (§18.3) until an accepted world load. A world capture of it throws `capture-refused` and changes nothing; its GCs can be captured one by one. While an unload is only queued the scene is unchanged and a world capture works as usual; while an unload is being carried out a capture throws `capture-refused` and a restore or a world load throws `load-too-early`, as inside an operation. A world load into a world that holds no scene is an ordinary world load: the scene's regions and spawn points come back inside the call, and a refused load leaves the world holding no scene. A world load accepted while an unload is queued drops that unload.
- A world save writes an instance as a placement's entry (no `Controller` or `Team`) only when it is the instance of that placement, a detached one included; any other instance is written with its `Controller` and `Team`. A world load reads `Controller` first: an entry with one is created from it and its `Team`, also when the scene has a placement of its `InstanceId`, and that placement is then not instantiated.
- A restore or a world load requested while an operation is open, and a world load of a save of another scene the data has, throw a `UgasError` with code `load-too-early` and change nothing. It is not an `InvalidSavedStateError` and has no reason of §14.4.1: make the call again between operations, or in a world of that scene.
- `captureController(gc, { ownerActorId, attributeSets, captureTimestamp?, actorId?, regions? })` returns one controller's `GCSnapshot` (§14.2). `actorId` gives the identity of another controller, for `InstigatorGC`.
- `restoreController(gc, snapshot, { ownerActorId, attributeSets, actor?, regions? })` restores it at the controller's current time. The restored instances rank after every instance already active in the group, in record order (§14.3.5). `attributeSetsOf(game, controller)` gives the `attributeSets` of a configuration.
- Playtests: the `save` and `load` steps, and `ugas-play --save` / `--load` ([playtest.md](playtest.md)).

### Capture

- A capture closes the instant first: events due at the current time are processed (§14.2).
- A capture while an operation is open throws `capture-refused` and changes nothing. That is inside a callback during an application, an execution, a removal or an expiry, inside a wait's continuation, or between a `RunInSequence` instance's end and its successor's start. Capture between calls.
- An active ability is saved as if cancelled at the capture (§14.2). The save has no attempt, no `ActivationOwnedTags` effect, and no instance of an effect that a later `RemoveEffectFromOwner` task names. The live world is not changed and nothing is emitted. A world save applies it to the whole world at once: every derived copy (`CurrentValue`, `SourceLastValues`) is of that state, also one read from another controller. A lone `captureController` applies it to its own controller only; when this leaves out an instance with modifiers, that snapshot has no `CurrentValue` copies.
- A capture throws `capture-unsupported` for state a save cannot name: an effect or ability given as an inline definition.
- A capture throws `instigator-without-identity` when a record's instigator exists and has no identity (§14.3.2): another controller that `actorId` does not name. In a world, that is a controller of the group that is not a world instance and that `WorldOptions.actorId` does not name. It changes nothing.

### Refusals

A load checks the whole document before it changes anything. A refused load throws an `InvalidSavedStateError` and leaves the world or controller as it was, with nothing of what it created: no controller number, ordering key, handle, stream word, event, cue or listener call. Its `reason` (also its `code`) is one of the six of §14.4.1, checked in this order:

| Reason | When |
| --- | --- |
| `unsupported-version` | `Version` is not 1. |
| `malformed` | The document does not validate against the package's `gc_snapshot.json` or `world_save.json`, or breaks a rule of the form: a missing or mistyped field, a handle that is not a positive integer or is used twice, `QueueIndex` values that are not `0 .. n−1`, a waiting record with period progress or an `ActivationOrder`, `ActivationOrder` values that repeat or do not ascend along the running records, a `Regions` handle no record has, a `LastEffectHandle` below a `Handle`, a `LastGrantHandle` below a grant handle, a running record listed after a waiting one (a load does not reorder them), `ActivationOrder` on some running records but not all, a field the schema does not list, a grant handle used twice, a grant without `Handle`, an empty `GrantHandles`, a `GrantHandles` on a waiting record, a `Stream` whose `State` or `Increment` is not a canonical decimal or is above 2^64−1, an even `Increment`, a waiting record whose `Stream.Draws` is not 0. In a world save also: a running record without `ActivationOrder`, an `ActivationOrder` or `InstanceId` used twice, an `OwnerActorID` that is not its `InstanceId`. |
| `unknown-reference` | A name the data does not have, or one the target does not have: scene, instance, a region (also one of another scene than the world's), an attribute set or attribute the target controller does not register (also one the game data has), an attribute listed under a set that does not have it, effect, ability no data defines (also as a `SourceAbility`; one the data defines and the runtime refuses to grant is known there, and the instance keeps the name), an `OwnerActorID` that is not the target, a world save entry with no `Controller` that is no placement of the scene, or a `Stream` profile other than `ugas-pcg32-v1`. |
| `content-mismatch` | A record that disagrees with its definition: `DurationPolicy`, `Period`, `ExecutionPolicy`, two records of one `RunInMerge` effect, a missing captured value, a record whose `InstigatorGC` is another GC lacking a `SourceLastValues` entry for an Attribute its late `Source` reads read (whether or not that GC exists here; extra keys are ignored), an unreadable curve, an attribute with no Base Value, a running record whose `GrantHandles` are not as many as the grants its effect makes on this runtime, computed again at the load (an absent `GrantHandles` counts as none; a refused entry makes none), a `GrantedAbilities` entry whose ability the runtime refuses to grant at its saved `Level` and `InputID` (§4.3, §8.3), including one the data has but the runtime cannot read. |
| `dependency-cycle` | The restored live magnitudes and attribute bounds form a cycle (§9.4.2), followed through every controller they reach. |
| `value-mismatch` | A recomputed Current Value differs from the save's `CurrentValue` copy by more than 1e-12 (relative, or absolute near zero). |

## World save (§14.6)

`ugas-play games/arena - --save save.json` with `{"steps":[{"set":{"Key.S":1}},{"advance":1.6},{"set":{"Key.S":0}},{"advance":0.4}]}` writes this (attribute lists shortened):

```jsonc
{
  "Version": 1,
  "Scene": "Arena",
  "Time": 1.9999999999999978,
  "Instances": [
    {
      "InstanceId": "player-1",
      "Position": [0, 0, 7.9999999999999885],
      "Rotation": [0, 0, 0, 1],
      "Snapshot": {
        "Version": 1,
        "OwnerActorID": "player-1",
        "AttributeSets": [
          { "Name": "VitalStatsSet", "Attributes": [{ "Name": "MaxHealth", "BaseValue": 100, "CurrentValue": 100 }, { "Name": "Health", "BaseValue": 95, "CurrentValue": 95 }] }
          // SpellcastingSet, CombatStatsSet
        ],
        "ActiveEffects": [
          {
            "Handle": "1", "EffectClass": "LavaBurnEffect", "DurationPolicy": "Infinite", "Level": 1,
            "PeriodicState": { "PeriodElapsed": 0.7666666666666639, "ExecutionCount": 0 },
            "ActivationOrder": 0
          }
        ],
        "LastEffectHandle": "1",
        "GrantedAbilities": [{ "AbilityClass": "FireballAbility", "Level": 1, "InputID": "Fire", "Handle": "1" }],
        "Regions": [{ "Region": "LavaPit", "AppliedEffects": ["1"] }],
        "LastGrantHandle": "1"
      }
    },
    { "InstanceId": "goblin-1", "Snapshot": { "Version": 1, "OwnerActorID": "goblin-1", /* ... */ "ActiveEffects": [], "GrantedAbilities": [] } },
    { "InstanceId": "goblin-2", "Snapshot": { "Version": 1, "OwnerActorID": "goblin-2", /* ... */ "ActiveEffects": [], "GrantedAbilities": [] } }
  ],
  "Extensions": { "@ugas/runtime": { "Tick": 120 } }
}
```

- `Time` is the world clock, the clock of the world's group: also when the host advances the group itself (`WorldOptions.group`, `group.advanceUntil`). A load sets the clock to it, it does not advance to it: nothing executes or expires because of it. Records carry remaining durations.
- `Instances` are the instances in creation order, which is also the order of the group's members (`group.controllers`). A load creates them in that order. An instance that is not the instance of a placement of the scene has `Controller` (its configuration) and `Team`; a placement's entry has neither.
- A load ends with exactly the instances the save lists, each created by the load and given its Seed again (`WorldOptions.seeds`, else the runtime's default, the controller's number in the group), then restored from its snapshot. Every controller the world held ends, whether the save lists its identity or not, as a destroyed controller does not exist (§4.3): no event, no cleanup task, no end handler, no cue; its pending attempts are dropped; it leaves the group. A call on it answers as on a destroyed controller. A placement the save does not list is not in the world after the load. An entry with `Controller` is created from it and its `Team`, with no placement data, also when the scene has a placement of its `InstanceId` (that placement is then not instantiated, and its `PlayerIndex` gives it no player). An entry with no `Controller` is read as a placement: when the scene has no placement of that `InstanceId` it is `unknown-reference`; a configuration the game does not have is `unknown-reference`. `Position` and `Rotation` are the instance's anchor: the pose the host last reported, else a placement's `Position` and `Rotation` (its anchor from creation, §18.2 rule 2); absent when it has none. An entry with no `Position` restores an instance with no anchor: the placement's `Position` is not read, and a region it is a member of covers it at the next evaluation: it leaves, with the ordinary exit (§17.4). An entry with a `Rotation` and no `Position` is `malformed`.
- A created instance gets its configuration's `OwnedTags` and no `StartupTags`. No instance gets its startup effects or abilities again: it has what its snapshot lists.
- A GC the host keeps in the world's group but outside the world is not restored or ended. An accepted load first closes the instant for it, as a capture does: its events due at the current time are processed, as events of the instant before the load, before any instance is created. A refused load closes nothing: the save is checked first, and those events are still due afterwards (§14.6 rule 10). The loaded instances come after it in creation order (§17.2: queries, ties), and their running instances rank after its. It is on the world's clock before and after the load: the load moves it to `Time` with every tick-time deadline on it shifted by the same amount, so each remaining duration, period progress, delay wait and cooldown keeps the time it had left. Nothing executes, expires or is emitted, no application is refused because of the load, and its handles, ordering keys, streams and pending asynchronous attempts (on the monotonic clock) stay as they are. Its event log keeps the times it recorded, so an event before the load can carry a later time than one after it, and `executions(effect, until)` counts by those recorded times. Its effects instigated by a world instance lose their instigator, and their late `Source` reads (live magnitudes, magnitudes evaluated at a periodic execution) keep the value their Attribute had just before the load. They are not linked to the restored instance. An ability in progress on such a GC that targets a world instance keeps a target that no longer exists: its task selects nothing, applies nothing and the sequence continues (§10 "Target selection" rule 1).
- An `InstigatorGC` names an instance of the save, else a GC outside the world on its clock that `WorldOptions.actorId` names so; a name of neither is an instigator that no longer exists. When a record whose `InstigatorGC` names a GC outside the world makes a late `Source` read (a live `Source` magnitude, or an `OnExecution` `Source` capture), no `CurrentValue` copy of the save is compared (§14.4 step 6): the values it reads at the load are not those of the capture. `restoreController` does the same when such a record's `InstigatorGC` resolves to another existing controller. A record with captured values only, or a name that resolves to nothing, leaves the copies compared.
- Cue notifications sent before a load and not drained yet are kept, in order, with the time they were sent with (which can be later than `Time`), ahead of any sent after the load. `snapshot.cues` is empty after a load.
- A pending asynchronous attempt (§8.8.1) is dropped at a restore and at a world load: no outcome, no event, no deadline delivered, and a result for it later applies to nothing. Its ID stays known: on the controller restored into, and on the controller of the same identity a world load creates, a request with it is a known ID.
- The spec's valid world save fixtures name scene `SchemaFixture`, which the arena data does not have: `unknown-reference`.
- `ActivationOrder` ranks every running record of the world in the order it became active (§14.3.5). A world load orders the restored instances of all controllers by it.
- `Regions` is per controller: each region it is a member of, with the instances that region applied and that still run or wait. The region's `GrantedTags` effect is generated again. The region's `LavaBurnEffect` has no `InstigatorGC`: a region is no instigator.
- `Extensions["@ugas/runtime"].Tick` is this runtime's tick count. Another runtime ignores it.
- `LavaBurnEffect` executes on application. `ExecutionCount` counts only the scheduled executions, so it is 0 here.

## Controller snapshot (§14.2, §14.3)

The fields are the spec's. Some notes:

- Records are in activation order: the running instances, then the waiting instances of each `RunInSequence` queue, grouped by queue in the order of their running instance, by `QueueIndex`.
- `InstigatorGC` is present exactly when the instance has an instigator that exists at capture. Absent means none, never self.
- `SourceAbility` names the ability whose Commit (cost, cooldown) or task applied the instance.
- `CapturedAttributes` is keyed by side: `{ "Source": { ... }, "Target": { ... } }`.
- `SourceLastValues` holds the value of each Attribute a late `Source` read reads on another controller (§9.4.2): a live `Source` magnitude, or one evaluated at a periodic execution. So is each `OnExecution` `Source` capture of an Execution Calculation (§9.5). When that controller does not exist at load, the instance has no instigator and every such read uses this value. The load does not check the map's keys: one no read uses is ignored; a record whose `InstigatorGC` is another GC and that lacks one a read needs is refused with `content-mismatch`, whether or not that GC exists in the restoring world, so a document is accepted or refused everywhere alike. A record with no instigator, or instigated by its own GC, needs none.
- `LastEffectHandle` is the greatest handle issued, an Instant application's included (§9.9). After a load, new handles are above it. A restore into the controller the snapshot came from takes the sequence back too: a handle issued between the capture and the restore names nothing after it, and its number is issued again (§14.4 step 2).
- `RemainingDuration` and `PeriodElapsed` are in seconds, the unit of the world's `advance`.
- The form is the package's `gc_snapshot.json` and `world_save.json`. A load validates the document against them first; a failure is `malformed`. The loader then checks in code the rules a schema cannot say: unique handles, queue positions, record order, handle and stream bounds. `test/persistence-schema.test.ts` checks that both agree on the package's save fixtures.
- `GrantedAbilities` is in grant order, by ascending `Handle`; every grant has one. A load restores them in that order.
- `LastGrantHandle` is the greatest grant handle issued. After a load, new grant handles are above it. A restore into the controller the snapshot came from takes the sequence back, as for effect handles (§14.4 step 3).
- `GrantedAbilities` lists only the grants no instance holds. A running record has `GrantHandles`, in declaration order, exactly when its instance holds a grant; a waiting record has none. A load gives the instance its grants back under those handles, computed again from the effect. Grant order is by handle, whichever step restored a grant.
- The as-if-cancelled capture keeps the grants of a running instance: cancelling an attempt removes no grant. An instance it leaves out is left out with its grants.
- Canonical decimals: a handle is `^[1-9][0-9]*$`; a stream's `State` and `Increment` are `^(0|[1-9][0-9]*)$`, the `Increment` odd.

### Streams (§14.3.6)

- An instance of an effect with `Executions` writes its effect stream on its record as `Stream: { Profile, State, Increment, Draws }`. A load gives the restored instance that stream as is: no seed is drawn, and its next execution draws the word it would have drawn without the save. A waiting record's stream has `Draws` 0; a `RunInMerge` record's is the stream of its first application.
- Every snapshot writes the controller stream in `Stream`, whether or not anything drew from it, a Seed the runtime picked included. A load installs it. A `restoreController` of a snapshot without `Stream` leaves the controller stream as it is; in a world load the created instance keeps the stream of its Seed with no word drawn, so a played world and a fresh one draw the same words when the host gives the Seeds.
- An activation stream is never saved: a save holds no ability in progress, and the as-if-cancelled state draws nothing.
- A `Stream` on an effect without `Executions`, or none on one with them, is `content-mismatch` (§14.4.1). So is a record that lacks the `CapturedAttributes` value of an `OnApplication` capture of its calculations, or, instigated by another GC, the `SourceLastValues` value of an `OnExecution` `Source` capture.
- The calculations' `OnApplication` captures are written in `CapturedAttributes`, by side, beside those of `Snapshot` magnitudes.

## Offline time (§14.5)

`advanceSnapshot(gc, snapshot, elapsed, options?)` and `advanceWorldSave(game, save, elapsed, options?)` move a save on by `elapsed` tick time (seconds here) before it is loaded. The title converts the gap since `CaptureTimestamp` into tick time; the runtime reads no clock. Both return a new document and leave the input as it is; `gc` or `game` gives the definitions (a `Period`, the grants an effect makes).

The advanced document is what a save would write of a world loaded from the document and run for `elapsed` with no call from the host, except that no periodic execution is performed. Its structure is that of live play: records, timers, queue positions, record order and `ActivationOrder`, handles, grants and memberships. Its values are not: Base Values, `ExecutionCount` and every `Stream` are those of the capture, and no event is emitted. The exact way is to load the save and advance the world by the elapsed time.

- A record that expires in the gap is dropped, with its `GrantHandles`, and leaves every `Regions` entry. The next waiting instance of a `RunInSequence` queue starts then; instances behind a survivor do not move.
- Expiries of one instant are in the order the instances became active, across the GCs of a world save, so records that start at one instant are in the order their predecessors became active. `Instances` order plays no part. A record that starts comes after the records running at capture, and takes grant handles above `LastGrantHandle`, which is written, and an `ActivationOrder` above every one of the document as given when the record it follows had one. A record that starts and ends in the gap took both.
- An advance by more than 0 writes `LastEffectHandle` and `LastGrantHandle` in every snapshot, also in one that had none: each is the value the snapshot as given has or defaults to (the greatest handle), `LastGrantHandle` moved past the grant handles the advance issued. A value of 0 stays absent. An expiry in the gap can drop the record that held the greatest handle, and a default taken from the advanced document would then issue a used handle again.
- The waiting records follow the running ones, grouped by queue in the new order of their running records, `QueueIndex` from 0. A world save adds `elapsed` to `Time`.
- Times compare as instants (§9.3 rule 7): a record whose expiry is the instant `elapsed` has expired, and an execution due at its own expiry or at `elapsed` is listed. A record that remains has a `PeriodElapsed` below its `Period`, `0` when an execution was due at `elapsed`.
- Once a record of the document has ended or started, every `CurrentValue` copy of the document is removed, in every snapshot of a world save. `SourceLastValues` stays.
- `CaptureTimestamp` becomes `options.captureTimestamp`, on a world save and on each snapshot, and is removed when none is given, so the same gap is not counted twice. The `Extensions` stay as saved, the `Tick` extension included: offline time is no tick.
- `elapsed` 0 changes nothing. A negative, non-finite or non-number `elapsed` throws an `Error`. The document is checked as a load checks it (§14.4.1), but for `value-mismatch` and `dependency-cycle`, also for `elapsed` 0: a refusal throws its `InvalidSavedStateError`. A world save is checked against a world of its scene. A snapshot is checked against `gc` with `options.load`, the options of the `restoreController` to come; without them, with the owner, attribute sets and regions the snapshot names. A world save names its target, so its advance makes every check its load makes. A lone snapshot advanced without `options.load` names none: its `OwnerActorID`, an attribute set or attribute `gc` does not register, and an attribute `gc` registers with no Base Value in the snapshot are no refusal, and the advance keeps the snapshot as saved for the load to check. The scenario driver's `advance` entry passes no `load` (the format's entry names no target, §14.5). `gc` holds no set definitions, so the caller must pass `options.game` for the data check: with it, a set name the game data does not have, or an Attribute listed under a set whose `attribute_set` definition does not have it, is `unknown-reference`. Without `game` and `load`, neither is checked. An advance never drops or moves an entry.

Missed periodic executions are **discarded**. The functions return them in `missed` and nothing executes them: every `ExecutionCount`, Base Value and `Stream` stays as saved. `missed` has one entry per instance with at least one execution in the gap, in the order the instances became active:

```ts
interface MissedExecutions {
  Owner: string;            // the GC: OwnerActorID, the InstanceId in a world save
  Record: ActiveEffectRecord; // as it was before the advance
  FirstAt: number;          // tick time after capture of the first execution
  Period: number;
  Count: number;            // Count executions, FirstAt, then each Period later
  OnApplication: boolean;   // the first is the execution on application of a record that started in the gap
}
```

A title that performs them does so after the load: ascending time, ties in list order, an execution on application not counted in `ExecutionCount`. Thirty days of a `Period` of 1 is one entry.

The applications an expiry makes (`ExpirationEffects`, §9.2) are not made either. The result's `expirations` (§14.5 `MissedEvents.Expirations`; `missed` is its `Executions`) has one entry per record that expired in the gap and whose effect lists at least one name the game has, a record that started in the gap included, in the order the expiries were processed:

```ts
interface MissedExpiration {
  Owner: string;              // as above
  Record: ActiveEffectRecord; // as it was before the advance
  At: number;                 // tick time after capture of its expiry
  Effects: string[];          // the names its effect's ExpirationEffects lists that the game has, in listed order
}
```

The advanced document holds none of the instances they would have started. A title that wants them applies each entry's `Effects` after the load, to the GC `Owner` names, at the record's `Level`. `Effects` holds only the names the game has, in listed order: an unknown name is left out, and a record all of whose names are unknown is not listed. The playtest `load` step and the CLI take `elapsed` the same way: see [docs/playtest.md](playtest.md). They give no clock reading, so the document they advance has no `CaptureTimestamp`.

## Not saved

- Runtime-generated effects (§14.2): `<OwnedTags>`, `<StartupTags>`, a region's GrantedTags and an ability's `<ActivationOwnedTags …>`. A load generates them again from the configuration, the placement and the saved memberships.
- Abilities in progress (§14.2): see [Capture](#capture). Restored grants are inactive.
- Input (§14.2): every player's raw input, pending input, pending holds, the input buffer, the router's state and held inputs. A load clears all but the raw input, which is the host's. Binding remaps are the host's to save (§11.8); a load keeps the world's.
- Which GC a player controls. After a world load, each placement in the world with a `PlayerIndex` is the GC that player controls; any other instance has no player. A player whose placement the save does not hold controls nothing. A host that had given a player another GC gives it again. For every player the load is a change of GC (§11.9): its actions turn off, its buffer is cleared, and an input held across the load stays off until released. The headless host loads in place and keeps its inputs.
- Physics state. A save holds each instance's position and rotation, not its velocity or contacts. After a load in the browser (any completed load, through `subscribeLoad`; `window.ugas.load` is one), each body moves to its loaded pose at rest; a body is created for an instance that exists again and removed for one that no longer exists.
- Asynchronous attempts and event logs. A load drops pending attempts; their IDs stay known (above).
- The rank of the generated effects: they have none (§9.7). The world snapshot lists them in a fixed place, in a world that loaded as in one that never saved: `<OwnedTags>` and `<StartupTags>` first, then the other effects in the order they became active, then each region's GrantedTags in declared order. A destruction removes them last (§4.3 step 3).

Limits of this runtime:


Not designed yet in the spec, so not done:

- `DurationOverride` and `PeriodOverride` on a record.
