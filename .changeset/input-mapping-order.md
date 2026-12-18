---
"@ugas/runtime": patch
---

[Changed] Within an Action Set, the bindings of the PC input mapping now come before those of the mapping with no `Platform`, each in declaration order, whatever the file or load order. This decides edge order in one input call, hold order and consumption ties. A game has at most one mapping per `ActionSet` and `Platform` pair: a repeated pair gives no bindings and is listed in `refusedBindings` as `data-refused`, with no `action`. `RefusedBinding.action` is now optional.
