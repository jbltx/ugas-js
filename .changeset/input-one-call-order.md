---
"@ugas/runtime": patch
---

[Changed] When one input call turns several Actions on or off, their edges now trigger by Action Set (descending `Priority`, then `Name`), then by binding declaration order, as §11.10 "One call, several Actions" says. Before, they followed Action declaration order.
