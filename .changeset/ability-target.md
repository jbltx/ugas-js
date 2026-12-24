---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] An ability's root `target` (§8.7): `ApplyEffectToTarget` and `ApplyEffectToActorsInRadius` take it as their affiliation when they set none (else `ExcludeSelf`), and an activation that names a target outside it fails the new §8.3 check 9 with the reason `Target`, paying nothing. An effect's `area.affiliation` does not fall back to it. Engine scenarios E127 to E132 (132 engine).
