---
"@ugas/runtime": patch
"@ugas/viewer": patch
---

[Changed] A scene with two regions of the same `Name` is refused (§17.4, §18.5): `createWorld` throws a `SceneRefusedError` and creates nothing. A save names a region by its `Name`, so the two could not be told apart.
