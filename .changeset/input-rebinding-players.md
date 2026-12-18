---
"@ugas/runtime": minor
---

[Added] Remapping (§11.8) and local players (§11.9). `world.remapBinding`, `resetBindings` and `bindingsForAction` change and read binding inputs at run time, honour `bIsRebindable`, and report or swap conflicts in the same set; `getBindingOverrides` and `setBindingOverrides` save and give back remaps as plain data. Each `PlayerIndex` placement is controlled by its own local player, with its own sets, held state, holds and buffer; `setRawInput` and a playtest `set` step take an optional player (0 by default), the mover moves each controlled instance from its own player's `Move`, and the snapshot adds `players` only when a player other than 0 controls an instance.
