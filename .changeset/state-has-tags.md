---
"@ugas/runtime": patch
"@ugas/viewer": patch
---

[Added] The scenario driver reads `has_tags` on a `state` check: each listed tag must be held, its `AllTagCounts` at least 1, whatever its count (§7.2, §7.3).
