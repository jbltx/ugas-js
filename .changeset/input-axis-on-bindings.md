---
"@ugas/runtime": patch
---

[Fixed] An axis Action's value comes only from its bindings that are on (§11.10 "One value per Action"): a hidden binding, one latched until release and one still in its hold give zero, and the mover no longer moves on them; `InputRouter.vectorValue` takes the player. The `Custom` response curve works on vectors and on one component as §11.6 now says (ascending `In`, sign kept), and bad `CurvePoints` are `data-refused`. A Digital or Axis1D binding on a vector Device Input such as `Gamepad.LeftStick` is now `data-refused` instead of never turning on.
