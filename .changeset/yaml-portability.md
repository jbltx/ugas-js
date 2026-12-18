---
"@ugas/runtime": minor
---

[Added] `loadGame` checks that each YAML file reads the same under YAML 1.1 and the YAML 1.2 core schema (§1.3, "Data Formats"), following the spec's `scripts/check_yaml_portability.py`. A plain scalar that does not, such as `yes`, `y`, `010`, `1_000`, `1:30`, `0b1`, `0o17`, `-0x1F`, `1e3`, a date or a `<<` merge key, is an issue naming the file, the line and column, and the text. `checkYamlPortability` and `portabilityProblem` are exported.
