---
"@ugas/runtime": patch
"@ugas/viewer": patch
---

[Fixed] In a pack scenario, an `activate` entry or an `active` check of an ability a timeline `grant` entry grants is played against the grants of its instant, so it uses the grant's level instead of failing with `scenario-missing` before the run.
