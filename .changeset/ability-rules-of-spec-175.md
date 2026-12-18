---
'@ugas/runtime': patch
---

[Fixed] Abilities follow the rules stated by [jbltx/ugas#175](https://github.com/jbltx/ugas/pull/175).

- **A grant never blocks or cancels itself.** `BlockAbilitiesWithTags` and `CancelAbilitiesWithTags` act on other grants only.
- **Bad cost or cooldown.** A `Cost` that is not `Instant`, or a `Cooldown` that breaks the cooldown rule, refuses the grant with the reason. It no longer fails at the first Commit.
- **`WaitAny` children.** An instantaneous task is refused as a child. Children stop activating at the first one that completes at once.
