import { schemaType } from '@ugas/spec/references';
import { longEntry, longMagnitude, type Entity } from './game.ts';

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPlain = (v: unknown): v is Raw => isObj(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
/** A deep copy of plain JSON-like data: objects, arrays, scalars. Any other object (a YAML timestamp) is kept as it is. */
const copy = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(copy) : isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v;

/** Each entry of `obj[field]`, if it is a list, through `f`. Anything else is left as copied. */
function mapList(obj: Raw, field: string, f: (entry: unknown) => unknown): void {
  const list = obj[field];
  if (Array.isArray(list)) obj[field] = list.map(f);
}

function controller(doc: Raw): Raw {
  // §4.6: string entries; an absent OwnerActor is `{}`, put after Name.
  mapList(doc, 'AttributeSets', (e) => longEntry(e, 'Name'));
  mapList(doc, 'GrantedAbilities', (e) => longEntry(e, 'AbilityClass'));
  mapList(doc, 'StartupEffects', (e) => longEntry(e, 'EffectClass'));
  if ('OwnerActor' in doc) return doc;
  if (!('Name' in doc)) return { ...doc, OwnerActor: {} };
  const out: Raw = {};
  for (const [k, v] of Object.entries(doc)) {
    out[k] = v;
    if (k === 'Name') out.OwnerActor = {};
  }
  return out;
}

function effect(doc: Raw): Raw {
  // §9.4.2: Duration, Area.Radius, Modifiers[].Magnitude. Period is a number by its schema.
  if ('Duration' in doc) doc.Duration = longMagnitude(doc.Duration);
  if (isObj(doc.Area) && 'Radius' in doc.Area) doc.Area.Radius = longMagnitude(doc.Area.Radius);
  mapList(doc, 'Modifiers', (m) => (isObj(m) && 'Magnitude' in m ? { ...m, Magnitude: longMagnitude(m.Magnitude) } : m));
  return doc;
}

/**
 * The long form of a UGAS document: every short form of the pinned spec written out (§4.6, §7.6,
 * §9.4.2, §18.2). `type` overrides the document's `$schema`. Returns a new document; the input is
 * not changed. Never validates: content it does not expect is copied as it is.
 */
export function longForm(document: Entity, type?: string): Entity {
  const doc = copy(document);
  if (!isObj(doc)) return doc as Entity;
  switch (type ?? schemaType(doc)) {
    case 'gameplay_controller':
      return controller(doc);
    case 'gameplay_effect':
      return effect(doc);
    case 'gameplay_tag':
      mapList(doc, 'Tags', (e) => longEntry(e, 'Tag'));
      return doc;
    case 'scene':
      // §18.2: a placement's StartupEffects entry.
      mapList(doc, 'Placements', (p) => {
        if (isObj(p)) mapList(p, 'StartupEffects', (e) => longEntry(e, 'EffectClass'));
        return p;
      });
      return doc;
    default:
      return doc;
  }
}
