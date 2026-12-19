# @ugas/viewer

## 0.4.0

### Minor Changes

- 7f81f06: [Added] The browser hook runs `save`, `load` (with `elapsed`) and `destroy` playtest steps: `window.ugas.save()`, `load(data, { elapsed? })` and `destroy(id)`, with the headless host's meaning. After a load each body moves to its loaded pose at rest, and bodies are created or removed for instances that exist again or no longer exist; after a destroy the instance's body goes. Physics state (velocities, contacts) is not saved. `ViewerPort` gains `save()`, `load(data, options?)` and `destroy(id)`, and `world.load(data, { elapsed })` advances the save by offline time first (§14.5).

### Patch Changes

- 976c126: [Added] Scene unload (§18.3, §4.3): `world.unload()` destroys every instance of the world in creation order, one whole cleanup after another, then tears down the regions; no region exit is reported. Requested inside an operation, it is carried out when the outermost operation completes. A second call does nothing. A controller kept in the world's group outside the world is not destroyed. The unloaded world holds nothing: no instance, region or spawn point in the snapshot; `advance` and the input calls work, a call naming an instance throws as for an unknown one, and `save()` and `load()` throw. `ViewerPort.unload()`, `PlaytestHost.unload` and a `{ "unload": true }` playtest step are new; the headless host and the browser hook (`window.ugas.unload()`) run it, and the viewer removes the bodies, region meshes and spawn markers.
- Updated dependencies [674cf76]
- Updated dependencies [8645a46]
- Updated dependencies [141869f]
- Updated dependencies [8645a46]
- Updated dependencies [b373017]
- Updated dependencies [27bc925]
- Updated dependencies [6bcd970]
- Updated dependencies [e1513e5]
- Updated dependencies [a695853]
- Updated dependencies [3631bb6]
- Updated dependencies [ada5c63]
- Updated dependencies [2979fc5]
- Updated dependencies [098254c]
- Updated dependencies [03f0a11]
- Updated dependencies [c5fa9ff]
- Updated dependencies [6a54eb6]
- Updated dependencies [562885a]
- Updated dependencies [736feff]
- Updated dependencies [401c137]
- Updated dependencies [d71ac3c]
- Updated dependencies [ed8e654]
- Updated dependencies [e8164de]
- Updated dependencies [bc55898]
- Updated dependencies [d11154a]
- Updated dependencies [dbd4c0a]
- Updated dependencies [acac12e]
- Updated dependencies [4459456]
- Updated dependencies [3d5b374]
- Updated dependencies [d554f05]
- Updated dependencies [c1cfde9]
- Updated dependencies [55502d9]
- Updated dependencies [28d7749]
- Updated dependencies [1bcdec7]
- Updated dependencies [7f81f06]
- Updated dependencies [792b9cb]
- Updated dependencies [976c126]
  - @ugas/runtime@0.4.0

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
