# ugas-js

The JavaScript/TypeScript implementation of [UGAS](https://github.com/jbltx/ugas).

Milestone 1 is a small engine: a headless runtime, a three.js viewer, a sample game and an agent playtest loop. No UGAS pillar is implemented yet. Tags and attributes are placeholders until the pillars land.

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
  - The rest follows the keyboard catalogue proposed for §11.4 in [jbltx/ugas#162](https://github.com/jbltx/ugas/pull/162), not released yet: `Key.F1`..`Key.F12`, `Key.Enter`, `Key.Tab`, `Key.Backspace`, `Key.Delete`, `Key.Insert`, `Key.Home`, `Key.End`, `Key.PageUp`, `Key.PageDown`, `Key.CapsLock`, Left/Right `Shift`, `Ctrl`, `Alt`, `Meta` (`Key.LeftCtrl`), `Key.UpArrow` and the other arrows, `Key.Minus`, `Key.Equals`, `Key.LeftBracket`, `Key.RightBracket`, `Key.Backslash`, `Key.Semicolon`, `Key.Quote`, `Key.Comma`, `Key.Period`, `Key.Slash`, `Key.Backquote`, `Key.Numpad0`..`Key.Numpad9`, `Key.NumpadAdd`, `Key.NumpadSubtract`, `Key.NumpadMultiply`, `Key.NumpadDivide`, `Key.NumpadDecimal`, `Key.NumpadEnter`.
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

A snapshot has `tick`, `time`, `scene`, `instances[]` (`id`, `controller`, `position`, `rotation`, `tags`, `attributes`, `controlled`, `intent.velocity`), `regions[]`, `spawnPoints[]` and `actions`.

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
- Gameplay randomness will come only from the UGAS §9.5.1 generator when it lands.

## Conformance

```sh
pnpm -s conformance
```

It runs the three corpora shipped in `@ugas/spec` and prints a scoreboard per series:

- schema (`conformance`): the loader's validator must accept every `valid/` file and reject every `invalid/` file. This one is gating.
- core (`core-conformance`) and behaviour (`behavioral-conformance`): run through the adapter in `packages/runtime/conformance/adapter.ts`. In milestone 1 every scenario is `unsupported`.

`baseline.json` lists the core and behaviour scenarios expected to pass. The run fails on a regression or on a pass that is not listed, so the list only grows as pillars land.

What the harness does not do: it does not run the official Python runners. It writes `conformance/out/observed-{core,behavior}.json` for supported scenarios only, while the official runners' `--results` need every scenario.

## Versions

All pins live in the `catalog:` of `pnpm-workspace.yaml`, with an override forcing a single `three`. Bump `three`, `@types/three`, `@react-three/fiber` and `@react-three/rapier` together. Check with `pnpm why three` (one version).

`minimumReleaseAgeExclude` in `pnpm-workspace.yaml` exempts the exact version of `@ugas/spec` 1.0.0-draft.16 from pnpm's release-age guard, because it was published recently. Remove the entry once it ages. No other package is exempt: pin versions old enough to pass the guard.

## Known limits

- Scene `Extends` is ignored.
- Attribute set defaults are not merged into instance attributes. Only controller config base values and `AttributeOverrides` show.
- Tags and attributes are placeholders until the pillars land. Regions apply no effects or tags yet.
- The mover is the only movement. Bodies pushed by the player keep sliding for a while; there is no damping.
- The viewer bundle is one large chunk (about 3.7 MB); Vite warns on build.

## Open spec questions

- Capsule regions (§17.4, `schemas/scene.yaml`): the spec calls `Origin` the "capsule reference point" and `P0`/`P1` the "capsule endpoints", while `OverlapCapsule(p0, p1, ...)` takes world points. The viewer reads `P0`/`P1` as offsets from `Origin`, because otherwise `Origin` has no role. [jbltx/ugas#161](https://github.com/jbltx/ugas/pull/161) proposes that same reading; drop this entry once it is released.
