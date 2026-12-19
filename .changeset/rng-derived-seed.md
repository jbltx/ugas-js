---
"@ugas/runtime": minor
---

[Added] Derived seeds and stream positions as data (§9.5.1, jbltx/ugas#221). `DeterministicRng.deriveSeed()` draws two raw words, high then low, and returns the seed of a child stream as unsigned decimal text, and `derive()` returns that child stream with Sub 0. `DeterministicRng.fromState(data)` rebuilds a stream from the plain `{ profile, state, increment, draws }` that `save()` gives, so it continues with the same words; another profile or a malformed value is refused.
