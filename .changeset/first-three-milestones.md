---
'@ugas/runtime': minor
'@ugas/viewer': minor
---

[Added] The headless runtime and the fixed viewer, up to milestone 3.

- **Runtime.** Game data is loaded and validated against `@ugas/spec`. A scene becomes a world of Gameplay Controllers with attributes, tags, effects, regions, abilities, ability tasks, spatial targeting, the default team model and input routing.
- **Playtest.** A script of `set`, `advance` and `observe` steps runs headless from the CLI or in the browser through `window.ugas`, with the same result on every run.
- **Viewer.** Placements, regions and a HUD drawn from the runtime snapshot. It writes to the runtime only through anchor poses and raw input.
