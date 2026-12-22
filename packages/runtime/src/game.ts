import { parseAllDocuments } from 'yaml';
import { checkReferences, schemaType } from '@ugas/spec/references';
import { validateEntity } from './validate.ts';
import { checkYamlPortability } from './yaml-portability.ts';

export interface SourceFile {
  path: string;
  text: string;
}

export interface Issue {
  path: string;
  message: string;
}

/** An entity as parsed from YAML. Fields follow the UGAS schemas. */
export type Entity = Record<string, any>;

/**
 * A controller's `AttributeSets`, `GrantedAbilities` or `StartupEffects` entry in its long form
 * (§4.6): a string is the entry with only `key` (`Name`, `AbilityClass` or `EffectClass`). Any
 * other value is returned as it is.
 */
export function longEntry(entry: unknown, key: 'Name' | 'AbilityClass' | 'EffectClass' | 'Tag'): unknown {
  return typeof entry === 'string' ? { [key]: entry } : entry;
}

/** §9.4.2: a number magnitude `n` is `{ Type: ScalableFloat, Value: n }`; anything else is as written. */
export function longMagnitude(value: unknown): unknown {
  return typeof value === 'number' ? { Type: 'ScalableFloat', Value: value } : value;
}

export interface Game {
  /** Every entity, in file then document order. */
  entities: { path: string; entity: Entity }[];
  /** byType[schemaType][Name] -> entity. Entities without `Name` are only in `entities`. */
  byType: Record<string, Record<string, Entity>>;
}

export function loadGame(files: SourceFile[]): { game: Game; issues: Issue[] } {
  const issues: Issue[] = [];
  const entities: Game['entities'] = [];
  const byType: Game['byType'] = {};

  for (const file of files) {
    // §1.3: a UGAS YAML document reads the same under YAML 1.1 and 1.2.
    issues.push(...checkYamlPortability(file.text, file.path));
    const docs = parseAllDocuments(file.text, { version: '1.1' });
    for (const doc of Array.isArray(docs) ? docs : [docs]) {
      for (const err of doc.errors) issues.push({ path: file.path, message: err.message });
      const entity = doc.toJS() as unknown;
      if (entity == null) continue; // empty document
      if (!validateEntity(entity)) {
        for (const err of validateEntity.errors ?? []) {
          issues.push({ path: file.path, message: `${err.instancePath || '/'} ${err.message ?? 'is invalid'}` });
        }
        continue;
      }
      const e = entity as Entity;
      entities.push({ path: file.path, entity: e });
      const type = schemaType(e);
      if (type && typeof e.Name === 'string') (byType[type] ??= {})[e.Name] = e;
    }
  }

  issues.push(...checkReferences(entities));
  return { game: { entities, byType }, issues };
}

/**
 * The game's `curve` entities, in file then document order (§9.4.2). Two of one `Name` are both
 * listed, so the curve table refuses the name instead of keeping the last.
 */
export function gameCurves(game: Game): Entity[] {
  return game.entities.filter(({ entity }) => schemaType(entity) === 'curve').map(({ entity }) => entity);
}
