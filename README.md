# ugas-js

The JavaScript/TypeScript implementation of [UGAS](https://github.com/jbltx/ugas).

A small engine: a headless runtime, a three.js viewer, two sample games and an agent playtest loop.

## Status

Milestone 3. Implemented:

- Attributes (§5, §6), Gameplay Tags (§7) and Gameplay Effects (§9), on one Gameplay Controller per placed instance (`packages/runtime/src/gc/`). Modifier magnitudes are static `ScalableFloat` values or `AttributeBased` (§9.4.2).
- Effect scheduling by due time. Results do not depend on the host's update step.
- Scene regions (§17.4) apply and remove their effects and `GrantedTags` as instances enter and leave.
- Abilities (§8): grant, activation checks, commit with cost and cooldown, cancel, tag relationships (`src/gc/abilities.ts`).
- Ability tasks (§10.7, §10.8): the core tasks, with waits scheduled by due time.
- Effects applied from one controller to another, and one order of events for all controllers at one instant (§9.3).
- Spatial queries and the default team model (§17.1 to §17.3, `src/gc/spatial.ts`). Teams come from the data: the controller configuration's `Team`, replaced by the placement's.
- Input routing (§11, `src/input.ts`): mappings, action sets, `OnPressed`, `OnReleased` and `WhileHeld`, routing to grants by `InputID`.

Not implemented: cues, asynchronous validation, prediction, persistence, networking, and the §9.5.1 random generator.

## Rules

- `@ugas/runtime` is headless. It has no three.js and no React, and runs in Node and in the browser. A test enforces this.
- `@ugas/viewer` is fixed code. It only reads runtime state (the snapshot). It writes to the runtime through exactly two seams:
  - spatial anchors (§17.1): `setAnchorPose(id, position, rotation)`;
  - raw input: `setRawInput('Key.D', 1)`. The viewer forwards keys, and the left, right and middle mouse buttons pressed on the canvas (`Mouse.LeftButton`). It releases them all when the window loses focus.
- Agents write UGAS data only, under `games/<name>/entities/`. No code per game.

## Layout

```
games/<name>/entities/*.yaml   UGAS data (the agent's write surface)
games/<name>/playtests/*.json  playtest scripts
packages/runtime/              @ugas/runtime: loader, world, seams, mover, playtest, CLI
packages/runtime/conformance/  conformance harness and baseline.json
packages/viewer/               @ugas/viewer: Vite + React + three + Rapier
```

## Quick start

Needs Node 24 or newer and pnpm 11.

```sh
pnpm install
pnpm dev
```

Open `http://localhost:5173/?game=arena`. Query parameters:

- `game`: folder name under `games/` (default `arena`).
- `scene`: scene `Name` (default: the first scene).
- `paused=1`: physics starts paused; only `window.ugas.advance()` steps it.

If a game fails to load, the page lists the issues instead of the scene.

The HUD shows each instance's controller and team, lists its abilities, with their `InputID` in brackets and a dot while active, and the active action sets.

In the arena, the left mouse button casts the fireball (action `Fire`).

`games/duel` is a minimal sample of our own: a player and a training dummy, one ability, one input mapping. Open `http://localhost:5173/?game=duel`, move with WASD and press Space to cast `Strike`: 20 Mana, 1 s cooldown, it hits the nearest hostile controller within 3 units 0.3 s after the press.

## Conventions

The viewer and runtime apply these without any authoring.

- **Visuals by primitive.** Each placement is a capsule with feet at `Position`, coloured from its controller name. Regions are translucent spheres, boxes or capsules with no collider. Spawn points are small rings. The ground is a fixed plane at y = 0.
- **Physics.** Rapier runs in the viewer at 1/60 s. Placements are dynamic bodies with locked rotation. After each step the viewer reports every body pose as an anchor.
- **Mover.**
  - The controlled instance is the enabled placement with `PlayerIndex: 0` (§11.9, §18.2). There is one local player. A scene without such a placement has no controlled instance and receives no input. A placement with another `PlayerIndex` receives no input. Two enabled placements with one `PlayerIndex` are refused at load.
  - It reads the `Axis2D` action named `Move`. Keys come from the game's input mapping with `Platform: PC` (`CompositeInputs` Up/Down/Left/Right). Without one, WASD.
  - Speed is the base value of `MoveSpeed`, default 5.
  - `intent.velocity = [x, 0, -y] * speed`, diagonal normalised. Forward is -z. The runtime only publishes the intent; the host moves the body.
- **Teams.** An instance's `Team` is its placement's `Team`, else its controller configuration's, else none (§17.2). `Affiliation` reads teams, not tags.
- **Input to abilities.**
  - The runtime uses the game's input mapping with `Platform: PC`, or the one with no `Platform`.
  - Action sets are active by the tags of the controlled instance (§11.3).
  - An action edge activates the controlled instance's grants whose `InputID` equals the action `Name`.
  - No target is supplied, so tasks that need one pick the nearest.
  - Raw input set between two ticks is processed at the next tick, in call order, before the events due at it (§11.10).
  - Several bindings of one action are alternatives. Several `Inputs` of one `Digital` binding are a chord: all must be on. An axis binding is on when one of its inputs is.
  - `WhileHeld` triggers when the action turns on, then once at each later tick while it stays on.
  - A set that becomes active while a bound input is held keeps the action off until the next press. A set that stops being active turns its actions off without `OnReleased`, unless another active set still provides them.
  - Two active sets of equal `Priority` with one action: the set whose `Name` comes first in ordinal order wins.
- **Key names** (`packages/viewer/src/keys.ts`, from `KeyboardEvent.code`). Both name key positions on a US QWERTY layout:
  - Used by the pinned spec's examples and genre packs: `Key.<Letter>` (`Key.W`), the digit row as `Key.0`..`Key.9`, `Key.Space`, `Key.LeftShift`, `Key.Escape`.
  - The rest follows the §11.4 keyboard catalogue ([jbltx/ugas#162](https://github.com/jbltx/ugas/pull/162)): `Key.F1`..`Key.F12`, `Key.Enter`, `Key.Tab`, `Key.Backspace`, `Key.Delete`, `Key.Insert`, `Key.Home`, `Key.End`, `Key.PageUp`, `Key.PageDown`, `Key.CapsLock`, Left/Right `Shift`, `Ctrl`, `Alt`, `Meta` (`Key.LeftCtrl`), `Key.UpArrow` and the other arrows, `Key.Minus`, `Key.Equals`, `Key.LeftBracket`, `Key.RightBracket`, `Key.Backslash`, `Key.Semicolon`, `Key.Quote`, `Key.Comma`, `Key.Period`, `Key.Slash`, `Key.Backquote`, `Key.Numpad0`..`Key.Numpad9`, `Key.NumpadAdd`, `Key.NumpadSubtract`, `Key.NumpadMultiply`, `Key.NumpadDivide`, `Key.NumpadDecimal`, `Key.NumpadEnter`.
  - Any other key is ignored.

## Agent playtest

Validate a game. Prints `{ ok, issues: [{ path, message }] }`, exit 1 when any issue:

```sh
pnpm -s validate games/arena
```

Run a script headless. Prints `{ host, physics, note, observations: { <label>: snapshot } }`:

```sh
pnpm -s play games/arena games/arena/playtests/move-right.json
```

The script can also come from stdin. pnpm echoes the `$ node ...` line on stderr, with or without `-s`; stdout is pure JSON. So `pnpm -s play ... 2>/dev/null | jq` is safe.

Script format, shared by both hosts:

```json
{ "steps": [
  { "observe": "start" },
  { "set": { "Key.D": 1 } },
  { "advance": 1.0 },
  { "set": { "Key.D": 0 } },
  { "observe": "after-move" }
] }
```

A snapshot has `tick`, `time`, `scene`, `instances[]`, `regions[]`, `spawnPoints[]`, `actions` and `actionSets` (the controlled instance's active action sets, in declaration order). Each instance has:

- `id`, `controller`, `team` (string or null), `position`, `rotation`, `controlled`, `intent.velocity`;
- `attributes`: Current Values;
- `base`: Base Values;
- `tags`: the tags the controller holds;
- `effects`: active effect names, in application order;
- `regions`: names of the scene regions it is inside;
- `abilities`: granted abilities in grant order, each `{ ability, level, inputId?, active }`;
- `refusedAbilities`: grants the runtime refused (§4.3), each `{ ability, code, reason }`. `code` is `not-implemented` or `data-refused`.

Assert on gameplay state (`attributes`, `tags`, `effects`, `regions`), not on positions. Positions differ between hosts and, in the browser, by a few hundredths.

### Sample game workflows

```sh
pnpm -s validate games/arena
pnpm -s play games/arena games/arena/playtests/walk-into-lava.json
```

The lava script walks the player south into `LavaPit`, waits 3 s, walks back out and waits 3 s. Expect, for `player-1`:

- `start`, `before-lava`: Health 100, no region.
- `entered`: Health 95, tags `State.Debuff.Burning` and `Zone.Hazard.Fire`, effects `LavaBurnEffect` and `<Region LavaPit GrantedTags>`, `regions: ["LavaPit"]`.
- `inside`: Health 80 (5 more per second).
- `walked-out`, `later`: Health 80, the burning tag, the zone tag and both effects gone.

```sh
pnpm -s play games/arena games/arena/playtests/cast-fireball.json
```

The fireball script presses the left mouse button, waits for the hit, presses again during the cooldown, then waits it out. The numbers come from the data: Mana 100, cost 25, cooldown 5 s, cast time 0.5 s, 25 damage on the nearest hostile within 20 units, which is `goblin-1` (Health 60 by override). Expect:

- `start`: `player-1` Mana 100, `goblin-1` Health 60, `goblin-2` Health 100.
- `casting`: Mana 75, tags `Cooldown.Ability.Fireball` and `State.Casting`; `goblin-1` still at 60.
- `hit`: `goblin-1` at Health 35, `State.Casting` gone.
- `during-cooldown`: the second press does nothing; Mana stays 75, `goblin-1` stays 35.
- `after-cooldown`: `Cooldown.Ability.Fireball` gone.

In the browser (`?paused=1`) the same script gives the same gameplay state. Entry and exit can shift by a tick, because the body moves at slightly under 5 units per second.

In the browser, `window.ugasReady` becomes `true` once the scene renders. Then `window.ugas` offers:

- `snapshot()`;
- `set(input, value)`;
- `advance(seconds)`: resolves after `round(seconds * 60)` physics steps;
- `run(script)`: same format, resolves to `{ <label>: snapshot }`.

Duel:

```sh
pnpm -s play games/duel games/duel/playtests/strike.json
```

Expect, for `player-1` and `dummy-1`:

- `casting`: Mana 80, tag `Cooldown.Strike`, `Strike` active; the dummy still at Health 100.
- `hit`: the dummy at Health 85, `Strike` no longer active.
- `on-cooldown`: a second press does nothing; Mana stays 80.
- `walked-away`: the cooldown has ended.
- `out-of-range`: the cast commits (Mana 60) but the dummy is out of range and keeps Health 85.

Use `?paused=1` for browser playtests so that `advance` steps physics exactly.

## Determinism

- Headless playtests are reproducible by construction. The runtime reads no clock and no random source; time comes from the host. A test bans `Math.random`, `Date.now`, `performance.now` and `new Date(` under `packages/runtime/src`.
- Browser stepped mode (`?paused=1`) is reproducible on one machine. Across machines, Rapier float results may differ.
- Real-time browser play is not reproducible.
- The two hosts differ: headless has no gravity and no collisions, positions follow the move intent directly. Moving right for 1 s gives x = 5 headless and about 4.95 in the browser.
- Effect scheduling uses due times, so gameplay state does not depend on the step size.
- Gameplay randomness will come only from the UGAS §9.5.1 generator when it lands.

## Conformance

```sh
pnpm -s conformance
```

It runs the four corpora shipped in `@ugas/spec` and prints a scoreboard per series:

- schema (`conformance`): the loader's validator must accept every `valid/` file and reject every `invalid/` file. This one is gating.
- core (`core-conformance`): run through the scenario driver in `packages/runtime/src/scenario/`, the same code as the grading API below. All 91 scenarios pass, including the 16 that build their controller from a genre pack (loaded by `conformance/pack.ts`). A test also runs the corpus at four update step sizes and expects the same results (`conformance/step-size.test.ts`).
- engine (`engine-conformance`, series E: several controllers, source and target, ability activation): all 7 scenarios pass.
- behaviour (`behavioral-conformance`): async validation, prediction and RNG are not implemented. All 90 scenarios are `unsupported`.

All supported scenarios run at four update step sizes.

`baseline.json` lists the core, engine and behaviour scenarios expected to pass. The run fails on a regression or on a pass that is not listed, so the list only grows. The last line reads `baseline: ok`.

The pack adapter refuses a scenario, rather than guessing, when an effect in the pack uses a field outside the core shape (an engine seam or a multi-controller feature), or when an `AttributeBased` magnitude is not constant for the whole scenario. The runtime itself drops nothing; these refusals live only in the scenario driver (`src/scenario/pack.ts`).

What the harness does not do: it does not run the official Python runners. It writes `conformance/out/observed-{core,behavior,engine}.json` for supported scenarios only, while the official runners' `--results` need every scenario.

## Grading API

New, and may change while the package is at version 0.0.0.

It grades UGAS data against one scenario in the spec's core conformance format (`conformance/core/README.md` in `@ugas/spec`). It is meant for tools that grade data written by someone else, such as an agent benchmark. It uses the same driver and comparison as `pnpm conformance`.

```ts
import { gradeScenario, runtimeInfo } from '@ugas/runtime';
import { gradeScenarioDir } from '@ugas/runtime/node';

const result = gradeScenarioDir('games/duel', scenario, { step: 1 / 60, trace: true });
```

- `gradeScenarioDir(dataDir, scenario, options?)` reads `<dataDir>/entities/**` and records each file's sha256.
- `gradeScenario(game, scenario, options?)` takes a game already loaded with `loadGame`. It runs anywhere.
- `runtimeInfo()` gives the runtime version and the `@ugas/spec` version it runs with.
- Options: `step` (the update step, default one jump per instant), `relTol` and `absTol` (default and minimum 1e-9), `trace`.

A `pack` scenario is built from the given data, not from the spec's genre packs. `pack.name` is not used. An inline `world` scenario ignores the data.

The result:

- `status`: `graded`, `unsupported` or `error`. `pass` is true only when graded and every check passes.
- `error`: `stage`, `code` and `message`, with `issues` for data and schema problems. Codes: `data-invalid`, `data-refused`, `not-implemented` (always `unsupported`), `scenario-invalid`, `scenario-missing`, `runtime-error`.
- `observations`: the spec's `--results` shape, one per `expect` entry.
- `checks`: one per `expect` entry, with `expected`, `observed` and `diffs` (paths such as `current.Health` or `sequence[2].at`).
- `states`: every controller's state at each instant the scenario visits. With `trace`, also at every instant an event happens.
- `events`: every controller's effect events, in processing order.
- `refusedGrants`: grants refused when the scenario's controllers were created (§4.3), each `{ controller, ability, code, reason }`. Always present, empty when none. A scenario that activates a refused ability is `unsupported` when the code is `not-implemented`, and `error` when it is `data-refused`.
- `replay`: the scenario, the file hashes and the options, enough to run it again.
- `runtime`: what `runtimeInfo()` returns.

Grading never throws for bad data or a bad scenario. Only an invalid option throws.

It is deterministic. The same files, scenario and options give a byte-identical `JSON.stringify(result)`. The result has no timestamps and no absolute paths. `checks` and `observations` do not depend on `step` or `trace`, and the trace frames do not depend on `step`.

Install the published package with `npm install @ugas/runtime` (Node 24 or newer). For unreleased work, link this checkout instead (for example `pnpm add link:../ugas-js/packages/runtime`).

## What the runtime refuses

The runtime throws, naming the field, instead of ignoring what it cannot model (`src/gc/effects.ts`, `normalizeEffect`; `src/gc/from-config.ts`):

- effect fields `Executions`, `Area`, `GrantedAbilities`, and any unknown field;
- an ability normalised on its own (`normalizeAbility`) with an extension task type (§10.7), `AsyncValidation.Required` (§8.8), or an instantaneous core task as a `WaitAny` child (§10.7);
- an `OnTap` or `OnDoubleTap` action on a granted `InputID`, at world creation;
- magnitude types other than `ScalableFloat` and `AttributeBased` on a modifier, such as `SetByCaller` and `CustomCalculation`;
- a `ScalableFloat` with a `Curve`, or any field beyond `Value`;
- an `AttributeBased` `Period`;
- controller configuration errors: unknown attribute sets, an attribute declared by two sets, a missing set dependency (§6.4), an override of an attribute the set does not declare, a bad `ActiveEffects` entry;
- `AttributeOverrides` naming an attribute the controller does not register.

`EffectTags`, `GameplayCues` and `Metadata` are accepted and have no effect.

A refused grant does not throw (§4.3). The controller is created without the ability, and activating it fails the `Granted` check. Refusals: an extension task type, `AsyncValidation.Required`, an instantaneous `WaitAny` child, a cooldown that is not durational or grants no `Cooldown.*` tag, a cost that is not `Instant`, a cost or cooldown effect that cannot be found, and an ability name the game does not define. `grantAbility` returns `null` for them. The refusal shows in `refusedGrants()` on the controller, in `refusedAbilities` in the snapshot, and in `refusedGrants` in a grading result. `pnpm validate` checks schemas and references only; it does not report refused grants.

Not errors, by rule (§9.1):

- A modifier on an attribute the target does not register is skipped. The rest of the effect applies.
- An application is rejected, with a `rejected` event and no change, when a magnitude's backing attribute is not registered, or when a `HasDuration` effect's `Duration` does not evaluate to a finite value above zero.

## Runtime choices

Where the spec leaves room, the runtime does this:

- Same instant (§9.3 rule 7): two due times differ by at most 5e-11 absolutely or 1e-12 relatively (`TIME_RESOLUTION` in `src/gc/controller.ts`).
- Region evaluation (§17.4 rule 4): once at load and on every advance.
- A point on a region's surface is inside.
- Within one region evaluation, all applications run before all removals.
- Startup (§18.2): `AttributeOverrides` are applied as Base Values before the configuration's `ActiveEffects`.
- Everything evaluated at application (§9.4.2: a `Duration`, a `Snapshot` magnitude) is evaluated when the application is made. A queued `RunInSequence` instance keeps those values; only its clocks wait for it to start.
- Ability `Level` is kept but unused: there is no curve format.
- Commit tests cost and cooldown before applying either.
- At grant, only the cost and cooldown effects' `DurationPolicy` and `GrantedTags` are read. The rest of an effect is checked when it is first applied, so a cooldown with a `CustomCalculation` duration is granted and fails at its first Commit. A cost or cooldown effect that cannot be found refuses the grant.
- An ability name the game does not define, or a cost or cooldown effect that cannot be found, is a `data-refused` refusal (§4.3 does not name these cases).
- A refused grant is listed each time it is attempted.
- Input (§11.10 rule 5): an action latched off by a set change stays off until all its bindings are off. A set change is seen before each input call and at the end of each tick's input.
- Generated effects have names in angle brackets, which no entity can use: `<OwnedTags>`, `<StartupTags>`, `<Region NAME GrantedTags>`.

## Versions

All pins live in the `catalog:` of `pnpm-workspace.yaml`, with an override forcing a single `three`. Bump `three`, `@types/three`, `@react-three/fiber` and `@react-three/rapier` together. Check with `pnpm why three` (one version).

`minimumReleaseAgeExclude` in `pnpm-workspace.yaml` exempts the exact version of `@ugas/spec` 1.0.0-draft.17 from pnpm's release-age guard, because it was published recently. Remove the entry once it ages. No other package is exempt: pin versions old enough to pass the guard.

## Changes

The repo uses [Changesets](https://changesets.dev). Every change that affects a package adds a file under `.changeset/`: run `pnpm changeset`, or write it by hand. It names the packages with a bump each and says what changed, starting with `[Added]`, `[Changed]` or `[Fixed]`.

`pnpm changeset status` lists what is pending. Releases go through the `chore: release` PR; see [RELEASING.md](RELEASING.md).

## Known limits

- Scene `Extends` is ignored.
- Placements with `Enabled: false` are skipped.
- There is no effect level.
- Input buffering, modifiers on Digital actions, binding `Priority`, `ConsumeInput`, rebinding and more than one local player are not implemented.
- Input is routed once per tick. A tag change made between two ticks is seen before that tick's input calls, whatever the call order.
- The headless host has no gravity and no collisions.
- The mover is the only movement. Bodies pushed by the player keep sliding for a while; there is no damping.
- The viewer bundle is one large chunk (about 3.5 MB); Vite warns on build.

## Spec status

The pin is `@ugas/spec` `1.0.0-draft.17`. Nothing is vendored: the conformance corpora and the arena example come from the installed package. `games/arena/entities/` is a copy of the package's arena example files, unchanged.

Followed, merged on spec `main`, not released yet:

- [jbltx/ugas#175](https://github.com/jbltx/ugas/pull/175): block and cancel tags act on other grants only, a cancel reaches every attempt in activation order, a bad cost or cooldown is refused at grant, a `WaitAny` child can wait and the first to complete at once stops the rest, `WaitDelay` 0 is no wait.
- [jbltx/ugas#177](https://github.com/jbltx/ugas/pull/177): the GC identifier is creation order. No change was needed: its scenario `E08` passes when run from spec `main`.
- [jbltx/ugas#179](https://github.com/jbltx/ugas/pull/179): input and tick time (§11.10). Chords, `WhileHeld` on the press, set changes under a held input, and the equal-priority rule.
- [jbltx/ugas#183](https://github.com/jbltx/ugas/pull/183): a refused grant does not stop the controller (§4.3). The ability is left out and reported.
