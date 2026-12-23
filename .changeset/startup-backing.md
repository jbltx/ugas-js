---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Changed] A core pack scenario no longer refuses an `AttributeBased` magnitude whose backing attribute only the controller's startup effects write, when that value is fixed from tick 0: each writer is Instant or an Infinite effect nothing can end, has static magnitudes, and nothing else applies it.
