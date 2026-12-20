---
"@ugas/runtime": patch
"@ugas/viewer": patch
---

[Changed] The scenario driver compares `effect` in a `cues` entry, and `effect` and `level` in an `active_cues` entry, only when the expected entry has them (§12.4). The observation still carries them.
