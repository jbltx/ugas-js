// longForm (§4.6, §7.6, §9.4.2, §18.2): a short form written out is the same document to the runtime.
import { readFileSync } from 'node:fs';
import { fileUrl, files } from '@ugas/spec';
import { parse, stringify } from 'yaml';
import { describe, expect, test } from 'vitest';
import { createWorld, loadGame, longForm, normalizeEffect, validateEntity, type Entity, type Game } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const V = 'https://ugas.jbltx.com/v1.0.0-draft.31/schemas';
const sf = (Value: number) => ({ Type: 'ScalableFloat', Value });
const freeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null) {
    for (const x of Object.values(v)) freeze(x);
    Object.freeze(v);
  }
  return v;
};

describe('each short form expands', () => {
  test('gameplay_controller (§4.6): string entries, mixed lists, OwnerActor after Name', () => {
    const doc = freeze({
      $schema: `${V}/gameplay_controller.json`, Name: 'GC', AttributeSets: ['Vitals', { Name: 'Move' }],
      GrantedAbilities: ['GA_A', { AbilityClass: 'GA_B', Level: 2 }], StartupEffects: ['GE_A', { EffectClass: 'GE_B' }],
    });
    const out = longForm(doc);
    expect(out).toEqual({
      $schema: `${V}/gameplay_controller.json`, Name: 'GC', OwnerActor: {}, AttributeSets: [{ Name: 'Vitals' }, { Name: 'Move' }],
      GrantedAbilities: [{ AbilityClass: 'GA_A' }, { AbilityClass: 'GA_B', Level: 2 }], StartupEffects: [{ EffectClass: 'GE_A' }, { EffectClass: 'GE_B' }],
    });
    expect(Object.keys(out).slice(0, 3)).toEqual(['$schema', 'Name', 'OwnerActor']);
    expect(longForm({ Name: 'GC', OwnerActor: { Class: 'X' } }, 'gameplay_controller').OwnerActor).toEqual({ Class: 'X' });
  });

  test('scene placements (§18.2)', () => {
    const doc = { $schema: `${V}/scene.json`, Name: 'S', Placements: [{ Controller: 'GC', StartupEffects: ['GE_A', { EffectClass: 'GE_B', Level: 2 }] }, { Controller: 'GC' }] };
    expect(longForm(doc)).toEqual({ ...doc, Placements: [{ Controller: 'GC', StartupEffects: [{ EffectClass: 'GE_A' }, { EffectClass: 'GE_B', Level: 2 }] }, { Controller: 'GC' }] });
  });

  test('gameplay_tag registry (§7.6)', () => {
    expect(longForm({ $schema: `${V}/gameplay_tag.json`, Tags: ['A.B', { Tag: 'C', Description: 'd' }] }).Tags).toEqual([{ Tag: 'A.B' }, { Tag: 'C', Description: 'd' }]);
  });

  test('gameplay_effect number magnitudes (§9.4.2): Modifiers[].Magnitude, Duration, Area.Radius; not Period', () => {
    const doc = {
      Name: 'GE', DurationPolicy: 'HasDuration', Duration: 4, Period: { Period: 1 }, GrantedAbilities: ['GA_X'],
      Area: { Shape: 'Sphere', Radius: 3 }, Modifiers: [{ Attribute: 'H', Operation: 'Add', Magnitude: 1 }, { Attribute: 'H', Operation: 'Add', Magnitude: sf(2) }],
    };
    expect(longForm(doc, 'gameplay_effect')).toEqual({
      ...doc, Duration: sf(4), Area: { Shape: 'Sphere', Radius: sf(3) },
      Modifiers: [{ Attribute: 'H', Operation: 'Add', Magnitude: sf(1) }, { Attribute: 'H', Operation: 'Add', Magnitude: sf(2) }],
    });
  });
});

describe('what is not a short form is untouched', () => {
  const cases: [string, Entity, string?][] = [
    ['an ability', { $schema: `${V}/gameplay_ability.json`, Name: 'GA', GrantedAbilities: ['x'], Duration: 3 }],
    ['a curve', { $schema: `${V}/curve.json`, Name: 'C', Points: [[0, 1]] }],
    ['a snapshot-like object', { Tags: ['A'], StartupEffects: ['GE'], Duration: 2 }],
    ['an unknown $schema', { $schema: 'https://x/other.json', Tags: ['A'], Duration: 2 }],
    ['the type argument over $schema', { $schema: `${V}/gameplay_tag.json`, Tags: ['A'] }, 'curve'],
  ];
  for (const [what, doc, type] of cases) test(what, () => expect(longForm(freeze(doc), type)).toEqual(doc));

  test('the type argument picks the rules', () => {
    expect(longForm({ $schema: `${V}/curve.json`, Tags: ['A'] }, 'gameplay_tag').Tags).toEqual([{ Tag: 'A' }]);
  });
});

describe('copy, idempotence, odd content', () => {
  const docs: [Entity, string][] = [
    [{ Name: 'GC', AttributeSets: ['A'], StartupEffects: ['E'] }, 'gameplay_controller'],
    [{ Name: 'GE', Duration: 2, Modifiers: [{ Magnitude: 1 }] }, 'gameplay_effect'],
    [{ Placements: [{ StartupEffects: ['E'] }] }, 'scene'],
    [{ Tags: ['A'] }, 'gameplay_tag'],
  ];
  test('returns a new document, input unchanged, and is idempotent', () => {
    for (const [d, t] of docs) {
      const before = structuredClone(d);
      const once = longForm(freeze(d), t);
      expect(d).toEqual(before);
      expect(once).not.toBe(d);
      expect(longForm(once, t)).toEqual(once);
    }
  });

  test('a deep copy even with no change', () => {
    const d = { $schema: `${V}/curve.json`, Points: [[0, 1]] };
    const out = longForm(d);
    expect(out.Points).not.toBe(d.Points);
  });

  test('odd content does not throw and is copied as it is', () => {
    const odd: [unknown, string][] = [
      [{ AttributeSets: 'A', GrantedAbilities: [null, 3, true, ['x']], StartupEffects: {} }, 'gameplay_controller'],
      [{ Duration: true, Area: 'x', Modifiers: 'm' }, 'gameplay_effect'],
      [{ Duration: null, Area: { Radius: '3' }, Modifiers: [null, 2, { Magnitude: false }] }, 'gameplay_effect'],
      [{ Placements: [null, 'p', { StartupEffects: 'E' }] }, 'scene'],
      [{ Placements: 'p' }, 'scene'],
      [{ Tags: [null, 1] }, 'gameplay_tag'],
    ];
    for (const [d, t] of odd) {
      const out = longForm(d as Entity, t) as Record<string, unknown>;
      for (const [k, v] of Object.entries(d as object)) expect(out[k]).toEqual(v);
    }
    for (const v of [null, 3, 'x', [1, 2], undefined]) expect(longForm(v as unknown as Entity, 'gameplay_controller')).toEqual(v);
  });
});

describe('the spec corpus', () => {
  const valid = files({ kind: 'conformance' }).filter((r) => r.path.startsWith('conformance/valid/'));
  const read = (path: string) => parse(readFileSync(fileUrl(path), 'utf8'), { version: '1.1' }) as Entity;

  test('the corpus is there', () => expect(valid.length).toBeGreaterThan(0));
  for (const r of valid) {
    test(`the long form of ${r.path} is still valid`, () => {
      const out = longForm(read(r.path));
      expect(validateEntity(out), JSON.stringify(validateEntity.errors)).toBe(true);
    });
  }

  test('the four short-form files have no short form left', () => {
    const doc = (name: string) => longForm(read(`conformance/valid/${name}`)) as Record<string, any>;
    const noString = (list: unknown[]) => expect(list.some((e) => typeof e === 'string')).toBe(false);
    const c = doc('controller_short_forms.yaml');
    noString(c.AttributeSets); noString(c.GrantedAbilities); noString(c.StartupEffects);
    expect(c.OwnerActor).toEqual({});
    const e = doc('effect_number_magnitudes.yaml');
    expect(typeof e.Duration).toBe('object');
    for (const m of e.Modifiers) expect(typeof m.Magnitude).toBe('object');
    noString(doc('tag_registry_short_forms.yaml').Tags);
    for (const p of doc('scene_placement_short_forms.yaml').Placements) noString(p.StartupEffects);
  });
});

describe('the runtime reads the long form as the short form', () => {
  test('normalizeEffect of a number-magnitude effect', () => {
    const effects = [
      { Name: 'GE_A', DurationPolicy: 'HasDuration', Duration: 4, Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: 1 }] },
      { Name: 'GE_B', DurationPolicy: 'Instant', Area: { Shape: 'Sphere', Radius: 2.5 }, Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: -3 }] },
      { Name: 'GE_C', DurationPolicy: 'Infinite', Period: { Period: 1 }, Modifiers: [{ Attribute: 'Health', Operation: 'Add', Magnitude: 0.5 }] },
    ];
    for (const e of effects) expect(normalizeEffect(longForm(e, 'gameplay_effect'))).toEqual(normalizeEffect(e));
  });

  test('a game written with short forms plays as its longForm, through loadGame', () => {
    const doc = (type: string, body: string) => `$schema: ${V}/${type}.json\n${body}`;
    const text = [
      doc('gameplay_tag', 'Tags:\n  - State.Slimy\n'),
      doc('gameplay_effect', 'Name: GE_Regen\nDurationPolicy: HasDuration\nDuration: 4\nModifiers:\n  - Attribute: Health\n    Operation: Add\n    Magnitude: 1\n'),
      doc('gameplay_effect', 'Name: GE_Armor\nDurationPolicy: Infinite\nModifiers:\n  - Attribute: Armor\n    Operation: Add\n    Magnitude: 2\n'),
      doc('gameplay_controller', [
        'Name: Slime',
        'AttributeSets:', '  - VitalStatsSet', '  - Name: CombatStatsSet\n    Attributes:\n      - Name: Armor\n        BaseValue: 3',
        'GrantedAbilities:', '  - FireballAbility', '  - AbilityClass: FireballAbility\n    Level: 2\n    InputID: Fire',
        'StartupEffects:', '  - GE_Regen', '  - EffectClass: GE_Armor\n    Level: 1',
        'OwnedTags:\n  - State.Slimy', '',
      ].join('\n')),
      doc('scene', 'Name: Meadow\nPlacements:\n  - Controller: Slime\n    InstanceId: slime-1\n    StartupEffects:\n      - GE_Regen\n      - EffectClass: GE_Armor\n        Level: 2\n'),
    ].join('---\n');
    const short = loadGame([...arenaFiles(), { path: 'slime.yaml', text }]);
    expect(short.issues).toEqual([]);

    // Every entity re-written as its long form, file by file, and loaded again.
    const byPath = new Map<string, Entity[]>();
    for (const { path, entity } of short.game.entities) byPath.set(path, [...(byPath.get(path) ?? []), longForm(entity)]);
    const longFiles = [...byPath].map(([path, ents]) => ({ path, text: ents.map((e) => stringify(e)).join('---\n') }));
    expect(longFiles.find((f) => f.path === 'slime.yaml')!.text).toContain('Value: 4');
    const long = loadGame(longFiles);
    expect(long.issues).toEqual([]);

    const play = (game: Game) => {
      const w = createWorld(game, 'Meadow');
      const at0 = JSON.parse(JSON.stringify(w.getSnapshot()));
      w.advance(5);
      return JSON.parse(JSON.stringify({ at0, at5: w.getSnapshot(), save: w.save() }));
    };
    const a = play(short.game);
    expect(play(long.game)).toEqual(a);
    expect(a.at0.instances[0].attributes.Armor).toBe(3 + 2 + 2);
  });
});

test('an object that is not plain data (a YAML timestamp) is kept, not emptied', () => {
  const when = new Date(0);
  const out = longForm({ $schema: 'https://ugas.jbltx.com/v1.0.0-draft.31/schemas/gameplay_effect.json', Name: 'E', Metadata: { When: when } });
  expect(out.Metadata.When).toBe(when);
});

