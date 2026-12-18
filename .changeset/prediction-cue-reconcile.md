---
"@ugas/runtime": patch
---

[Fixed] A prediction rollback no longer leaves looping cues stale (§13.8.5, §12.4). After `PredictionClient` installs a state quietly (an update and its replay, a discard, a reconnect, a re-applied cancellation), it compares each controller's cue counts with those before: `Add` when a tag's count went from 0 to at least 1, with the context of the first-activated instance carrying it, and `Remove` when it went to 0, with the context it had before. A replay still sends no `Execute`.
