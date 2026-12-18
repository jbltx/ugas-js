---
'@ugas/runtime': minor
'@ugas/viewer': patch
---

[Changed] The runtime targets `@ugas/spec` `1.0.0-draft.17`.

- **Teams from data.** A controller's team comes from its configuration's `Team`, and a placement's `Team` replaces it. The snapshot carries `team`, and the HUD shows it.
- **Controlled instance.** It is the placement with `PlayerIndex: 0`. The `Faction.Player` tag no longer marks it.
- **Corpora.** The engine series is loaded from the package. Core is 91 scenarios.
