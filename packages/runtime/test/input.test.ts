import { describe, expect, test } from 'vitest';
import { createWorld, loadGame, type World } from '../src/index.ts';

const S = 'https://ugas.jbltx.com/v1.0.0-draft.17/schemas';
const doc = (schema: string, body: string) => `---\n$schema: ${S}/${schema}.json\n${body}`;

/**
 * A small game: controller `Hero` (tags State.Alive) granted `Count` on `inputId`; `Count` applies
 * `Tick` (+1 Hits) to its owner, optionally waiting on WaitInputRelease first. Two placements: the
 * controlled `p` (PlayerIndex 0) and an uncontrolled `q` with the same grants.
 */
function world(opts: {
  actions: string;
  sets: string;
  mappings: string;
  grants?: string;
  tasks?: string;
  extraTags?: string[];
  /** Replaces the two placements' extra fields (YAML lines, indented 4): `p` first, then `q`. */
  placements?: [string, string];
}): World {
  const [pExtra, qExtra] = opts.placements ?? ['    PlayerIndex: 0\n', ''];
  const files = [
    doc('gameplay_tag', `Tags:\n${['State.Alive', 'State.Busy', 'State.Missing'].map((t) => `  - Tag: ${t}\n`).join('')}`),
    doc('attribute_set', 'Name: Stats\nAttributes:\n  - Name: Hits\n    DefaultBaseValue: 0\n'),
    doc('gameplay_effect', 'Name: Tick\nDurationPolicy: Instant\nModifiers:\n  - Attribute: Hits\n    Operation: Add\n    Magnitude: { Type: ScalableFloat, Value: 1 }\n'),
    doc('gameplay_effect', 'Name: Busy\nDurationPolicy: Infinite\nGrantedTags: [State.Busy]\n'),
    doc('gameplay_ability', `Name: Count\nInstancing: Multiple\nTasks:\n${opts.tasks ?? '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n'}`),
    doc('gameplay_controller', `Name: Hero\nOwnerActor: { ActorType: PlayerState }\nAttributeSets:\n  - Name: Stats\nGrantedAbilities:\n${opts.grants ?? '  - AbilityClass: Count\n    InputID: Act\n'}OwnedTags: [State.Alive${(opts.extraTags ?? []).map((t) => ', ' + t).join('')}]\n`),
    doc('scene', `Name: T\nPlacements:\n  - Controller: Hero\n    InstanceId: p\n${pExtra}    Position: [0, 0, 0]\n  - Controller: Hero\n    InstanceId: q\n${qExtra}    Position: [5, 0, 0]\n`),
    opts.actions, opts.sets, opts.mappings,
  ];
  const { game, issues } = loadGame([{ path: 'game.yaml', text: files.join('\n') }]);
  if (issues.length) throw new Error(JSON.stringify(issues));
  return createWorld(game);
}
const action = (name: string, trigger: string) => doc('input_action', `Name: ${name}\nValueType: Digital\nTriggerBehavior: ${trigger}\n`);
const set = (name: string, actions: string[], extra = '') => doc('input_action_set', `Name: ${name}\nActions: [${actions.join(', ')}]\n${extra}`);
/** Each listed entry is one binding (alternatives, §11.10 rule 2); `A+B` is one chord binding of A and B. */
const mapping = (setName: string, binds: Record<string, string[]>) =>
  doc('input_mapping', `ActionSet: ${setName}\nPlatform: PC\nBindings:\n${Object.entries(binds).flatMap(([a, ins]) => ins.map((b) =>
    `  - Action: ${a}\n    Inputs:\n${b.split('+').map((i) => `      - { Device: Keyboard, Input: ${i} }\n`).join('')}`)).join('')}`);
const hits = (w: World, id = 'p') => w.getSnapshot().instances.find((i) => i.id === id)!.attributes.Hits;
const basic = (trigger: string, extra: Partial<Parameters<typeof world>[0]> = {}) => world({
  actions: action('Act', trigger), sets: set('Main', ['Act'], 'ActivationTags: { RequiredTags: [State.Alive] }\n'),
  mappings: mapping('Main', { Act: ['Key.Space', 'Key.E'] }), ...extra,
});

describe('triggers (§11.2)', () => {
  test('OnPressed fires once on the press, not while held, not on release', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Space', 1);
    expect(hits(w)).toBe(0); // processed at the next advance
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('two bindings of one action are alternatives; a second one held adds no press (§11.10 rule 2)', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.E', 0);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('OnReleased fires once on the release', () => {
    const w = basic('OnReleased');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a chord binding is on only while all its inputs are (§11.10 rule 2)', () => {
    const w = basic('OnPressed', { mappings: mapping('Main', { Act: ['Key.LeftShift+Key.1'] }) });
    w.setRawInput('Key.LeftShift', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.LeftShift', 0);
    w.setRawInput('Key.LeftShift', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('WhileHeld fires when the action turns on, then once at each later update (§11.10 rule 4)', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('WhileHeld: a tap between two updates triggers once, at the press (§11.10 rule 4)', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('WhileHeld fires once per advance while held', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.1);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(3);
  });

  test('a press and release between two ticks still triggers OnPressed once', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('OnTap or OnDoubleTap bound to a grant is rejected at load', () => {
    expect(() => basic('OnTap')).toThrow(/OnTap is not implemented/);
    expect(() => basic('OnDoubleTap')).toThrow(/OnDoubleTap is not implemented/);
  });

  test('OnTap with no grant bound to it loads and never triggers', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + action('Tap', 'OnTap'),
      sets: set('Main', ['Act', 'Tap']), mappings: mapping('Main', { Act: ['Key.Space'], Tap: ['Key.T'] }),
    });
    w.setRawInput('Key.T', 1);
    w.setRawInput('Key.T', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });
});

describe('action sets (§11.3)', () => {
  test('a set is active from the controlled instance tags; blocked tags turn it off', () => {
    const on = basic('OnPressed');
    expect(on.getSnapshot().actionSets).toEqual(['Main']);
    const off = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act'], 'ActivationTags: { BlockedTags: [State.Alive] }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
    });
    expect(off.getSnapshot().actionSets).toEqual([]);
    off.setRawInput('Key.Space', 1);
    off.advance(0.1);
    expect(hits(off)).toBe(0);
  });

  test('an action triggers only through an active set that lists it', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'ActivationTags: { RequiredTags: [State.Missing] }\n') + '\n' + set('Other', ['Act']),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
    });
    expect(w.getSnapshot().actionSets).toEqual(['Other']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0); // Other lists Act but binds nothing; Main binds it but is off
  });

  test('the same action in two active sets: the higher Priority set mapping wins', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Low', ['Act'], 'Priority: 0\n') + '\n' + set('High', ['Act'], 'Priority: 5\n'),
      mappings: mapping('Low', { Act: ['Key.Space'] }) + '\n' + mapping('High', { Act: ['Key.E'] }),
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('an active Exclusive set turns off non-exclusive sets at the same or lower priority', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Base', ['Act'], 'Priority: 0\n') + '\n' + set('Modal', ['Act'], 'Priority: 1\nExclusive: true\nActivationTags: { RequiredTags: [State.Alive] }\n'),
      mappings: mapping('Base', { Act: ['Key.Space'] }) + '\n' + mapping('Modal', { Act: ['Key.E'] }),
    });
    expect(w.getSnapshot().actionSets).toEqual(['Modal']);
  });
});

describe('input and time (§11.10)', () => {
  /** `Act` in `Main` (blocked by State.Busy) and `Vehicle` (requires it), each binding the inputs given. */
  const sets = (trigger: string, main: string[], vehicle: string[], tasks?: string) => world({
    actions: action('Act', trigger),
    sets: set('Main', ['Act'], 'ActivationTags: { BlockedTags: [State.Busy] }\n') + '\n' +
      set('Vehicle', ['Act'], 'ActivationTags: { RequiredTags: [State.Busy] }\n'),
    mappings: (main.length ? mapping('Main', { Act: main }) + '\n' : '') + (vehicle.length ? mapping('Vehicle', { Act: vehicle }) : ''),
    ...(tasks && { tasks }),
  });
  const busy = (w: World) => w.controller('p').applyEffect('Busy').handle!;
  const waitRelease = '  - Type: WaitInputRelease\n    Params: { InputID: Act }\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n';

  test('rule 5: a set that becomes active under a held input keeps the action off until the next press', () => {
    const w = sets('OnPressed', [], ['Key.Space']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    w.advance(0.1);
    expect(w.getSnapshot().actionSets).toEqual(['Vehicle']);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('rule 5: WhileHeld does not fire either while latched', () => {
    const w = sets('WhileHeld', [], ['Key.Space']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('rule 6: a set that stops being active turns its action off without OnReleased', () => {
    const w = sets('OnReleased', ['Key.Space'], []);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('rule 6: the action is no longer held, so WaitInputRelease completes', () => {
    const w = sets('OnPressed', ['Key.Space'], [], waitRelease);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(w.getSnapshot().instances[0]!.abilities[0]!.active).toBe(true);
    busy(w);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    expect(w.getSnapshot().instances[0]!.abilities[0]!.active).toBe(false);
  });

  test('rule 6: an action another active set still provides stays on', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'ActivationTags: { BlockedTags: [State.Busy] }\n') + '\n' + set('Other', ['Act'], 'Priority: -1\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }) + '\n' + mapping('Other', { Act: ['Key.Space'] }),
      tasks: waitRelease,
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    expect(w.getSnapshot().actionSets).toEqual(['Other']);
    expect(hits(w)).toBe(0);
    expect(w.getSnapshot().instances[0]!.abilities[0]!.active).toBe(true);
  });

  test('rule 7: equal Priority, the set whose Name comes first in ordinal order wins', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Zeta', ['Act']) + '\n' + set('Alpha', ['Act']),
      mappings: mapping('Zeta', { Act: ['Key.E'] }) + '\n' + mapping('Alpha', { Act: ['Key.Space'] }),
    });
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('rules 1 and 3: every edge triggers, in call order', () => {
    const w = basic('OnPressed');
    for (let i = 0; i < 3; i++) {
      w.setRawInput('Key.Space', 1);
      w.setRawInput('Key.Space', 0);
    }
    w.advance(0.1);
    expect(hits(w)).toBe(3);
  });
});

describe('routing (§11.9)', () => {
  test('WaitInputRelease completes when the held action is released', () => {
    const w = basic('OnPressed', {
      tasks: '  - Type: WaitInputRelease\n    Params: { InputID: Act }\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n',
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const p = () => w.getSnapshot().instances[0]!;
    expect(p().abilities[0]!.active).toBe(true);
    w.advance(0.5);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    expect(p().abilities[0]!.active).toBe(false);
  });

  test('every grant on the action is attempted, in grant order; other InputIDs are not', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + action('Other', 'OnPressed'),
      sets: set('Main', ['Act', 'Other']), mappings: mapping('Main', { Act: ['Key.Space'], Other: ['Key.E'] }),
      grants: '  - AbilityClass: Count\n    InputID: Act\n  - AbilityClass: Count\n    InputID: Other\n  - AbilityClass: Count\n    InputID: Act\n',
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('an uncontrolled instance receives nothing', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(2);
    expect(hits(w, 'q')).toBe(0);
    expect(w.getSnapshot().instances[1]!.abilities).toEqual([{ ability: 'Count', level: 1, inputId: 'Act', active: false }]);
  });

  test('the controlled instance is the placement with PlayerIndex 0, wherever it is declared', () => {
    const w = basic('WhileHeld', { placements: ['', '    PlayerIndex: 0\n'] });
    expect(w.getSnapshot().instances.map((i) => i.controlled)).toEqual([false, true]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(0);
    expect(hits(w, 'q')).toBe(1);
  });

  for (const [name, placements] of [
    ['no PlayerIndex', ['', '']],
    ['only PlayerIndex 1, a player this runtime does not have', ['    PlayerIndex: 1\n', '']],
  ] as const)
    test(`${name}: no controlled instance, no input, no active action set`, () => {
      const w = basic('WhileHeld', { placements: [...placements] });
      w.setRawInput('Key.Space', 1);
      w.advance(0.1);
      const s = w.getSnapshot();
      expect(s.instances.map((i) => [i.controlled, i.intent])).toEqual([[false, null], [false, null]]);
      expect(s.actionSets).toEqual([]);
      expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    });

  test('two placements with one PlayerIndex are refused when the scene is loaded (§18.2 rule 7)', () => {
    expect(() => basic('WhileHeld', { placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 0\n'] }))
      .toThrow(/placement 1 \("q"\): PlayerIndex 0 is already given to "p"/);
  });
});
