---
"@ugas/runtime": minor
"@ugas/viewer": patch
---

[Added] Scene unload (§18.3, §4.3): `world.unload()` destroys every instance of the world in creation order, one whole cleanup after another, then tears down the regions; no region exit is reported. Requested inside an operation, it is carried out when the outermost operation completes. A second call does nothing. A controller kept in the world's group outside the world is not destroyed. The unloaded world holds nothing: no instance, region or spawn point in the snapshot; `advance` and the input calls work, a call naming an instance throws as for an unknown one, and `save()` and `load()` throw. `ViewerPort.unload()`, `PlaytestHost.unload` and a `{ "unload": true }` playtest step are new; the headless host and the browser hook (`window.ugas.unload()`) run it, and the viewer removes the bodies, region meshes and spawn markers.
