---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Added] `longForm(document, type?)` returns the long form of a UGAS document: every short form of the pinned spec written out (§4.6, §7.6, §9.4.2, §18.2), by the spec's own `longForm`. The type comes from `type`, else the document's `kind`, else its `$schema`; a document of no known type is returned as it is. `longEntry` and `longMagnitude` are exported too.
