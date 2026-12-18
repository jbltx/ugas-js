# @ugas/viewer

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
