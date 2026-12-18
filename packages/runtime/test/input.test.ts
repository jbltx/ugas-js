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
  /** Create the world even when the load reports issues (a game loaded past them). */
  ignoreIssues?: boolean;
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
  if (issues.length && !opts.ignoreIssues) throw new Error(JSON.stringify(issues));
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

  test('OnTap and OnDoubleTap bound to a grant load; OnDoubleTap bindings are refused as not-implemented', () => {
    expect(basic('OnTap').getSnapshot().refusedBindings).toEqual([]);
    const w = basic('OnDoubleTap');
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.input, r.code])).toEqual([
      ['Act', 'Key.Space', 'not-implemented'], ['Act', 'Key.E', 'not-implemented'],
    ]);
    for (let i = 0; i < 2; i++) { w.setRawInput('Key.Space', 1); w.setRawInput('Key.Space', 0); }
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('OnTap with no grant bound to it loads and activates nothing', () => {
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

  test('no PlayerIndex: no controlled instance, no input, no active action set', () => {
    const w = basic('WhileHeld', { placements: ['', ''] });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const s = w.getSnapshot();
    expect(s.instances.map((i) => [i.controlled, i.intent])).toEqual([[false, null], [false, null]]);
    expect(s.actionSets).toEqual([]);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
  });

  test('only PlayerIndex 1: player 1 controls it, player 0 has no controlled instance (§11.9)', () => {
    const w = basic('WhileHeld', { placements: ['    PlayerIndex: 1\n', ''] });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const s = w.getSnapshot();
    expect(s.instances.map((i) => [i.controlled, i.intent !== null])).toEqual([[true, true], [false, false]]);
    expect(s.actionSets).toEqual([]);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    w.setRawInput('Key.Space', 1, 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
    expect(w.getSnapshot().players?.map((p) => [p.index, p.instance, p.actionSets])).toEqual([[0, null, []], [1, 'p', ['Main']]]);
  });

  test('two placements with one PlayerIndex are refused when the scene is loaded (§18.2 rule 7)', () => {
    expect(() => basic('WhileHeld', { placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 0\n'] }))
      .toThrow(/placement 1 \("q"\): PlayerIndex 0 is already given to "p"/);
  });
});

/** A mapping in YAML binding lines: each entry `[action, inputs ('A+B' a chord), extra binding lines]`. */
const rawMapping = (setName: string, binds: [string, string, string?][]) =>
  doc('input_mapping', `ActionSet: ${setName}\nPlatform: PC\nBindings:\n${binds.map(([a, ins, extra]) =>
    `  - Action: ${a}\n    Inputs:\n${ins.split('+').map((i) => `      - { Device: Keyboard, Input: ${i} }\n`).join('')}${extra ?? ''}`).join('')}`);

describe('ConsumeInput and binding Priority (§11.2, §11.5)', () => {
  /** `Act` on Key.1 (Priority 0) counts; `Alt` on the chord Shift+1 with the Priority given. */
  const chord = (altPriority: number, altConsume = true) => world({
    actions: action('Act', 'OnPressed') + '\n' + doc('input_action', `Name: Alt\nValueType: Digital\nConsumeInput: ${altConsume}\n`),
    sets: set('Main', ['Act', 'Alt']),
    mappings: rawMapping('Main', [['Act', 'Key.1'], ['Alt', 'Key.LeftShift+Key.1', `    Priority: ${altPriority}\n`]]),
  });

  test('a higher-priority chord consumes its input: the simple binding does not fire, until its key is pressed again', () => {
    const w = chord(1);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.LeftShift', 0); // 1 still held: stays off, no press
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 0);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a chord that turns on over an action already on turns it off without OnReleased', () => {
    const w = world({
      actions: action('Act', 'OnReleased') + '\n' + doc('input_action', 'Name: Alt\nValueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1'], ['Alt', 'Key.LeftShift+Key.1', '    Priority: 1\n']]),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 1);
    w.advance(0.1);
    w.setRawInput('Key.1', 0);
    w.setRawInput('Key.LeftShift', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('ConsumeInput: false lets the event through', () => {
    const w = chord(1, false);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('equal priorities consume nothing', () => {
    const w = chord(0);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a lower-priority chord does not hide a higher simple binding', () => {
    const w = chord(-1);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });
});

describe('modifiers on Digital bindings (§11.6)', () => {
  const withModifiers = (mods: string, names: string[]) => world({
    actions: action('Act', 'OnPressed') + '\n' + mods,
    sets: set('Main', ['Act']),
    mappings: rawMapping('Main', [['Act', 'Key.Space', `    Modifiers: [${names.join(', ')}]\n`]]),
  });
  const mod = (name: string, type: string, params: string) => doc('input_modifier', `Name: ${name}\nType: ${type}\nParams: ${params}\n`);

  test('the input is on when the pipeline output is nonzero: TriggerThreshold', () => {
    const w = withModifiers(mod('Press', 'TriggerThreshold', '{ PressThreshold: 0.5 }'), ['Press']);
    w.setRawInput('Key.Space', 0.3);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0.8);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('modifiers run in order: Sensitivity then DeadZone', () => {
    const w = withModifiers(mod('Half', 'Sensitivity', '{ Multiplier: 0.5 }') + '\n' + mod('Dead', 'DeadZone', '{ InnerThreshold: 0.3 }'), ['Half', 'Dead']);
    w.setRawInput('Key.Space', 0.5); // 0.25 < 0.3
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1); // 0.5
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  const refusedOf = (w: World) => w.getSnapshot().refusedBindings;

  test('a Custom modifier on a Digital binding is left out and listed as not-implemented', () => {
    const w = withModifiers(doc('input_modifier', 'Name: Mine\nType: Custom\nParams: { CalculatorClass: X }\n'), ['Mine']);
    expect(refusedOf(w)).toEqual([{ set: 'Main', action: 'Act', input: 'Key.Space', code: 'not-implemented', reason: 'modifier "Mine": Custom is not implemented on a Digital binding' }]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('a ResponseCurve SCurve modifier on a Digital binding is left out and listed as not-implemented', () => {
    const w = withModifiers(mod('S', 'ResponseCurve', '{ CurveType: SCurve }'), ['S']);
    expect(refusedOf(w)).toEqual([{ set: 'Main', action: 'Act', input: 'Key.Space', code: 'not-implemented', reason: 'modifier "S": ResponseCurve SCurve is not implemented on a Digital binding' }]);
  });

  test('an unknown modifier, in a game loaded past its issues, is left out and listed as data-refused', () => {
    const w = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    Modifiers: [Nope]\n']]), ignoreIssues: true,
    });
    expect(refusedOf(w)).toEqual([{ set: 'Main', action: 'Act', input: 'Key.Space', code: 'data-refused', reason: 'unknown modifier "Nope"' }]);
  });

  test('a game with one refused binding creates its world and its other bindings work', () => {
    const w = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    Modifiers: [Nope]\n'], ['Act', 'Key.E']]), ignoreIssues: true,
    });
    expect(refusedOf(w).map((r) => r.input)).toEqual(['Key.Space']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('§11.6 one-component values: RadialScaling clamps to ±MaxRadius, it does not divide', () => {
    // 0.2 clamped to ±0.5 stays 0.2, below the 0.3 dead zone; divided by 0.5 it would be 0.4.
    const w = withModifiers(mod('R', 'RadialScaling', '{ MaxRadius: 0.5 }') + '\n' + mod('Dead', 'DeadZone', '{ InnerThreshold: 0.3 }'), ['R', 'Dead']);
    w.setRawInput('Key.Space', 0.2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0.9); // 0.5
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('§11.6 defaults: PressThreshold 0.5, MaxRadius 1, the other parameters change nothing', () => {
    const run = (mods: string, names: string[], v: number) => {
      const w = withModifiers(mods, names);
      w.setRawInput('Key.Space', v);
      w.advance(0.1);
      return hits(w);
    };
    expect(run(mod('T', 'TriggerThreshold', '{}'), ['T'], 0.5)).toBe(0);
    expect(run(mod('T', 'TriggerThreshold', '{}'), ['T'], 0.51)).toBe(1);
    // RadialScaling (MaxRadius 1) then a dead zone at 1: 3 is clamped to 1, which is not below it.
    expect(run(mod('R', 'RadialScaling', '{}') + '\n' + mod('D', 'DeadZone', '{ InnerThreshold: 1 }'), ['R', 'D'], 3)).toBe(1);
    expect(run(mod('R', 'RadialScaling', '{}') + '\n' + mod('D', 'DeadZone', '{ InnerThreshold: 1 }'), ['R', 'D'], 0.9)).toBe(0);
    for (const type of ['DeadZone', 'Sensitivity', 'ResponseCurve', 'AxisInvert', 'AxisScale', 'AxisSwizzle', 'Clamp']) {
      // Identity, then a dead zone at 0.4: 0.5 passes only if the modifier kept it.
      expect(run(mod('M', type, '{}') + '\n' + mod('D', 'DeadZone', '{ InnerThreshold: 0.4 }'), ['M', 'D'], 0.5), type).toBe(1);
      expect(run(mod('M', type, '{}') + '\n' + mod('D', 'DeadZone', '{ InnerThreshold: 0.6 }'), ['M', 'D'], 0.5), type).toBe(0);
    }
    expect(run(mod('M', 'ResponseCurve', '{ CurveType: Custom }') + '\n' + mod('D', 'DeadZone', '{ InnerThreshold: 0.6 }'), ['M', 'D'], 0.5)).toBe(0);
    expect(run(mod('S', 'AxisSwizzle', '{ SwizzleOrder: YXZ }'), ['S'], 1)).toBe(0);
    expect(run(mod('Norm', 'Normalize', '{}') + '\n' + mod('D', 'DeadZone', '{ InnerThreshold: 0.9 }'), ['Norm', 'D'], 0.1)).toBe(1);
  });

  test('modifiers apply to an Axis1D binding too; it is on when the result is nonzero', () => {
    const w = world({
      actions: doc('input_action', 'Name: Act\nValueType: Axis1D\nTriggerBehavior: OnPressed\n') + '\n' + mod('Dead', 'DeadZone', '{ InnerThreshold: 0.3 }'),
      sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    Modifiers: [Dead]\n']]),
    });
    w.setRawInput('Key.Space', 0.2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0.5);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('the snapshot lists no refused bindings when there are none', () => {
    expect(basic('OnPressed').getSnapshot().refusedBindings).toEqual([]);
  });
});

describe('input buffering (§11.7)', () => {
  /** `Count` fails while the owner has State.Busy; set `Main` buffers with the config given. */
  const buffered = (config: string, trigger = 'OnPressed') => world({
    actions: action('Act', trigger),
    sets: set('Main', ['Act'], `ActivationTags: { RequiredTags: [State.Alive] }\nInputBuffer: ${config}\n`),
    mappings: mapping('Main', { Act: ['Key.Space'] }),
    tasks: '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\nTags:\n  ActivationBlockedTags: [State.Busy]\n',
  });
  const press = (w: World) => { w.setRawInput('Key.Space', 1); w.setRawInput('Key.Space', 0); };

  test('a press during a block activates at the first update after the block ends, within the window', () => {
    const w = buffered('{ Enabled: true, BufferWindow: 0.3, MaxBufferSize: 2 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1); // t=0.1, blocked: buffered
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.2: drained
    expect(hits(w)).toBe(1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('an entry older than the window is dropped', () => {
    const w = buffered('{ Enabled: true, BufferWindow: 0.15, MaxBufferSize: 2 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1);
    w.advance(0.1);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // 0.3 - 0.1 >= 0.15
    expect(hits(w)).toBe(0);
  });

  test('no buffer when disabled, and none when the set is no longer active at the drain', () => {
    const off = buffered('{ Enabled: false }');
    const h1 = off.controller('p').applyEffect('Busy').handle!;
    press(off);
    off.advance(0.1);
    off.controller('p').removeEffect(h1);
    off.advance(0.1);
    expect(hits(off)).toBe(0);

    // Main is active only while Busy: the press is buffered through it, then Busy ends, so does Main.
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'ActivationTags: { RequiredTags: [State.Busy] }\nInputBuffer: { Enabled: true, BufferWindow: 1, MaxBufferSize: 2 }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
      tasks: '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\nTags:\n  ActivationBlockedTags: [State.Busy]\n',
    });
    const h2 = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1);
    w.controller('p').removeEffect(h2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('a buffered entry is tried at each update until it succeeds; one success clears the buffer', () => {
    const w = buffered('{ Enabled: true, BufferWindow: 1, MaxBufferSize: 3 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1);
    press(w);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('past MaxBufferSize the oldest entry is dropped, not the new one', () => {
    const w = buffered('{ Enabled: true, BufferWindow: 0.15, MaxBufferSize: 1 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1); // entry at 0.1
    press(w);
    w.advance(0.1); // entry at 0.2 pushes out the one at 0.1
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.3: the 0.1 entry would have expired, the 0.2 one has not
    expect(hits(w)).toBe(1);
  });

  test('a script gives the same result whether its advances are split or not, once the window is longer than an update', () => {
    const run = (steps: number[]) => {
      const w = buffered('{ Enabled: true, BufferWindow: 0.5, MaxBufferSize: 2 }');
      const h = w.controller('p').applyEffect('Busy').handle!;
      press(w);
      w.advance(0.1);
      w.controller('p').removeEffect(h);
      for (const dt of steps) w.advance(dt);
      return hits(w);
    };
    expect(run([0.2])).toBe(1);
    expect(run([0.1, 0.1])).toBe(1);
  });
});

describe('hidden actions (§11.10 "A hidden Action")', () => {
  const waitRelease = '  - Type: WaitInputRelease\n    Params: { InputID: Act }\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n';
  const shift1 = (extra: Partial<Parameters<typeof world>[0]> = {}, actBinds: [string, string, string?][] = [['Act', 'Key.1']]) => world({
    actions: action('Act', 'OnPressed') + '\n' + doc('input_action', 'Name: Alt\nValueType: Digital\n'),
    sets: set('Main', ['Act', 'Alt']),
    mappings: rawMapping('Main', [...actBinds, ['Alt', 'Key.LeftShift+Key.1', '    Priority: 1\n']]),
    ...extra,
  });

  test('an action turned off by hiding completes a WaitInputRelease', () => {
    const w = shift1({ tasks: waitRelease });
    w.setRawInput('Key.1', 1);
    w.advance(0.1); // Act on: the ability waits for its release
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.LeftShift', 1); // Shift+1 hides plain 1
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a hidden binding stays off until its own value is zero; another binding of the action still works', () => {
    const w = shift1({}, [['Act', 'Key.1'], ['Act', 'Key.E']]);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1); // plain 1 hidden
    w.setRawInput('Key.LeftShift', 0); // 1 still held: stays off
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.E', 1); // the other binding is not latched
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('releasing the binding that was on fires OnReleased even while another binding is hidden', () => {
    const w = world({
      actions: action('Act', 'OnReleased') + '\n' + doc('input_action', 'Name: Alt\nValueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1'], ['Act', 'Key.E'], ['Alt', 'Key.LeftShift+Key.1', '    Priority: 1\n']]),
    });
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1); // plain 1 hidden; E keeps Act on
    w.advance(0.1);
    w.setRawInput('Key.E', 0); // a real release
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });
});

describe('hold thresholds (§11.5, §11.10 "Hold thresholds")', () => {
  /** `Act` on Key.Space with HoldThreshold 0.3; Count waits 0.25 s then ticks, so the tick time shows the hold instant. */
  const held = (extra: Partial<Parameters<typeof world>[0]> = {}) => world({
    actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
    mappings: rawMapping('Main', [['Act', 'Key.Space', '    HoldThreshold: 0.3\n']]),
    tasks: '  - Type: WaitDelay\n    Params: { Duration: 0.25 }\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n',
    ...extra,
  });

  test('no binding is refused for HoldThreshold', () => {
    expect(held().getSnapshot().refusedBindings).toEqual([]);
  });

  test('the hold turns on at exactly press time plus threshold, with one advance or many small ones', () => {
    // Pressed at t=0.1: on at 0.4, so the tick lands at 0.65.
    const big = held();
    big.setRawInput('Key.Space', 1);
    big.advance(0.1);
    big.advance(0.5); // t=0.6
    expect(hits(big)).toBe(0);
    big.advance(0.1); // t=0.7
    expect(hits(big)).toBe(1);

    const small = held();
    small.setRawInput('Key.Space', 1);
    small.advance(0.1);
    for (let i = 0; i < 25; i++) small.advance(0.02); // t=0.6
    expect(hits(small)).toBe(0);
    small.advance(0.1);
    expect(hits(small)).toBe(1);

    // One advance past the hold and the wait: the same single tick.
    const one = held();
    one.setRawInput('Key.Space', 1);
    one.advance(0.1);
    one.advance(2);
    expect(hits(one)).toBe(1);
  });

  test('a hold that ends at an update turns on at that update', () => {
    const w = held({ tasks: '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n' });
    w.setRawInput('Key.Space', 1);
    w.advance(0.25);
    w.advance(0.25); // due at 0.55
    expect(hits(w)).toBe(0);
    w.advance(0.05);
    expect(hits(w)).toBe(1);
  });

  test('a hold interrupted before the threshold never turns on for that press', () => {
    const w = held();
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.2); // t=0.3, due 0.4
    w.setRawInput('Key.Space', 0);
    w.advance(0.05);
    w.setRawInput('Key.Space', 1); // a new hold from 0.4, due 0.7
    w.advance(0.2); // t=0.55
    w.advance(1);
    expect(hits(w)).toBe(1);
  });

  test('a hold counts only while not hidden: hiding interrupts it and the input must return to zero', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + doc('input_action', 'Name: Alt\nValueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1', '    HoldThreshold: 0.3\n'], ['Alt', 'Key.LeftShift+Key.1', '    Priority: 1\n']]),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 1); // hidden at 0.2, before the hold ends
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 0); // no longer hidden, 1 still held
    w.advance(0.1);
    w.advance(1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 0);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    w.advance(0.5);
    expect(hits(w)).toBe(1);
  });
});

describe('hold order and the set latch (§10.7, §11.10)', () => {
  /**
   * `Set10` (an Instant Override of Hits to 10) and `Add1` (+1 Hits): Hits ends at 10 when `Add1`
   * runs first and at 11 when `Set10` does, so it shows the order of two things due at one instant.
   */
  const extra = [
    doc('gameplay_effect', 'Name: Ten\nDurationPolicy: Instant\nModifiers:\n  - Attribute: Hits\n    Operation: Override\n    Magnitude: { Type: ScalableFloat, Value: 10 }\n'),
    doc('gameplay_ability', 'Name: Set10\nInstancing: Multiple\nTasks:\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Ten }\n'),
    doc('gameplay_ability', 'Name: Add1\nInstancing: Multiple\nTasks:\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n'),
    doc('gameplay_ability', 'Name: WaitAdd1\nInstancing: Multiple\nTasks:\n  - Type: WaitDelay\n    Params: { Duration: 0.25 }\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n'),
    doc('gameplay_ability', 'Name: LongWaitAdd1\nInstancing: Multiple\nTasks:\n  - Type: WaitDelay\n    Params: { Duration: 0.5 }\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n'),
  ].join('\n');
  const grant = (ability: string, id: string) => `  - AbilityClass: ${ability}\n    InputID: ${id}\n`;
  const hold = (t: number) => `    HoldThreshold: ${t}\n`;
  /**
   * Advances to `end` in steps of 0.25, or from 0.5 in one step when `jump` (the instant due then
   * splits the advance). `presses[t]`: keys pressed so that they are routed at `t`.
   */
  const run = (w: World, presses: Record<number, string[]>, end: number, jump: boolean) => {
    let t = 0;
    while (t < end) {
      const step = jump && t >= 0.5 ? end - t : 0.25;
      for (const k of presses[t + step] ?? []) w.setRawInput(k, 1);
      w.advance(step);
      t += step;
    }
  };

  for (const jump of [false, true]) {
    const how = jump ? 'between updates' : 'at an update';
    test(`a hold and a wait due at one instant complete in the order they began (${how})`, () => {
      // The wait begins at 0.25 (due 0.75), the hold at its press at 0.5 (due 0.75): the wait first.
      const waitFirst = world({
        actions: action('H', 'OnPressed') + '\n' + action('W', 'OnPressed') + '\n' + extra,
        sets: set('Main', ['H', 'W']),
        mappings: rawMapping('Main', [['H', 'Key.1', hold(0.25)], ['W', 'Key.2']]),
        grants: grant('Set10', 'H') + grant('LongWaitAdd1', 'W'),
      });
      run(waitFirst, { 0.25: ['Key.2'], 0.5: ['Key.1'] }, 1, jump);
      expect(hits(waitFirst)).toBe(10);
      // The hold begins at its press at 0.25 (due 0.75), the wait at 0.5 (due 0.75): the hold first.
      const holdFirst = world({
        actions: action('H', 'OnPressed') + '\n' + action('W', 'OnPressed') + '\n' + extra,
        sets: set('Main', ['H', 'W']),
        mappings: rawMapping('Main', [['H', 'Key.1', hold(0.5)], ['W', 'Key.2']]),
        grants: grant('Set10', 'H') + grant('WaitAdd1', 'W'),
      });
      run(holdFirst, { 0.25: ['Key.1'], 0.5: ['Key.2'] }, 1, jump);
      expect(hits(holdFirst)).toBe(11);
    });

    test(`two holds due at one instant complete in press order (${how})`, () => {
      const two = (first: 'Key.1' | 'Key.2') => {
        const w = world({
          actions: action('H1', 'OnPressed') + '\n' + action('H2', 'OnPressed') + '\n' + extra,
          sets: set('Main', ['H1', 'H2']),
          mappings: rawMapping('Main', [['H1', 'Key.1', hold(first === 'Key.1' ? 0.5 : 0.25)], ['H2', 'Key.2', hold(first === 'Key.2' ? 0.5 : 0.25)]]),
          grants: grant('Set10', 'H1') + grant('Add1', 'H2'),
        });
        run(w, { 0.25: [first], 0.5: [first === 'Key.1' ? 'Key.2' : 'Key.1'] }, 1, jump);
        return hits(w);
      };
      expect(two('Key.1')).toBe(11); // Set10, then Add1
      expect(two('Key.2')).toBe(10); // Add1, then Set10
    });
  }

  test('two holds started by one input call complete in Action order: set Priority, then set Name', () => {
    // H1 is declared first, but H2's set wins on Priority, then on Name.
    for (const [setH1, setH2] of [['A', 'B\nPriority: 1'], ['B', 'A']]) {
      const w = world({
        actions: action('H1', 'OnPressed') + '\n' + action('H2', 'OnPressed') + '\n' + extra,
        sets: set(setH1!, ['H1']) + '\n' + set(setH2!, ['H2']),
        mappings: rawMapping(setH1!.split('\n')[0]!, [['H1', 'Key.1', hold(0.25)]]) + '\n'
          + rawMapping(setH2!.split('\n')[0]!, [['H2', 'Key.1', hold(0.25)]]),
        grants: grant('Set10', 'H1') + grant('Add1', 'H2'),
      });
      w.setRawInput('Key.1', 1);
      w.advance(0.25);
      w.advance(1);
      expect(hits(w)).toBe(10); // Add1 (H2), then Set10 (H1); declaration order would give 11
    }
  });

  test('edges of one input call trigger in Action order: set Priority, then set Name', () => {
    // A1 is declared first, but A2's set wins on Priority, then on Name.
    for (const [setA1, setA2] of [['A', 'B\nPriority: 1'], ['B', 'A']]) {
      const w = world({
        actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
        sets: set(setA1!, ['A1']) + '\n' + set(setA2!, ['A2']),
        mappings: rawMapping(setA1!.split('\n')[0]!, [['A1', 'Key.1']]) + '\n'
          + rawMapping(setA2!.split('\n')[0]!, [['A2', 'Key.1']]),
        grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
      });
      w.setRawInput('Key.1', 1);
      w.advance(0.25);
      expect(hits(w)).toBe(10); // Add1 (A2), then Set10 (A1); declaration order would give 11
    }
  });

  test('edges of one input call in one set trigger in binding declaration order', () => {
    const w = world({
      actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
      sets: set('Main', ['A1', 'A2']),
      mappings: rawMapping('Main', [['A2', 'Key.1'], ['A1', 'Key.1']]),
      grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.25);
    expect(hits(w)).toBe(10); // A2's binding is declared first
  });

  const noPlatform = (m: string) => m.replace('Platform: PC\n', '');

  test('in one set the PC mapping comes before the one with no Platform, whatever the load order', () => {
    const w = world({
      actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
      sets: set('Main', ['A1', 'A2']),
      // The mapping with no Platform loads first; the PC one still comes first.
      mappings: noPlatform(rawMapping('Main', [['A1', 'Key.1']])) + '\n' + rawMapping('Main', [['A2', 'Key.1']]),
      grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
    });
    expect(w.getSnapshot().refusedBindings).toEqual([]);
    w.setRawInput('Key.1', 1);
    w.advance(0.25);
    expect(hits(w)).toBe(10); // Add1 (A2, PC), then Set10 (A1); load order would give 11
  });

  test('two holds started by one call in one set: the PC mapping first, then the one with no Platform', () => {
    const w = world({
      actions: action('H1', 'OnPressed') + '\n' + action('H2', 'OnPressed') + '\n' + extra,
      sets: set('Main', ['H1', 'H2']),
      mappings: noPlatform(rawMapping('Main', [['H1', 'Key.1', hold(0.25)]])) + '\n' + rawMapping('Main', [['H2', 'Key.1', hold(0.25)]]),
      grants: grant('Set10', 'H1') + grant('Add1', 'H2'),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.25);
    w.advance(1);
    expect(hits(w)).toBe(10);
  });

  for (const [label, repeat] of [['PC', (m: string) => m], ['no Platform', noPlatform]] as const) {
    test(`a repeated (ActionSet, ${label}) pair gives no bindings and is refused; the other mapping of the set works`, () => {
      const other = label === 'PC' ? noPlatform : (m: string) => m;
      const w = world({
        actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
        sets: set('Main', ['A1', 'A2']),
        mappings: repeat(rawMapping('Main', [['A1', 'Key.1']])) + '\n' + other(rawMapping('Main', [['A2', 'Key.2']])) + '\n'
          + repeat(rawMapping('Main', [['A1', 'Key.3']])),
        grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
      });
      expect(w.getSnapshot().refusedBindings).toEqual([{
        set: 'Main', code: 'data-refused',
        reason: `2 mappings for set "Main" with ${label === 'PC' ? 'Platform PC' : 'no Platform'}: none applies`,
      }]);
      for (const k of ['Key.1', 'Key.3']) { w.setRawInput(k, 1); w.advance(0.25); w.setRawInput(k, 0); w.advance(0.25); }
      expect(hits(w)).toBe(0);
      w.setRawInput('Key.2', 1);
      w.advance(0.25);
      expect(hits(w)).toBe(1);
    });
  }

  test('an input held when its set becomes active starts no hold there; the next press does', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Gated', ['Act'], 'ActivationTags: { RequiredTags: [State.Busy] }\n'),
      mappings: rawMapping('Gated', [['Act', 'Key.Space', hold(0.25)]]),
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.25);
    w.controller('p').applyEffect('Busy'); // Gated becomes active at 0.5 under the held input
    w.advance(0.25);
    w.advance(2);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.25); // t=2.75
    w.setRawInput('Key.Space', 1);
    w.advance(0.25); // pressed at 3, due 3.25
    w.advance(0.125);
    expect(hits(w)).toBe(0);
    w.advance(0.125); // t=3.25
    expect(hits(w)).toBe(1);
  });
});

describe('per-set buffering (§11.7)', () => {
  test("a set's MaxBufferSize drops the oldest entry of that set only", () => {
    // Set A (max 1) and B (max 2) share one buffer. both grants fail while Busy.
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + action('B1', 'OnPressed'),
      sets: set('A', ['Act'], 'InputBuffer: { Enabled: true, BufferWindow: 0.15, MaxBufferSize: 1 }\n') + '\n'
        + set('B', ['B1'], 'InputBuffer: { Enabled: true, BufferWindow: 1, MaxBufferSize: 2 }\n'),
      mappings: mapping('A', { Act: ['Key.Space'] }) + '\n' + mapping('B', { B1: ['Key.E'] }),
      grants: '  - AbilityClass: Count\n    InputID: Act\n  - AbilityClass: Count\n    InputID: B1\n',
      tasks: '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\nTags:\n  ActivationBlockedTags: [State.Busy]\n',
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    const tap = (k: string) => { w.setRawInput(k, 1); w.setRawInput(k, 0); };
    tap('Key.E'); // B entry at 0.1
    w.advance(0.1);
    tap('Key.Space'); // A entry
    w.advance(0.1);
    tap('Key.Space'); // second A entry: drops the first A entry, not the B entry
    w.advance(0.1);
    w.advance(0.2); // t=0.5: A@0.3 has expired (window 0.15), B@0.1 has not (window 1)
    expect(hits(w)).toBe(0);
    // Dropping the oldest entry of the whole buffer would have lost B.
    w.controller('p').removeEffect(h);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  const blocked = '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\nTags:\n  ActivationBlockedTags: [State.Busy]\n';

  test('an entry whose recorded set stops being active is discarded, even if another active set has its Action', () => {
    // Press while Busy: through Hi (Priority 1, active only while Busy). Busy ends: Lo still has Act.
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Hi', ['Act'], 'Priority: 1\nActivationTags: { RequiredTags: [State.Busy] }\nInputBuffer: { Enabled: true, BufferWindow: 1, MaxBufferSize: 2 }\n') + '\n'
        + set('Lo', ['Act'], 'InputBuffer: { Enabled: true, BufferWindow: 1, MaxBufferSize: 2 }\n'),
      mappings: mapping('Hi', { Act: ['Key.Space'] }) + '\n' + mapping('Lo', { Act: ['Key.Space'] }),
      tasks: blocked,
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.controller('p').removeEffect(h);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('a hold that completes and activates nothing is buffered, stamped with its completion instant', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'InputBuffer: { Enabled: true, BufferWindow: 0.15, MaxBufferSize: 2 }\n'),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    HoldThreshold: 0.3\n']]),
      tasks: blocked,
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // pressed at 0.1
    w.advance(0.3); // the hold completes at 0.4, blocked: buffered at 0.4
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.5: within the window of 0.4, outside that of the press
    expect(hits(w)).toBe(1);
  });
});

describe('OnTap (§11.2)', () => {
  /** `Act` (OnTap, TapThreshold given) on Key.Space in `Main`, blocked by State.Busy. */
  const tap = (threshold?: number, extra: Partial<Parameters<typeof world>[0]> = {}) => world({
    actions: doc('input_action', `Name: Act\nValueType: Digital\nTriggerBehavior: OnTap\n${threshold === undefined ? '' : `TapThreshold: ${threshold}\n`}`),
    sets: set('Main', ['Act'], 'ActivationTags: { BlockedTags: [State.Busy] }\n'),
    mappings: mapping('Main', { Act: ['Key.Space'] }),
    ...extra,
  });

  test('a release within TapThreshold fires once, at the release', () => {
    const w = tap(0.5);
    w.setRawInput('Key.Space', 1);
    w.advance(0.25);
    w.advance(0.25);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.25);
    expect(hits(w)).toBe(1);
    w.advance(0.25);
    expect(hits(w)).toBe(1);
  });

  test('a release exactly TapThreshold after the press fires; a later one does not', () => {
    const at = tap(0.5);
    at.setRawInput('Key.Space', 1);
    at.advance(0.25); // pressed at 0.25
    at.advance(0.5);
    at.setRawInput('Key.Space', 0);
    at.advance(0); // released at 0.75
    expect(hits(at)).toBe(1);
    const late = tap(0.5);
    late.setRawInput('Key.Space', 1);
    late.advance(0.25);
    late.advance(0.5);
    late.advance(0.25);
    late.setRawInput('Key.Space', 0);
    late.advance(0); // released at 1
    expect(hits(late)).toBe(0);
  });

  test('the boundary is the press time plus the threshold, as a hold computes it, with 0.1 steps', () => {
    const w = tap(0.2);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // pressed at 0.1
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1); // released at 0.1 + 0.1 + 0.1, which is 0.1 + 0.2
    expect(hits(w)).toBe(1);
  });

  test('a press and release between two updates is a tap of no duration', () => {
    const w = tap(0.5);
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('TapThreshold defaults to 0.2', () => {
    for (const [held, want] of [[0.125, 1], [0.25, 0]] as const) {
      const w = tap();
      w.setRawInput('Key.Space', 1);
      w.advance(0.25);
      w.advance(held);
      w.setRawInput('Key.Space', 0);
      w.advance(0);
      expect(hits(w)).toBe(want);
    }
  });

  test('an action turned off by its set stopping is not released: no tap (§11.10 rule 6)', () => {
    const w = tap(0.5);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.advance(0.1);
    w.controller('p').removeEffect(h);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('an action turned off by hiding is not released: no tap (§11.10 "A hidden Action")', () => {
    const w = world({
      actions: doc('input_action', 'Name: Act\nValueType: Digital\nTriggerBehavior: OnTap\nTapThreshold: 1\n') + '\n'
        + doc('input_action', 'Name: Alt\nValueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1'], ['Alt', 'Key.LeftShift+Key.1', '    Priority: 1\n']]),
    });
    w.setRawInput('Key.1', 1);
    w.setRawInput('Key.LeftShift', 1); // Act hidden: off without a release
    w.setRawInput('Key.LeftShift', 0);
    w.setRawInput('Key.1', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 1);
    w.setRawInput('Key.1', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a press held when the set becomes active is no tap; the next press is (§11.10 rule 5)', () => {
    const w = tap(0.5, { sets: set('Main', ['Act'], 'ActivationTags: { RequiredTags: [State.Busy] }\n') });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.controller('p').applyEffect('Busy');
    w.advance(0.1); // the set becomes active under the held key
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('with a HoldThreshold, the tap is measured from the hold completing; released before it, nothing', () => {
    const w = world({
      actions: doc('input_action', 'Name: Act\nValueType: Digital\nTriggerBehavior: OnTap\nTapThreshold: 0.25\n'),
      sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    HoldThreshold: 0.5\n']]),
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.25); // pressed at 0.25
    w.advance(0.25);
    w.setRawInput('Key.Space', 0);
    w.advance(0); // released at 0.5, before the hold completes at 0.75
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1);
    w.advance(0.25); // pressed at 0.75, on at 1.25
    w.advance(0.75);
    w.setRawInput('Key.Space', 0);
    w.advance(0); // released at 1.5: 0.25 after it turned on
    expect(hits(w)).toBe(1);
  });

  test('a tap that activates nothing is buffered, stamped with its release (§11.7)', () => {
    const w = world({
      actions: doc('input_action', 'Name: Act\nValueType: Digital\nTriggerBehavior: OnTap\nTapThreshold: 0.25\n'),
      sets: set('Main', ['Act'], 'InputBuffer: { Enabled: true, BufferWindow: 0.15, MaxBufferSize: 2 }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
      tasks: '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\nTags:\n  ActivationBlockedTags: [State.Busy]\n',
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // pressed at 0.1
    w.setRawInput('Key.Space', 0);
    w.advance(0.1); // released at 0.2: a tap, blocked, buffered at 0.2
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.3: within the window of the release, outside that of the press
    expect(hits(w)).toBe(1);
  });
});

describe('Axis2D and Axis3D bindings (§11.5, §11.6)', () => {
  const modifier = (name: string, type: string, params = '') =>
    doc('input_modifier', `Name: ${name}\nType: ${type}\n${params ? `Params: { ${params} }\n` : ''}`);
  /** `Move` (Axis2D) and `Look` (Axis2D, WhileHeld, bound to `Count`), with the binding lines and modifiers given. */
  const axes = (bindings: string, modifiers: string[] = [], opts: { ignoreIssues?: boolean } = {}) => world({
    actions: [
      doc('input_action', 'Name: Move\nValueType: Axis2D\nTriggerBehavior: WhileHeld\n'),
      doc('input_action', 'Name: Look\nValueType: Axis2D\nTriggerBehavior: WhileHeld\n'),
      doc('input_action', 'Name: Hand\nValueType: Axis3D\nTriggerBehavior: WhileHeld\n'),
      ...modifiers,
    ].join('\n'),
    sets: set('Main', ['Move', 'Look', 'Hand']),
    mappings: doc('input_mapping', `ActionSet: Main\nPlatform: PC\nBindings:\n${bindings}`),
    grants: '  - AbilityClass: Count\n    InputID: Look\n',
    ...opts,
  });
  const stick = (input: string, mods: string[] = [], action = 'Move') =>
    `  - Action: ${action}\n    Inputs:\n      - { Device: Gamepad, Input: ${input} }\n${mods.length ? `    Modifiers: [${mods.join(', ')}]\n` : ''}`;
  const pair = (mods: string[] = [], action = 'Move') =>
    `  - Action: ${action}\n    Inputs:\n      - { Device: Gamepad, Input: Gamepad.LeftStick.X }\n      - { Device: Gamepad, Input: Gamepad.LeftStick.Y }\n${mods.length ? `    Modifiers: [${mods.join(', ')}]\n` : ''}`;
  const move = (w: World, x: number, y: number) => {
    w.setRawInput('Gamepad.LeftStick.X', x);
    w.setRawInput('Gamepad.LeftStick.Y', y);
    return w.getSnapshot().actions.Move as number[];
  };
  const close = (got: readonly number[], want: readonly number[]) => want.forEach((c, i) => expect(got[i]).toBeCloseTo(c, 12));

  test('two single-axis inputs are X and Y; the mover reads the value', () => {
    const w = axes(pair());
    close(move(w, 0.25, -0.5), [0.25, -0.5]);
    const p = w.getSnapshot().instances.find((i) => i.id === 'p')!;
    close(p.intent!.velocity, [1.25, 0, 2.5]);
  });

  test('one input that reports a 2D vector reads its .X and .Y inputs', () => {
    close(move(axes(stick('Gamepad.LeftStick')), 0.25, 0.5), [0.25, 0.5]);
  });

  test('AxisInvert and AxisScale act per component', () => {
    const w = axes(pair(['Inv', 'Scale']), [modifier('Inv', 'AxisInvert', 'InvertY: true'), modifier('Scale', 'AxisScale', 'ScaleX: 2')]);
    close(move(w, 0.25, 0.5), [0.5, -0.5]);
  });

  test('Sensitivity: MultiplierX and MultiplierY, each defaulting to Multiplier', () => {
    close(move(axes(pair(['S']), [modifier('S', 'Sensitivity', 'Multiplier: 2, MultiplierY: 3')]), 0.25, 0.25), [0.5, 0.75]);
  });

  test('an Axial DeadZone acts per component', () => {
    close(move(axes(pair(['D']), [modifier('D', 'DeadZone', 'InnerThreshold: 0.2, OuterThreshold: 0.9')]), 0.1, 0.5), [0, 0.5]);
  });

  test('a Radial DeadZone acts on the magnitude: below inner zero, above outer length 1', () => {
    const w = axes(pair(['D']), [modifier('D', 'DeadZone', 'InnerThreshold: 0.2, OuterThreshold: 0.4, DeadZoneShape: Radial')]);
    close(move(w, 0.09, 0.12), [0, 0]); // 0.15 < 0.2
    close(move(w, 0.15, 0.15), [0.15, 0.15]); // 0.21, kept, though each component is below 0.2
    close(move(w, 0.18, 0.24), [0.18, 0.24]); // 0.3, kept
    close(move(w, 0.3, 0.4), [0.6, 0.8]); // 0.5 > 0.4: length 1
  });

  test('RadialScaling clamps the magnitude to MaxRadius; Normalize gives length 1, zero stays zero', () => {
    close(move(axes(pair(['R']), [modifier('R', 'RadialScaling', 'MaxRadius: 0.25')]), 0.3, 0.4), [0.15, 0.2]);
    close(move(axes(pair(['R']), [modifier('R', 'RadialScaling', 'MaxRadius: 0.25')]), 0.06, 0.08), [0.06, 0.08]);
    const n = axes(pair(['Norm']), [modifier('Norm', 'Normalize')]);
    close(move(n, 0.03, 0.04), [0.6, 0.8]);
    close(move(n, 0, 0), [0, 0]);
  });

  test('AxisSwizzle YXZ swaps X and Y; ZYX on a 2D value takes Z, which is 0', () => {
    close(move(axes(pair(['W']), [modifier('W', 'AxisSwizzle', 'SwizzleOrder: YXZ')]), 0.25, 0.5), [0.5, 0.25]);
    close(move(axes(pair(['W']), [modifier('W', 'AxisSwizzle', 'SwizzleOrder: ZYX')]), 0.25, 0.5), [0, 0.5]);
  });

  test('modifiers that change nothing on a vector are accepted: Linear curves, Clamp without bounds', () => {
    const w = axes(pair(['L', 'E', 'C', 'K']), [
      modifier('L', 'ResponseCurve', 'CurveType: Linear'), modifier('E', 'ResponseCurve', 'CurveType: Exponential'),
      modifier('C', 'ResponseCurve', 'CurveType: Custom'), modifier('K', 'Clamp'),
    ]);
    expect(w.getSnapshot().refusedBindings).toEqual([]);
    close(move(w, 0.25, 0.5), [0.25, 0.5]);
  });

  test('a composite takes the pipeline too: Right - Left is X, Up - Down is Y, normalised', () => {
    const w = axes(`  - Action: Move\n    CompositeInputs:\n      Up: { Device: Keyboard, Input: Key.W }\n      Down: { Device: Keyboard, Input: Key.S }\n      Left: { Device: Keyboard, Input: Key.A }\n      Right: { Device: Keyboard, Input: Key.D }\n    Modifiers: [Scale]\n`,
      [modifier('Scale', 'AxisScale', 'ScaleX: 0.5')]);
    w.setRawInput('Key.D', 1);
    w.setRawInput('Key.W', 1);
    close(w.getSnapshot().actions.Move as number[], [Math.SQRT1_2 / 2, Math.SQRT1_2]);
  });

  test('an axis binding is on when its value after modifiers is nonzero (§11.10 rule 2)', () => {
    const w = axes(pair(['D'], 'Look'), [modifier('D', 'DeadZone', 'InnerThreshold: 0.3, DeadZoneShape: Radial')]);
    w.setRawInput('Gamepad.LeftStick.X', 0.2);
    w.setRawInput('Gamepad.LeftStick.Y', 0.2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Gamepad.LeftStick.Y', -0.3);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('the highest-Priority binding with a nonzero value gives the value', () => {
    const w = axes(pair() + stick('Gamepad.RightStick') + '    Priority: 1\n');
    close(move(w, 0.25, 0), [0.25, 0]);
    w.setRawInput('Gamepad.RightStick.Y', 0.5);
    close(w.getSnapshot().actions.Move as number[], [0, 0.5]);
  });

  test('an Axis3D binding of three inputs, with AxisScale on Z', async () => {
    const { InputRouter } = await import('../src/index.ts');
    const files = [
      doc('input_action', 'Name: Hand\nValueType: Axis3D\nTriggerBehavior: WhileHeld\n'),
      doc('input_modifier', 'Name: Z\nType: AxisScale\nParams: { ScaleZ: -2 }\n'),
      set('Main', ['Hand']),
      doc('input_mapping', 'ActionSet: Main\nBindings:\n  - Action: Hand\n    Inputs:\n      - { Device: Gyro, Input: Gyro.Pitch }\n      - { Device: Gyro, Input: Gyro.Yaw }\n      - { Device: Gyro, Input: Gyro.Roll }\n    Modifiers: [Z]\n'),
    ];
    const { game } = loadGame([{ path: 'g.yaml', text: files.join('\n') }]);
    const router = new InputRouter(game);
    router.process([['Gyro.Pitch', 0.5], ['Gyro.Roll', 0.25]], () => router.sets, () => {}, 0);
    expect(router.vectorValue('Hand', router.sets)).toEqual([0.5, 0, -0.5]);
    expect(router.refusedBindings()).toEqual([]);
  });

  test.each([
    ['ResponseCurve Exponential 2', 'ResponseCurve', 'CurveType: Exponential, Exponent: 2', 'Move'],
    ['ResponseCurve SCurve', 'ResponseCurve', 'CurveType: SCurve', 'Move'],
    ['ResponseCurve Custom with points', 'ResponseCurve', 'CurveType: Custom, CurvePoints: [{ In: 0, Out: 0 }, { In: 1, Out: 0.5 }]', 'Move'],
    ['Clamp with a bound', 'Clamp', 'Max: 0.5', 'Move'],
    ['TriggerThreshold', 'TriggerThreshold', '', 'Move'],
    ['Custom', 'Custom', 'CalculatorClass: X', 'Move'],
    ['AxisSwizzle YZX (sources or destinations?)', 'AxisSwizzle', 'SwizzleOrder: YZX', 'Move'],
    ['AxisSwizzle that is not an order of XYZ', 'AxisSwizzle', 'SwizzleOrder: XX', 'Move'],
    ['a Radial DeadZone on Axis3D', 'DeadZone', 'DeadZoneShape: Radial', 'Hand'],
    ['MultiplierX on Axis3D', 'Sensitivity', 'MultiplierX: 2', 'Hand'],
  ])('%s is left out and listed as not-implemented', (_label, type, params, action) => {
    const bind = action === 'Hand'
      ? '  - Action: Hand\n    Inputs:\n      - { Device: Gyro, Input: Gyro.Pitch }\n      - { Device: Gyro, Input: Gyro.Yaw }\n      - { Device: Gyro, Input: Gyro.Roll }\n    Modifiers: [M]\n'
      : pair(['M']);
    const w = axes(bind + pair(), [modifier('M', type, params)]);
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.code])).toEqual([[action, 'not-implemented']]);
    if (action === 'Move') close(move(w, 0.25, 0.5), [0.25, 0.5]); // the other binding still works
  });

  test('a composite with Forward and Backward slots, or on Axis3D, is left out as not-implemented', () => {
    const w = axes('  - Action: Move\n    CompositeInputs:\n      Forward: { Device: Keyboard, Input: Key.W }\n      Backward: { Device: Keyboard, Input: Key.S }\n'
      + '  - Action: Hand\n    CompositeInputs:\n      Up: { Device: Keyboard, Input: Key.Q }\n');
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.code])).toEqual([['Move', 'not-implemented'], ['Hand', 'not-implemented']]);
  });

  test('a Move whose bindings are all refused gives zeros, not WASD or the refused composite', () => {
    const w = axes('  - Action: Move\n    CompositeInputs:\n      Up: { Device: Keyboard, Input: Key.W }\n    Modifiers: [S]\n',
      [modifier('S', 'ResponseCurve', 'CurveType: SCurve')]);
    w.setRawInput('Key.W', 1);
    expect(w.getSnapshot().actions.Move).toEqual([0, 0]);
  });

  test('an Axis2D binding with neither two inputs nor one 2D input is data-refused', () => {
    const w = axes(stick('Gamepad.LeftTrigger'), [], { ignoreIssues: true });
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.input, r.code])).toEqual([['Move', 'Gamepad.LeftTrigger', 'data-refused']]);
  });
});

describe('local players (§11.9)', () => {
  const two = (trigger: string, extra: Partial<Parameters<typeof world>[0]> = {}) =>
    basic(trigger, { placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 1\n'], ...extra });

  test('each player drives the instance with its PlayerIndex; held state is per player', () => {
    const w = two('WhileHeld');
    expect(w.getSnapshot().instances.map((i) => i.controlled)).toEqual([true, true]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([2, 0]);
    w.setRawInput('Key.Space', 1, 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([2, 2]);
  });

  test('a press by one player does not complete the other player\'s chord or press', () => {
    const w = basic('OnPressed', {
      placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 1\n'], mappings: mapping('Main', { Act: ['Key.LeftShift+Key.1'] }),
    });
    w.setRawInput('Key.LeftShift', 1, 0);
    w.setRawInput('Key.1', 1, 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    w.setRawInput('Key.1', 1, 0);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
  });

  test('each player\'s sets follow the tags of its own instance', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'ActivationTags: { BlockedTags: [State.Busy] }\n') + '\n' + set('Vehicle', ['Act'], 'ActivationTags: { RequiredTags: [State.Busy] }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }) + '\n' + mapping('Vehicle', { Act: ['Key.E'] }),
      placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 1\n'],
    });
    w.controller('q').applyEffect('Busy');
    w.advance(0.1);
    expect(w.getSnapshot().players?.map((p) => [p.index, p.instance, p.actionSets])).toEqual([[0, 'p', ['Main']], [1, 'q', ['Vehicle']]]);
    expect(w.getSnapshot().actionSets).toEqual(['Main']);
    w.setRawInput('Key.Space', 1, 1);
    w.setRawInput('Key.E', 1, 0);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    w.setRawInput('Key.E', 1, 1);
    w.setRawInput('Key.Space', 1, 0);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 1]);
  });

  test('each player has its own input buffer (§11.7)', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'InputBuffer: { Enabled: true, BufferWindow: 0.3, MaxBufferSize: 2 }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
      tasks: '  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\nTags:\n  ActivationBlockedTags: [State.Busy]\n',
      placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 1\n'],
    });
    const hp = w.controller('p').applyEffect('Busy').handle!;
    w.controller('q').applyEffect('Busy');
    w.setRawInput('Key.Space', 1, 0);
    w.advance(0.1); // p blocked: buffered in player 0's buffer; q pressed nothing
    w.controller('p').removeEffect(hp);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
  });

  test('the mover moves each controlled instance from its own player\'s Move', () => {
    const w = basic('OnPressed', { placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 1\n'] });
    w.setRawInput('Key.D', 1, 1);
    w.advance(0.1);
    const s = w.getSnapshot();
    expect(s.instances.map((i) => i.intent?.velocity[0])).toEqual([0, 5]);
    expect(s.actions.Move).toEqual([0, 0]);
    expect(s.players?.map((p) => p.actions.Move)).toEqual([[0, 0], [1, 0]]);
  });

  test('a one-player game has no players field; a bad player index is refused', () => {
    const w = basic('OnPressed');
    w.advance(0.1);
    expect('players' in w.getSnapshot()).toBe(false);
    expect(() => w.setRawInput('Key.Space', 1, -1)).toThrow(/player must be an integer from 0/);
    expect(() => w.setRawInput('Key.Space', 1, 0.5)).toThrow(/player must be an integer from 0/);
  });

  test('input to a player that controls nothing goes nowhere', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1, 3);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
  });
});

describe('remapping (§11.8)', () => {
  test('a remap takes effect at the next update, for every player; the old input does nothing', () => {
    const w = basic('OnPressed', { placements: ['    PlayerIndex: 0\n', '    PlayerIndex: 1\n'] });
    expect(w.remapBinding('Act', 'Key.Space', 'Key.Q')).toEqual([]);
    expect(w.bindingsForAction('Act').map((b) => b.inputs.map((i) => i.input))).toEqual([['Key.Q'], ['Key.E']]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(0);
    w.setRawInput('Key.Q', 1);
    w.setRawInput('Key.Q', 1, 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 1]);
    expect(w.getBindingOverrides()).toEqual([{ set: 'Main', platform: 'PC', binding: 0, slot: 0, input: 'Key.Q' }]);
  });

  test('a remap is processed in call order with input calls', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Q', 1);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1);
    // Q was pressed before the remap: held when the binding changed, it stays off until released.
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Q', 0);
    w.setRawInput('Key.Q', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  const twoActions = (other = '') => world({
    actions: action('Act', 'OnPressed') + '\n' + action('Other', 'OnPressed'),
    sets: set('Main', ['Act', 'Other']),
    mappings: rawMapping('Main', [['Act', 'Key.Space'], ['Other', 'Key.E', other]]),
    grants: '  - AbilityClass: Count\n    InputID: Act\n',
  });

  test('a conflict in the same set is reported (warn) and both bindings use the input', () => {
    const w = twoActions();
    expect(w.remapBinding('Act', 'Key.Space', 'Key.E')).toEqual([{ set: 'Main', platform: 'PC', binding: 1, action: 'Other', slot: 0, input: 'Key.E' }]);
    expect(w.bindingsForAction('Other')[0]!.inputs[0]!.input).toBe('Key.E');
  });

  test('swap: the conflicting binding takes the old input', () => {
    const w = twoActions();
    w.remapBinding('Act', 'Key.Space', 'Key.E', { conflict: 'swap' });
    expect(w.bindingsForAction('Other')[0]!.inputs[0]!.input).toBe('Key.Space');
    expect(w.bindingsForAction('Act')[0]!.inputs[0]!.input).toBe('Key.E');
  });

  test('bIsRebindable: false is refused, and so is a swap with it; nothing changes', () => {
    const w = twoActions('    bIsRebindable: false\n');
    expect(() => w.remapBinding('Other', 'Key.E', 'Key.Q')).toThrow(/not rebindable/);
    expect(() => w.remapBinding('Act', 'Key.Space', 'Key.E', { conflict: 'swap' })).toThrow(/cannot swap with action "Other"/);
    expect(() => w.remapBinding('Act', 'Key.Z', 'Key.Q')).toThrow(/no binding of the action uses "Key.Z"/);
    expect(() => w.remapBinding('Act', 'Key.Space', '')).toThrow(/non-empty/);
    expect(w.getBindingOverrides()).toEqual([]);
    expect(w.bindingsForAction('Other')[0]!.rebindable).toBe(false);
  });

  test('a remap that would make the binding refused is refused', () => {
    const w = world({
      actions: doc('input_action', 'Name: Move\nValueType: Axis2D\n'), sets: set('Main', ['Move']),
      mappings: doc('input_mapping', 'ActionSet: Main\nPlatform: PC\nBindings:\n  - Action: Move\n    Inputs:\n      - { Device: Gamepad, Input: Gamepad.LeftStick }\n'),
      grants: '  - AbilityClass: Count\n    InputID: Move\n',
    });
    expect(() => w.remapBinding('Move', 'Gamepad.LeftStick', 'Key.W')).toThrow(/would be refused/);
    w.remapBinding('Move', 'Gamepad.LeftStick', 'Gamepad.RightStick');
    w.setRawInput('Gamepad.RightStick.X', 1);
    w.advance(0.1);
    expect(w.getSnapshot().actions.Move).toEqual([1, 0]);
  });

  test('reset to defaults restores the set\'s authored inputs', () => {
    const w = basic('OnPressed');
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.resetBindings('Main');
    expect(w.getBindingOverrides()).toEqual([]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    expect(() => w.resetBindings('Nope')).toThrow(/unknown Action Set/);
  });

  test('overrides are plain data: saved from one world and given back to another', () => {
    const a = twoActions();
    a.remapBinding('Act', 'Key.Space', 'Key.E', { conflict: 'swap' });
    const saved = JSON.parse(JSON.stringify(a.getBindingOverrides()));
    const b = twoActions();
    b.setBindingOverrides(saved);
    expect(b.getBindingOverrides()).toEqual(saved);
    b.setRawInput('Key.E', 1);
    b.advance(0.1);
    expect(hits(b)).toBe(1);
    expect(() => b.setBindingOverrides([{ set: 'Main', platform: 'PC', binding: 9, slot: 0, input: 'Key.Q' }])).toThrow(/no binding 9/);
    expect(() => b.setBindingOverrides([{ set: 'Main', platform: 'PC', binding: 0, slot: 1, input: 'Key.Q' }])).toThrow(/no input slot/);
    expect(b.getBindingOverrides()).toEqual(saved);
  });

  test('a held binding that is rebound turns off with no OnReleased; WaitInputRelease completes', () => {
    const w = basic('OnReleased', { tasks: '  - Type: WaitInputRelease\n    Params: { InputID: Act }\n  - Type: ApplyEffectToOwner\n    Params: { EffectClass: Tick }\n' });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.controller('p').tryActivateAbility(w.controller('p').grantedAbilities()[0]!.handle);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1);
    // Not released by the player: no OnReleased trigger; the action is no longer held, so the wait ends.
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });
});
