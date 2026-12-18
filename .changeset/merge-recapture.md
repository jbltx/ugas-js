---
"@ugas/runtime": patch
---

[Fixed] A `RunInMerge` re-application evaluates every magnitude again, as a new application does (§9.6, §9.4.2): a `Snapshot` `AttributeBased` magnitude is captured again from the latest application's context, and a live one reads the latest application's source from then on. Before, only curve magnitudes changed on a merge. The instance keeps its place in application order and its end time rule.
