# ugas-js

The JavaScript/TypeScript implementation of [UGAS](https://github.com/jbltx/ugas).

A small engine: a headless runtime, a three.js viewer, a sample game and an agent playtest loop.

## Status

Milestone 2. Implemented:

- Attributes (§5, §6), Gameplay Tags (§7) and Gameplay Effects (§9), on one Gameplay Controller per placed instance (`packages/runtime/src/gc/`). Modifier magnitudes are static `ScalableFloat` values or `AttributeBased` (§9.4.2).
- Effect scheduling by due time. Results do not depend on the host's update step.
- Scene regions (§17.4) apply and remove their effects and `GrantedTags` as instances enter and leave.

Not implemented: abilities, the input pillar beyond the mover, cues, spatial queries beyond region membership, persistence, networking, and the §9.5.1 random generator.

## Rules

- `@ugas/runtime` is headless. It has no three.js and no React, and runs in Node and in the browser. A test enforces this.
- `@ugas/viewer` is fixed code. It only reads runtime state (the snapshot). It writes to the runtime through exactly two seams:
  - spatial anchors (§17.1): `setAnchorPose(id, position, rotation)`;
  - raw input: `setRawInput('Key.D', 1)`.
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

## Conventions

The viewer and runtime apply these without any authoring.

- **Visuals by primitive.** Each placement is a capsule with feet at `Position`, coloured from its controller name. Regions are translucent spheres, boxes or capsules with no collider. Spawn points are small rings. The ground is a fixed plane at y = 0.
- **Physics.** Rapier runs in the viewer at 1/60 s. Placements are dynamic bodies with locked rotation. After each step the viewer reports every body pose as an anchor.
- **Mover.**
  - The controlled instance is the first enabled placement holding `Faction.Player` (or a child tag).
  - It reads the `Axis2D` action named `Move`. Keys come from the game's input mapping with `Platform: PC` (`CompositeInputs` Up/Down/Left/Right). Without one, WASD.
  - Speed is the base value of `MoveSpeed`, default 5.
  - `intent.velocity = [x, 0, -y] * speed`, diagonal normalised. Forward is -z. The runtime only publishes the intent; the host moves the body.
- **Key names** (`packages/viewer/src/keys.ts`, from `KeyboardEvent.code`). Both name key positions on a US QWERTY layout:
  - Used by the pinned spec's examples and genre packs: `Key.<Letter>` (`Key.W`), the digit row as `Key.0`..`Key.9`, `Key.Space`, `Key.LeftShift`, `Key.Escape`.
  - The rest follows the keyboard catalogue for §11.4 from [jbltx/ugas#162](https://github.com/jbltx/ugas/pull/162), merged but not released yet: `Key.F1`..`Key.F12`, `Key.Enter`, `Key.Tab`, `Key.Backspace`, `Key.Delete`, `Key.Insert`, `Key.Home`, `Key.End`, `Key.PageUp`, `Key.PageDown`, `Key.CapsLock`, Left/Right `Shift`, `Ctrl`, `Alt`, `Meta` (`Key.LeftCtrl`), `Key.UpArrow` and the other arrows, `Key.Minus`, `Key.Equals`, `Key.LeftBracket`, `Key.RightBracket`, `Key.Backslash`, `Key.Semicolon`, `Key.Quote`, `Key.Comma`, `Key.Period`, `Key.Slash`, `Key.Backquote`, `Key.Numpad0`..`Key.Numpad9`, `Key.NumpadAdd`, `Key.NumpadSubtract`, `Key.NumpadMultiply`, `Key.NumpadDivide`, `Key.NumpadDecimal`, `Key.NumpadEnter`.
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

A snapshot has `tick`, `time`, `scene`, `instances[]`, `regions[]`, `spawnPoints[]` and `actions`. Each instance has:

- `id`, `controller`, `position`, `rotation`, `controlled`, `intent.velocity`;
- `attributes`: Current Values;
- `base`: Base Values;
- `tags`: the tags the controller holds;
- `effects`: active effect names, in application order;
- `regions`: names of the scene regions it is inside.

Assert on gameplay state (`attributes`, `tags`, `effects`, `regions`), not on positions. Positions differ between hosts and, in the browser, by a few hundredths.

### Sample game workflow

```sh
pnpm -s validate games/arena
pnpm -s play games/arena games/arena/playtests/walk-into-lava.json
```

The lava script walks the player south into `LavaPit`, waits 3 s, walks back out and waits 3 s. Expect, for `player-1`:

- `start`, `before-lava`: Health 100, no region.
- `entered`: Health 95, tags `State.Debuff.Burning` and `Zone.Hazard.Fire`, effects `LavaBurnEffect` and `<Region LavaPit GrantedTags>`, `regions: ["LavaPit"]`.
- `inside`: Health 80 (5 more per second).
- `walked-out`, `later`: Health 80, the burning tag, the zone tag and both effects gone.

In the browser (`?paused=1`) the same script gives the same gameplay state. Entry and exit can shift by a tick, because the body moves at slightly under 5 units per second.

In the browser, `window.ugasReady` becomes `true` once the scene renders. Then `window.ugas` offers:

- `snapshot()`;
- `set(input, value)`;
- `advance(seconds)`: resolves after `round(seconds * 60)` physics steps;
- `run(script)`: same format, resolves to `{ <label>: snapshot }`.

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

It runs the three corpora shipped in `@ugas/spec` and prints a scoreboard per series:

- schema (`conformance`): the loader's validator must accept every `valid/` file and reject every `invalid/` file. This one is gating.
- core (`core-conformance`): run through the adapter in `packages/runtime/conformance/adapter.ts`. All 87 scenarios pass, including the 16 that build their controller from a genre pack (`conformance/pack.ts`). A test also runs the corpus at four update step sizes and expects the same results (`conformance/step-size.test.ts`).
- behaviour (`behavioral-conformance`): async activation, prediction and RNG. All 90 scenarios are `unsupported`.

`baseline.json` lists the core and behaviour scenarios expected to pass. The run fails on a regression or on a pass that is not listed, so the list only grows. The last line reads `baseline: ok`.

The pack adapter refuses a scenario, rather than guessing, when an effect in the pack uses a field outside the core shape (an engine seam or a multi-controller feature), or when an `AttributeBased` magnitude is not constant for the whole scenario. The runtime itself drops nothing; these refusals live only in `conformance/pack.ts`.

What the harness does not do: it does not run the official Python runners. It writes `conformance/out/observed-{core,behavior}.json` for supported scenarios only, while the official runners' `--results` need every scenario.

## What the runtime refuses

The runtime throws, naming the field, instead of ignoring what it cannot model (`src/gc/effects.ts`, `normalizeEffect`; `src/gc/from-config.ts`):

- effect fields `Executions`, `Area`, `GrantedAbilities`, and any unknown field;
- magnitude types other than `ScalableFloat` and `AttributeBased` on a modifier, such as `SetByCaller` and `CustomCalculation`;
- a `ScalableFloat` with a `Curve`, or any field beyond `Value`;
- an `AttributeBased` `Period`;
- controller configuration errors: unknown attribute sets, an attribute declared by two sets, a missing set dependency (§6.4), an override of an attribute the set does not declare, a bad `ActiveEffects` entry;
- `AttributeOverrides` naming an attribute the controller does not register.

`EffectTags`, `GameplayCues` and `Metadata` are accepted and have no effect.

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
- Generated effects have names in angle brackets, which no entity can use: `<OwnedTags>`, `<StartupTags>`, `<Region NAME GrantedTags>`.

## Versions

All pins live in the `catalog:` of `pnpm-workspace.yaml`, with an override forcing a single `three`. Bump `three`, `@types/three`, `@react-three/fiber` and `@react-three/rapier` together. Check with `pnpm why three` (one version).

`minimumReleaseAgeExclude` in `pnpm-workspace.yaml` exempts the exact version of `@ugas/spec` 1.0.0-draft.16 from pnpm's release-age guard, because it was published recently. Remove the entry once it ages. No other package is exempt: pin versions old enough to pass the guard.

## Known limits

- Scene `Extends` is ignored.
- Placements with `Enabled: false` are skipped.
- Effects are only self-applied, so `Source` and `Target` in an `AttributeBased` magnitude read the same controller. There is no instigator and no effect level.
- The headless host has no gravity and no collisions.
- The mover is the only movement. Bodies pushed by the player keep sliding for a while; there is no damping.
- The viewer bundle is one large chunk (about 3.5 MB); Vite warns on build.

## Spec status

The pin stays on the latest released `@ugas/spec` (1.0.0-draft.16). Spec fixes land upstream between releases. ugas-js already follows these answers, all merged on `jbltx/ugas` main and not released yet:

- Keyboard names for §11.4: [jbltx/ugas#162](https://github.com/jbltx/ugas/pull/162).
- Capsule regions (§17.4): `P0` and `P1` are offsets from `Origin`. [jbltx/ugas#161](https://github.com/jbltx/ugas/pull/161).
- Base Values are not clamped at construction, and a queued instance is ordered from when it starts running: [jbltx/ugas#164](https://github.com/jbltx/ugas/pull/164).
- Skipped modifiers, rejected applications, evaluation of a queued application when it is made, `AttributeOverrides` on an unregistered attribute as a load error, and the arena example registering Health: [jbltx/ugas#165](https://github.com/jbltx/ugas/pull/165).
- Startup order (§18.2), a shape's surface is inside, entries before exits in one region evaluation, and region filters test every tag held: [jbltx/ugas#166](https://github.com/jbltx/ugas/pull/166).
- A cost that cannot be worked out is not affordable (§8.3): the cost check answers false, without throwing, for a cost modifier on an unregistered attribute or a magnitude it cannot evaluate. And two regions, or a region and an ability, applying the same `RunInMerge` effect share one instance, so the first exit removes it for both; regions that can overlap should use `RunInParallel`. [jbltx/ugas#170](https://github.com/jbltx/ugas/pull/170).

The core corpus on spec main has 91 scenarios (the pinned package has 87). All 91 pass when run from a spec checkout; the baseline follows the pinned package.

Still open:

- Our arena copy predates the upstream fix of the example. Re-copy it at the next pin bump. The next draft also removes the standalone `attribute` entity type ([jbltx/ugas#169](https://github.com/jbltx/ugas/pull/169)), which makes `games/arena/entities/mana_attribute.yaml` invalid; the re-copy covers it.
- Series E (`conformance/engine` on spec main: several controllers, source and target, ability activation) is not run. It needs abilities and cross-controller applications.
