---
"@ugas/runtime": minor
"@ugas/viewer": minor
---

[Changed] The pin moves to `@ugas/spec` 1.0.0-draft.32, and the runtime reads the new data format only.
**Breaking for data and saves:** every document property name is lowerCamelCase (`durationPolicy`, `grantedTags`, `ownerActorId`); an attribute's `min` and `max` replace the `Clamping` block, an ability's six tag lists sit at its top level, and a controller's `GrantedAbilities` is `abilities`. Convert a game folder with `npx -p @ugas/spec ugas-migrate <folder>`, and a save with `convertDocument(save, 'gc_snapshot' | 'world_save')` from `@ugas/spec/format`. `loadGame` and the save loaders say so when they are given the old format.
**Breaking for the API:** every exported type that mirrors a document has the new names (`GCSnapshot`, `ActiveEffectRecord`, `WorldSave`, attribute definitions as `{ name, baseValue, min?, max? }`), a calculation returns its results as `{ attribute, operation, magnitude }`, `CompositeSlot` values are lower case, and refusal messages quote the new key names. The fields of the §14.5 advance report (`Owner`, `Record`, `FirstAt`, `Period`, `Count`, `OnApplication`, `At`, `Effects`) keep their names.

[Added] A document may name its type with `kind`, which decides over `$schema` (§1.3). A reader refuses a document whose `kind` names another type than the one it reads. `loadGame` returns `notes` for a `kind` whose `$schema` is not that kind's schema, and `ugas-play validate` prints them; a note never fails a load. `isEffectDefinition` and `isAbilityDefinition` tell a normalized definition from a raw document.
