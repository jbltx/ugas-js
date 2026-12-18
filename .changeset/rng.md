---
"@ugas/runtime": minor
---

[Added] `DeterministicRng`, the UGAS deterministic RNG (profile `ugas-pcg32-v1`, §9.5.1): raw words, `nextFloat()`, unbiased `nextInt(min, max)`, and `save()` / `restore()` of state and draw cursor with 64-bit values as decimal strings. The behaviour conformance fixtures of model `rng` now pass. Effects and abilities do not draw from it yet.
