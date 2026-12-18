---
'@ugas/runtime': minor
---

[Changed] Input follows §11.10 "Input and Time" of [jbltx/ugas#179](https://github.com/jbltx/ugas/pull/179).

- **Chords.** Several `Inputs` of one `Digital` binding must all be on. Several bindings of one Action are alternatives. Axis and composite bindings are on when one input is.
- **`WhileHeld`.** It triggers when the Action turns on, then once at each later update while it is on.
- **Set changes.** A set that becomes active under a held input keeps the Action off until the next press. A set that stops being active turns its Actions off without `OnReleased`, and `WaitInputRelease` completes.
- **Equal priority.** The set whose `Name` comes first in ordinal order wins.
