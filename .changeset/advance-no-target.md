---
"@ugas/runtime": patch
---

[Added] `advanceSnapshot` takes an optional `game`: given, a set name the game data does not have, or an Attribute listed under a set whose definition does not have it, is refused `unknown-reference` (§14.4.1). The scenario driver passes it for a pack scenario. [Changed] `advanceSnapshot` without `options.load` no longer refuses a snapshot naming an attribute set or attribute the controller does not register, nor one lacking the Base Value of an attribute the controller registers: a lone snapshot names no target, so the load checks it. The scenario driver's `advance` entry no longer passes the scenario controller as a target, so it does not check `OwnerActorID` (§14.5). The entries stay in the advanced snapshot as saved. `advanceWorldSave` is unchanged.
