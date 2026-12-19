// world.unload (§18.3 "Unloading a Scene", §4.3 for a call that destroys several GCs) and the `unload` playtest step.
import { describe, expect, test } from 'vitest';
import { normalizeAbility } from '../src/gc/abilities.ts';
import type { GameplayController } from '../src/gc/controller.ts';
import { controllerFromConfig } from '../src/gc/from-config.ts';
import { createHeadlessHost, createWorld, loadGame, parseScript, runScript } from '../src/index.ts';
import { arenaFiles } from './helpers.ts';

const game = () => loadGame(arenaFiles()).game;
const ARENA = ['player-1', 'goblin-1', 'goblin-2'];

// The cooldown removal after the wait is a cleanup task: it runs when the attempt is cancelled (§8.6).
const hold = normalizeAbility({
  Name: 'Hold',
  Tasks: [
    { Type: 'ApplyEffectToOwner', Params: { EffectClass: 'FireballCooldown_5s' } },
    { Type: 'WaitDelay', Params: { Duration: 10 } },
    { Type: 'RemoveEffectFromOwner', Params: { EffectClass: 'FireballCooldown_5s' } },
  ],
});

/** Arena with goblin-2 in the lava pit and every instance holding an active `Hold`; logs events by instance id. */
function setup() {
  const regionEvents: string[] = [];
  const w = createWorld(game(), 'Arena', { onRegion: (e) => regionEvents.push(`${e.event} ${e.region} ${e.instance}`) });
  w.setAnchorPose('goblin-2', [0, 0, 10]);
  w.advance(0.1);
  expect(w.regionsOf('goblin-2')).toEqual(['LavaPit']);
  const gcs = new Map(ARENA.map((id) => [w.controller(id), id] as const));
  for (const gc of gcs.keys()) expect(gc.tryActivateAbility(gc.grantAbility(hold)!).activated).toBe(true);
  const group = w.controller('player-1').group;
  const log: string[] = [];
  const name = (gc: GameplayController) => gcs.get(gc) ?? 'outside';
  group.observer = {
    created: () => {},
    effect: (gc, e) => log.push(`${name(gc)} ${e.event} ${e.effect}`),
    ability: (gc, e) => log.push(`${name(gc)} ${e.event} ${e.ability}`),
  };
  return { w, group, gcs, log, regionEvents };
}

describe('world.unload', () => {
  test('the instances are destroyed in creation order, one whole cleanup after another, as §4.3 says', () => {
    const { w, gcs, log } = setup();
    const seen: string[] = [];
    // Each cleanup is whole before the next starts: while one instance's events are emitted, the
    // instances after it are not destroyed yet and the ones before it have left the world.
    const group = w.controller('player-1').group;
    const observer = group.observer!;
    group.observer = {
      ...observer,
      effect: (gc, e) => {
        observer.effect(gc, e);
        seen.push(`${gcs.get(gc)}: ${[...gcs.keys()].map((g) => (g.destroyed ? 'x' : '-')).join('')} ${w.instanceIds.join(',')}`);
      },
    };
    w.unload();
    // Each block starts with step 1: the attempt is cancelled after its cleanup task ran; then step 3.
    for (const id of ARENA) {
      const block = log.filter((l) => l.startsWith(`${id} `));
      expect(block[0]).toBe(`${id} removed FireballCooldown_5s`);
      expect(block.indexOf(`${id} cancelled Hold`)).toBeGreaterThan(0);
      expect(block.at(-1)).not.toContain('cancelled');
    }
    // The blocks are contiguous: player-1's, then goblin-1's, then goblin-2's.
    const order = log.map((l) => l.split(' ')[0]).filter((id, i, all) => id !== all[i - 1]);
    expect(order).toEqual(ARENA);
    expect(log).toContain('goblin-2 removed LavaBurnEffect');
    for (const s of seen) {
      if (s.startsWith('player-1')) expect(s).toBe('player-1: x-- player-1,goblin-1,goblin-2');
      if (s.startsWith('goblin-1')) expect(s).toBe('goblin-1: xx- goblin-1,goblin-2');
      if (s.startsWith('goblin-2')) expect(s).toBe('goblin-2: xxx goblin-2');
    }
    for (const gc of gcs.keys()) {
      expect(gc.destroyed).toBe(true);
      expect(gc.activeEffects()).toEqual([]);
      expect(gc.grantedAbilities()).toEqual([]);
    }
  });

  test('an effect instigated on a GC outside the world keeps running with no instigator; that GC is not destroyed', () => {
    const { w, group } = setup();
    const outside = controllerFromConfig(game(), 'Goblin', { group });
    const player = w.controller('player-1');
    const h = outside.applyEffect('FireballCooldown_5s', { source: player }).handle!;
    w.unload();
    expect(outside.destroyed).toBe(false);
    expect(group.controllers).toEqual([outside]);
    expect(outside.activeEffects().map((e) => e.handle)).toContain(h);
    expect(outside.captureState().effects.find((e) => e.handle === h)!.source).toBeUndefined();
  });

  test('the regions are torn down after the instances, and no exit is reported for their members', () => {
    const { w, regionEvents, log } = setup();
    const regionsDuring: number[] = [];
    const group = w.controller('player-1').group;
    const observer = group.observer!;
    group.observer = { ...observer, effect: (gc, e) => { observer.effect(gc, e); regionsDuring.push(w.getSnapshot().regions.length); } };
    w.unload();
    expect(regionsDuring.length).toBeGreaterThan(0);
    expect(regionsDuring.every((n) => n === 1)).toBe(true);
    expect(regionEvents).toEqual(['entered LavaPit goblin-2']);
    // The region's effects went with goblin-2's GC, as ordinary removals of its cleanup.
    expect(log.filter((l) => l.includes('LavaBurn') || l.includes('Region'))).toEqual(['goblin-2 removed LavaBurnEffect', 'goblin-2 removed <Region LavaPit GrantedTags>']);
    expect(w.getSnapshot().regions).toEqual([]);
    w.advance(0.1);
    w.evaluateRegions();
    expect(regionEvents).toEqual(['entered LavaPit goblin-2']);
  });

  test('requested inside an operation, it is carried out when the outermost operation completes', () => {
    const w = createWorld(game(), 'Arena');
    const goblin = w.controller('goblin-1');
    const seen: string[] = [];
    goblin.group.observer = {
      created: () => {},
      effect: (gc, e) => {
        if (gc !== goblin || e.event !== 'applied') return;
        w.unload();
        w.unload(); // a second request does nothing
        seen.push(`in handler: ${w.instanceIds.join(',')} destroyed=${goblin.destroyed} regions=${w.getSnapshot().regions.length}`);
      },
      ability: () => {},
    };
    goblin.applyEffect('SimpleDamageEffect');
    expect(seen).toEqual(['in handler: player-1,goblin-1,goblin-2 destroyed=false regions=1']);
    expect(goblin.destroyed).toBe(true);
    expect(w.instanceIds).toEqual([]);
    expect(w.getSnapshot().regions).toEqual([]);
  });

  test('idempotent: a second call and a call on an unloaded world do nothing', () => {
    const { w, log } = setup();
    w.unload();
    const n = log.length;
    let heard = 0;
    w.subscribe(() => heard++);
    w.unload();
    expect(log.length).toBe(n);
    expect(heard).toBe(0);
  });

  test('an unloaded world holds nothing; calls that name an instance throw, the others work', () => {
    const w = createWorld(game(), 'Arena');
    w.setRawInput('Key.D', 1);
    w.advance(0.1);
    w.unload();
    const snap = w.getSnapshot();
    expect(snap.instances).toEqual([]);
    expect(snap.regions).toEqual([]);
    expect(snap.spawnPoints).toEqual([]);
    expect(snap.scene).toBe('Arena');
    expect(w.instanceIds).toEqual([]);
    expect(() => w.controller('player-1')).toThrow(/unknown instance "player-1"/);
    expect(() => w.destroy('player-1')).toThrow(/destroy: unknown instance "player-1"/);
    expect(() => w.regionsOf('goblin-2')).toThrow(/unknown instance/);
    expect(() => w.setAnchorPose('player-1', [0, 0, 0])).toThrow(/unknown instance/);
    expect(() => w.setPlayerInstance(0, 'player-1')).toThrow(/unknown instance/);
    expect(() => w.save()).toThrow(/unloaded/);
    expect(() => w.load({})).toThrow(/unloaded/);
    w.setPlayerInstance(0, null);
    w.setRawInput('Key.D', 0);
    w.setRawInput('Key.A', 1);
    expect(w.bindingsForAction('Move').length).toBeGreaterThan(0);
    w.advance(0.5);
    w.evaluateRegions();
    expect(w.getSnapshot().instances).toEqual([]);
    expect(w.getSnapshot().time).toBeCloseTo(0.6);
    expect(w.activeCues()).toEqual([]);
  });

  test('a save taken before the unload loads into a new world of the same scene and gives the saved state', () => {
    const w = createWorld(game(), 'Arena');
    w.controller('goblin-1').applyEffect('SimpleDamageEffect');
    w.advance(0.2);
    const saved = JSON.parse(JSON.stringify(w.save()));
    const health = w.controller('goblin-1').currentValue('Health');
    w.unload();
    const next = createWorld(game(), 'Arena');
    next.load(saved);
    expect(next.instanceIds).toEqual(ARENA);
    expect(next.controller('goblin-1').currentValue('Health')).toBe(health);
    expect(JSON.parse(JSON.stringify(next.save()))).toEqual(saved);
  });
});

describe('the unload playtest step', () => {
  const steps = [{ advance: 0.1 }, { observe: 'before' }, { unload: true }, { advance: 0.1 }, { observe: 'after' }];

  test('parsed, run by the headless host with the same output twice, refused by a host that cannot unload', async () => {
    const script = parseScript({ steps });
    expect(script.steps[2]).toEqual({ unload: true });
    expect(() => parseScript({ steps: [{ unload: 1 }] })).toThrow(/steps\[0\]\.unload: must be true/);
    const run = async () => JSON.stringify(await runScript(script, createHeadlessHost(createWorld(game(), 'Arena'))));
    const out = await run();
    expect(await run()).toBe(out);
    const parsed = JSON.parse(out);
    expect(parsed.before.instances.length).toBe(3);
    expect(parsed.after.instances).toEqual([]);
    expect(parsed.after.regions).toEqual([]);
    const h = createHeadlessHost(createWorld(game(), 'Arena'));
    await expect(runScript(script, { set: h.set, advance: h.advance, snapshot: h.snapshot })).rejects.toThrow(/cannot unload/);
  });
});
