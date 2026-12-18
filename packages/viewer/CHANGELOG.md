# @ugas/viewer

## 0.3.0

### Minor Changes

- 2c4e8b4: [Added] Gameplay Cues (§12). An effect's `GameplayCues` fire `Execute` on an Instant application and on each periodic execution, and `Add`/`Remove` when the count of active effects carrying the tag on a controller goes 0 → 1 / 1 → 0. Cues are plain data and never change gameplay: `ControllerGroup.drainCues()`, `world.drainCues()`, `snapshot.cues` for the last tick, and in a playtest observation the cues since the previous one. The viewer shows each cue on its instance with a ring coloured by its tag and lists the last few in the HUD; `window.ugas.drainCues()` returns them.

### Patch Changes

- 396598c: [Changed] Gameplay Cues follow the merged §12.4 notification rules: every cue carries the instigator of the effect instance that caused it (`source`), also on a periodic execution, a queued instance's start and a `Remove`, and none for a region's application (`applyEffect(..., { source: null })`). A cue now also carries the instance's `level`. The viewer HUD shows the level. A controller checkpoint keeps each instance's instigator; an older checkpoint restores none.
- 9784b8b: [Changed] The replay page and the game viewer load as separate chunks, so `?replay=1` no longer downloads three.js or rapier.
- Updated dependencies [53da83d]
- Updated dependencies [396598c]
- Updated dependencies [9bb3bd4]
- Updated dependencies [2c4e8b4]
- Updated dependencies [942b9a3]
- Updated dependencies [f276977]
- Updated dependencies [9288966]
- Updated dependencies [6f07cfc]
- Updated dependencies [17372d1]
- Updated dependencies [3de5ed5]
- Updated dependencies [a5ac356]
  - @ugas/runtime@0.3.0

## 0.2.0

### Minor Changes

- eaae551: [Added] A replay page (`?replay=1`) that loads a saved grade result from a file, a drop, `?result=<url>` or `window.ugasReplay.load`, and steps through its run trace: events, every controller's state with the changes marked, and the checks with their times. `window.ugasReplay` gives agents the same positions as plain data.

### Patch Changes

- Updated dependencies [468f70c]
- Updated dependencies [699b0bf]
- Updated dependencies [435238e]
- Updated dependencies [aaa9078]
- Updated dependencies [d603325]
- Updated dependencies [435238e]
  - @ugas/runtime@0.2.0

## 0.1.0

### Minor Changes

- 59aaae4: [Added] The headless runtime and the fixed viewer, up to milestone 3.
  
  - **Runtime.** Game data is loaded and validated against `@ugas/spec`. A scene becomes a world of Gameplay Controllers with attributes, tags, effects, regions, abilities, ability tasks, spatial targeting, the default team model and input routing.
  - **Playtest.** A script of `set`, `advance` and `observe` steps runs headless from the CLI or in the browser through `window.ugas`, with the same result on every run.
  - **Viewer.** Placements, regions and a HUD drawn from the runtime snapshot. It writes to the runtime only through anchor poses and raw input.

### Patch Changes

- 59aaae4: [Changed] The runtime targets `@ugas/spec` `1.0.0-draft.17`.
  
  - **Teams from data.** A controller's team comes from its configuration's `Team`, and a placement's `Team` replaces it. The snapshot carries `team`, and the HUD shows it.
  - **Controlled instance.** It is the placement with `PlayerIndex: 0`. The `Faction.Player` tag no longer marks it.
  - **Corpora.** The engine series is loaded from the package. Core is 91 scenarios.
- Updated dependencies [59aaae4]
- Updated dependencies [59aaae4]
- Updated dependencies [59aaae4]
- Updated dependencies [41a371b]
- Updated dependencies [3e36283]
- Updated dependencies [41a371b]
- Updated dependencies [59aaae4]
  - @ugas/runtime@0.1.0
