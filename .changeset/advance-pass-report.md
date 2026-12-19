---
"@ugas/runtime": patch
---

[Fixed] The scenario driver's comparison understands `"report": true` on `executions`, `saved` and `missed` checks (the spec's advance pass, §14.5): a reported check asserts no value, a reported document is still checked as any saved document, and each entry of a reported list needs its `effect` and a positive `count`. `gradeScenario` still validates against the pinned format, which does not know `report` yet.
