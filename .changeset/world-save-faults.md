---
"@ugas/runtime": patch
---

[Fixed] A placement with a `Position` has it as its anchor from creation (§18.2 rule 2): `world.save()` writes it for a placement the host never moved, and a load of an entry with no `Position` restores an instance with no anchor (the placement's `Position` is not read), outside every region at the next evaluation. An entry with a `Rotation` and no `Position` is refused `malformed`. [Fixed] The world's time is its group's clock: a save made after the host advanced the group itself (`group.advanceUntil`) writes that `Time`. [Fixed] A world load moves a GC the host keeps outside the world, in the world's group, to the save's `Time` with every tick-time deadline on it shifted by the same amount; applications between it and the world are no longer refused and `world.advance` no longer throws after a load that sets the clock back.
