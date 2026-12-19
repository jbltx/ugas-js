---
"@ugas/runtime": patch
---

[Changed] An input outside the §11.4 catalogue (`Custom` or `Touch`) reports the number of components the host declares with the new `inputComponents` world option (`createWorld(game, scene, { inputComponents: { 'MyPad.Stick': 2 } })`, 1 to 3), and one when it declares nothing; the count is no longer guessed from the input's name. It decides axis bindings on one vector input, the refusal of a vector input on a Digital or Axis1D binding, `ComponentMismatch` and the saved remaps a load drops. A declared vector from a `Custom` device now works instead of being `not-implemented`. Declaring a catalogued input with another count than its own throws at creation.
