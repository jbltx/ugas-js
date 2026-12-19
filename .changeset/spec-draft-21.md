---
"@ugas/runtime": minor
---

[Changed] The runtime follows `@ugas/spec` `1.0.0-draft.21`. The grading API grades the grant scenarios: series H, `S45` to `S53`, `G17`, `G18`, and the ability scenarios `E37` to `E52`. A pack world's run trace lists its grants: the controller's `GrantedAbilities` are made at creation, so they are in the `initial` state, and every state carries `grants`. A pack effect's `GrantedAbilities` is kept, and a pack world with one controller takes a `grant` entry and a `grants` check. A `grants` check lists a grant held by an instance no timeline entry applied (a startup effect's, a region's) with `held_by: null`. `controllerFromConfig` records the controller's state again for a run trace once its configuration grants are made. All 171 core scenarios and all 52 engine scenarios pass.
