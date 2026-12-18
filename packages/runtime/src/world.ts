import type { Entity, Game } from './game.ts';
import { AnchorStore } from './anchors.ts';
import { SceneRefusedError } from './errors.ts';
import { InputRouter, moveKeys, RawInput, type ActionEdge, type MoveKeys } from './input.ts';
import type { ViewerPort } from './port.ts';
import { containsPoint, type RegionShape } from './region-geometry.ts';
import {
  type CueSnapshot,
  freeze,
  type InstanceSnapshot,
  type Quat,
  type RegionSnapshot,
  type Snapshot,
  type SpawnPointSnapshot,
  type Vec3,
} from './snapshot.ts';
import { ControllerGroup, GameplayController, type EffectHandle } from './gc/controller.ts';
import type { EffectDefinition } from './gc/effects.ts';
import { controllerFromConfig } from './gc/from-config.ts';

export const DEFAULT_MOVE_SPEED = 5;
const IDENTITY: Quat = [0, 0, 0, 1];

/** Name of the generated effect holding a placement's `StartupTags` (§18.2 rule 4); not a legal entity name. */
export const STARTUP_TAGS_EFFECT = '<StartupTags>';
/** Name of the generated effect holding a region's `GrantedTags` (§17.4); not a legal entity name. */
export const regionTagsEffect = (region: string) => `<Region ${region} GrantedTags>`;

interface Instance {
  id: string;
  controller: string;
  gc: GameplayController;
  position: Vec3 | null;
  rotation: Quat;
  controlled: boolean;
}

interface Region {
  name: string;
  shape: RegionShape;
  requireTags: string[];
  excludeTags: string[];
  effects: string[];
  tagsEffect: EffectDefinition | null;
  /** Instance id -> the effect instances this region applied to it on its current entry. */
  members: Map<string, EffectHandle[]>;
}

export interface World extends ViewerPort {
  readonly game: Game;
  readonly sceneName: string;
  /** The Gameplay Controller of a placed instance, by instance id. Throws on an unknown id. */
  controller(id: string): GameplayController;
  /** The placed instances' ids, in placement (creation) order. */
  readonly instanceIds: readonly string[];
  /**
   * One region membership evaluation (§17.4) at the group's current time, outside `advance`: every
   * entry, then every exit. For a host that owns the clock (`WorldOptions.group`).
   */
  evaluateRegions(): void;
  /** The names of the regions an instance is a member of, in declared order. */
  regionsOf(id: string): string[];
}

/** A region entry or exit, reported after its applications or its removals (§17.4). */
export interface RegionEvent { event: 'entered' | 'left'; region: string; instance: string }

export interface WorldOptions {
  /** A scene document to load in place of the game's scene entities (`sceneName` is then ignored). */
  scene?: Entity;
  /**
   * The group the placements' controllers join (its curves, observer and clock). When given, the
   * caller owns the clock: loading does not flush the group's events due at t = 0, and the caller
   * evaluates regions with `evaluateRegions()` instead of calling `advance`.
   */
  group?: ControllerGroup;
  /** Called at each region entry and exit, including those of the evaluation at load. */
  onRegion?: (e: RegionEvent) => void;
}

function tagsEffect(name: string, tags: readonly string[]): EffectDefinition {
  return {
    name, durationPolicy: 'Infinite', modifiers: [], grantedTags: [...tags],
    requiredTags: [], blockedTags: [], executionPolicy: 'RunInParallel', priority: 0,
  };
}

function regionShape(r: Entity, where: string): RegionShape {
  const origin = r.Origin as Vec3;
  switch (r.Shape) {
    case 'Sphere':
      return { shape: 'Sphere', origin, radius: r.Radius };
    case 'Box':
      return { shape: 'Box', origin, halfExtents: r.HalfExtents, ...(r.Orientation && { orientation: r.Orientation }) };
    case 'Capsule':
      return { shape: 'Capsule', origin, p0: r.P0, p1: r.P1, radius: r.Radius };
    default:
      throw new Error(`${where}: unknown Shape ${JSON.stringify(r.Shape)}`);
  }
}

/**
 * A placement's `Team` (§18.2 rule 6), replacing its configuration's (§17.2). Undefined when the
 * placement has none: the controller then takes the configuration's `Team`, if any.
 */
function placementTeam(placement: Entity): string | undefined {
  return placement.Team;
}

/**
 * This runtime has one local player, `PlayerIndex: 0` (§11.9 rule 1). A placement naming another
 * index is the GC of a player that does not exist here, so it receives no input (rule 4).
 */
const LOCAL_PLAYER = 0;

/** Load a scene (§18.3: regions, then placements in declaration order, then spawn points). */
export function createWorld(game: Game, sceneName?: string, options: WorldOptions = {}): World {
  const scenes = game.byType.scene ?? {};
  const name: string | undefined = options.scene ? options.scene.Name : sceneName ?? Object.keys(scenes)[0];
  const scene = options.scene ?? (name === undefined ? undefined : scenes[name]);
  if (!scene || name === undefined) {
    throw new Error(sceneName ? `Unknown scene "${sceneName}"` : 'The game has no scene');
  }
  const configs = game.byType.gameplay_controller ?? {};
  const refuse = (message: string): never => {
    throw new SceneRefusedError(name, message);
  };

  // §18.2 rule 11: a scene with an authoring error is not loaded at all, so every placement and
  // region is checked before anything is created.
  const seen = new Set<string>();
  const indexes = new Map<number, string>();
  (scene.Placements ?? []).forEach((p: Entity, index: number) => {
    const where = `Scene "${name}" placement ${index}`;
    if (!configs[p.Controller]) refuse(`${where}: unknown controller "${p.Controller}"`);
    if (p.Enabled === false) return;
    const id: string = p.InstanceId ?? `${p.Controller}#${index}`;
    if (seen.has(id)) refuse(`${where}: duplicate InstanceId "${id}"`);
    seen.add(id);
    const known = new Set(controllerFromConfig(game, p.Controller, { startupEffects: false }).attributeNames);
    for (const attr of Object.keys(p.AttributeOverrides ?? {})) {
      if (!known.has(attr)) {
        refuse(`${where} ("${id}"): AttributeOverrides names attribute "${attr}", which controller "${p.Controller}" does not register`);
      }
    }
    // §18.2 rule 7: two enabled placements naming one PlayerIndex are an authoring error.
    if (p.PlayerIndex !== undefined) {
      const other = indexes.get(p.PlayerIndex);
      if (other !== undefined) refuse(`${where} ("${id}"): PlayerIndex ${p.PlayerIndex} is already given to "${other}" (§18.2)`);
      indexes.set(p.PlayerIndex, id);
    }
  });
  for (const r of (scene.Regions ?? []) as Entity[]) {
    // A region's Filter has only RequireTags and ExcludeTags (§17.4).
    const extra = Object.keys(r.Filter ?? {}).filter((k) => k !== 'RequireTags' && k !== 'ExcludeTags');
    if (extra.length) refuse(`Scene "${name}" region "${r.Name}": a region Filter has only RequireTags and ExcludeTags, not ${extra.join(', ')} (§17.4)`);
    if (!['Sphere', 'Box', 'Capsule'].includes(r.Shape)) refuse(`Scene "${name}" region "${r.Name}": unknown Shape ${JSON.stringify(r.Shape)}`);
  }

  // 1. Regions.
  const regionList: Region[] = [];
  const regionSnapshots: RegionSnapshot[] = (scene.Regions ?? []).map((r: Entity) => {
    regionList.push({
      name: r.Name,
      shape: regionShape(r, `Scene "${name}" region "${r.Name}"`),
      requireTags: r.Filter?.RequireTags ?? [],
      excludeTags: r.Filter?.ExcludeTags ?? [],
      effects: r.AppliedEffects ?? [],
      tagsEffect: r.GrantedTags?.length ? tagsEffect(regionTagsEffect(r.Name), r.GrantedTags) : null,
      members: new Map(),
    });
    return {
      name: r.Name,
      shape: r.Shape,
      origin: r.Origin,
      ...(r.Radius !== undefined && { radius: r.Radius }),
      ...(r.HalfExtents && { halfExtents: r.HalfExtents }),
      ...(r.Orientation && { orientation: r.Orientation }),
      ...(r.P0 && { p0: r.P0 }),
      ...(r.P1 && { p1: r.P1 }),
      effects: r.AppliedEffects ?? [],
      tags: r.GrantedTags ?? [],
    };
  });

  // 2. Placements, in declaration order, each with its controller and startup state (§18.2). All
  // their controllers share one group: one clock and order of events (§9.3 rule 4), and the
  // candidates of each other's spatial queries (§17.2). Anchors are the poses the world stores.
  const group = options.group ?? new ControllerGroup();
  const anchors = new AnchorStore();
  const instances: Instance[] = [];
  const byId = new Map<string, Instance>();
  (scene.Placements ?? []).forEach((p: Entity, index: number) => {
    const where = `Scene "${name}" placement ${index}`;
    if (p.Enabled === false) return;
    const id: string = p.InstanceId ?? `${p.Controller}#${index}`;

    // Base initialisation, then AttributeOverrides as Base Values (checked above).
    const overrides: Record<string, number> = p.AttributeOverrides ?? {};
    const gc = controllerFromConfig(game, p.Controller, {
      baseValues: overrides, group, team: placementTeam(p),
      anchor: () => anchors.get(id)?.position ?? p.Position ?? null,
    });
    // StartupTags: one generated Infinite effect, separate from the OwnedTags one.
    if (p.StartupTags?.length) gc.applyEffect(tagsEffect(STARTUP_TAGS_EFFECT, p.StartupTags));
    // StartupEffects, in listed order.
    (p.StartupEffects ?? []).forEach((effect: string, i: number) => {
      try {
        gc.applyEffect(effect);
      } catch (e) {
        throw new Error(`${where} ("${id}") StartupEffects[${i}] (${effect}): ${e instanceof Error ? e.message : String(e)}`);
      }
    });

    // §18.2 rule 7: the placement with `PlayerIndex` is the GC that local player controls.
    const controlled = p.PlayerIndex === LOCAL_PLAYER;
    const inst: Instance = {
      id,
      controller: p.Controller,
      gc,
      position: p.Position ?? null,
      rotation: p.Rotation ?? IDENTITY,
      controlled,
    };
    instances.push(inst);
    byId.set(id, inst);
  });

  // 3. Spawn points.
  const spawnPoints: SpawnPointSnapshot[] = (scene.SpawnPoints ?? []).map((s: Entity) => ({
    name: s.Name,
    position: s.Position,
    rotation: s.Rotation ?? IDENTITY,
    tags: s.Tags ?? [],
  }));

  freeze(regionSnapshots);
  freeze(spawnPoints);

  const keys: MoveKeys = moveKeys(game);
  const input = new RawInput();
  // Input to abilities (§11). Only the controlled instance receives input (§11.9 rule 4): the
  // placement with `PlayerIndex: 0`. A scene without one has no controlled instance.
  const router = new InputRouter(game, () => group.nextOrder());
  for (const inst of instances) {
    for (const g of inst.gc.grantedAbilities()) {
      const trigger = g.inputId === undefined ? undefined : router.actions.get(g.inputId)?.trigger;
      if (trigger && InputRouter.UNSUPPORTED.includes(trigger)) {
        throw new Error(`Instance "${inst.id}": ability ${g.ability} is bound to action "${g.inputId}", whose TriggerBehavior ${trigger} is not implemented`);
      }
    }
  }
  const controlledInst = instances.find((i) => i.controlled);
  const activeSetsOf = (inst: Instance | undefined) =>
    inst ? router.activeSets((t) => inst.gc.allTagCount(t) > 0) : [];
  /** Raw input changes since the last advance, in call order; processed at the next instant. */
  let pending: [string, number][] = [];

  /** Input buffer (§11.7): triggers that activated nothing, with the set they came through. */
  let buffered: { action: string; set: string; at: number }[] = [];

  /** Attempts, in grant order and with no target, every grant whose InputID is the action's Name. */
  function fire(inst: Instance, action: string): { bound: boolean; activated: boolean } {
    let bound = false, activated = false;
    for (const g of inst.gc.grantedAbilities()) {
      if (g.inputId !== action) continue;
      bound = true;
      if (inst.gc.tryActivateAbility(g.handle).activated) activated = true;
    }
    return { bound, activated };
  }

  /**
   * Drains the input buffer at the current instant (§11.7), before this update's input calls:
   * expired entries are dropped, then entries are tried in order, skipping (and dropping) those whose
   * set is no longer active; the first that activates something clears the buffer. Entries that fail
   * stay for the next update until they expire.
   */
  function drainBuffer(inst: Instance): void {
    if (!buffered.length) return;
    const active = activeSetsOf(inst);
    buffered = buffered.filter((e) => {
      const set = active.find((s) => s.name === e.set);
      return set?.buffer !== undefined && time - e.at < set.buffer.window;
    });
    for (const e of buffered) {
      if (fire(inst, e.action).activated) {
        buffered = [];
        return;
      }
    }
  }

  /**
   * Routes the recorded input at the current instant, as outside calls (§11.9): each trigger
   * attempts the controlled instance's grants for the action (`fire`); held changes go to
   * setInputHeld (WaitInputRelease). A trigger from an input call that activates none of its grants
   * is buffered when the set it came through has `InputBuffer` enabled; past that set's
   * `MaxBufferSize`, the oldest entry of that set is dropped (one buffer, every set's entries).
   */
  function processInput(): void {
    const changes = pending;
    pending = [];
    const inst = controlledInst;
    if (!inst) return;
    drainBuffer(inst);
    router.process(changes, () => activeSetsOf(inst), routeEdge(inst), time);
  }

  /** Handles one edge of the router for `inst`: held changes, triggers and buffering (§11.7). */
  function routeEdge(inst: Instance) {
    return (edge: ActionEdge) => {
      if (edge.kind === 'held') {
        inst.gc.setInputHeld(edge.action, edge.held);
        return;
      }
      const r = fire(inst, edge.action);
      const config = edge.byInput && edge.set !== undefined ? router.sets.find((s) => s.name === edge.set)?.buffer : undefined;
      if (!config || !r.bound || r.activated) return;
      buffered.push({ action: edge.action, set: edge.set!, at: time });
      if (buffered.filter((e) => e.set === edge.set).length > config.max) {
        buffered.splice(buffered.findIndex((e) => e.set === edge.set), 1);
      }
    };
  }

  /**
   * Hold thresholds (§11.10): a hold that completes at `d` is processed at exactly `d`, like a wait
   * due then that began at its press: its key from the group's sequence, taken when the press was
   * routed, places it among the waits due at `d`. Holds due strictly before `until` split the
   * controllers' advance at their instant; with `until` itself (`atUpdate`), the holds due at the
   * update, after its input calls and regions.
   */
  function processHolds(until: number, atUpdate: boolean): void {
    const inst = controlledInst;
    if (!inst) return;
    for (let h = router.nextHold(); h && (atUpdate ? h.due <= until : h.due < until); h = router.nextHold()) {
      time = h.due;
      group.advanceUntil(h.due, h.key);
      router.processHolds(h.due, h.key, () => activeSetsOf(inst), routeEdge(inst));
      if (!atUpdate && router.nextHold()?.due !== h.due) group.flush();
    }
  }
  const listeners = new Set<() => void>();
  let tick = 0;
  let time = 0;
  let snapshot: Snapshot | null = null;

  const anchor = (inst: Instance): Vec3 | null => anchors.get(inst.id)?.position ?? inst.position;

  function inside(region: Region, inst: Instance): boolean {
    const p = anchor(inst);
    if (!p || !containsPoint(region.shape, p)) return false;
    return region.requireTags.every((t) => inst.gc.allTagCount(t) > 0) &&
      !region.excludeTags.some((t) => inst.gc.allTagCount(t) > 0);
  }

  /**
   * Region membership at the current instant (§17.4): every entry's applications first, then
   * every exit's removals. Regions in scene order, instances in placement order.
   */
  function evaluateRegions(): void {
    const exits: [Region, Instance][] = [];
    for (const region of regionList) {
      for (const inst of instances) {
        const isIn = inside(region, inst);
        const wasIn = region.members.has(inst.id);
        if (isIn && !wasIn) {
          const handles: EffectHandle[] = [];
          region.members.set(inst.id, handles);
          const apply = (effect: string | EffectDefinition) => {
            let result;
            try {
              result = inst.gc.applyEffect(effect, { source: null }); // a region has no instigator (§12.4, §17.4)
            } catch (e) {
              const n = typeof effect === 'string' ? effect : effect.name;
              throw new Error(`Region "${region.name}" applying ${n} to "${inst.id}": ${e instanceof Error ? e.message : String(e)}`);
            }
            // A rejected application is not retried until the next entry; an Instant one leaves no handle.
            if (result.handle !== null) handles.push(result.handle);
          };
          for (const effect of region.effects) apply(effect);
          if (region.tagsEffect) apply(region.tagsEffect);
          options.onRegion?.({ event: 'entered', region: region.name, instance: inst.id });
        } else if (!isIn && wasIn) {
          exits.push([region, inst]);
        }
      }
    }
    for (const [region, inst] of exits) {
      // Exactly the instances this region applied; one that already expired is simply gone.
      for (const h of region.members.get(inst.id)!) inst.gc.removeEffect(h);
      region.members.delete(inst.id);
      options.onRegion?.({ event: 'left', region: region.name, instance: inst.id });
    }
  }

  // Load at t = 0: regions exist before placements, so instances spawned inside get their effects
  // on the first evaluation, before the first snapshot.
  evaluateRegions();
  if (!options.group) group.flush();

  // Cues (§12) are read off the group after the gameplay of a tick is done; nothing reads them back.
  const idOf = new Map(instances.map((inst) => [inst.gc, inst.id] as const));
  let pendingCues: CueSnapshot[] = [];
  let tickCues: CueSnapshot[] = [];
  function collectCues(): void {
    tickCues = group.drainCues().map(({ controller, cue }) => ({
      tag: cue.cue, type: cue.type, instance: idOf.get(controller) ?? '',
      source: cue.source ? idOf.get(cue.source) ?? null : null, effect: cue.effect, level: cue.level, at: cue.at,
    }));
    pendingCues.push(...tickCues);
  }
  collectCues();

  function build(): Snapshot {
    const move = input.move(keys);
    const list: InstanceSnapshot[] = instances.map((inst) => {
      const pose = anchors.get(inst.id);
      const gc = inst.gc;
      const attributes: Record<string, number> = {};
      const base: Record<string, number> = {};
      for (const a of gc.attributeNames) {
        attributes[a] = gc.currentValue(a);
        base[a] = gc.baseValue(a);
      }
      let intent: InstanceSnapshot['intent'] = null;
      if (inst.controlled) {
        const speed = 'MoveSpeed' in attributes ? attributes.MoveSpeed! : DEFAULT_MOVE_SPEED;
        intent = { velocity: [move[0] * speed, 0, -move[1] * speed] };
      }
      return {
        id: inst.id,
        controller: inst.controller,
        team: gc.team ?? null,
        position: pose?.position ?? inst.position,
        rotation: pose?.rotation ?? inst.rotation,
        tags: [...gc.explicitTags().keys()].sort(),
        attributes,
        base,
        effects: gc.activeEffects().map((e) => e.effect),
        regions: regionList.filter((r) => r.members.has(inst.id)).map((r) => r.name),
        controlled: inst.controlled,
        intent,
        abilities: gc.grantedAbilities().map((g) => ({
          ability: g.ability, level: g.level, ...(g.inputId !== undefined && { inputId: g.inputId }), active: g.active,
        })),
        refusedAbilities: gc.refusedGrants(),
      };
    });
    return freeze({
      tick,
      time,
      scene: name!,
      instances: list,
      regions: regionSnapshots,
      spawnPoints,
      actions: { Move: move },
      actionSets: activeSetsOf(controlledInst).map((s) => s.name),
      refusedBindings: router.refusedBindings().map((r) => ({ ...r })),
      cues: tickCues.map((c) => ({ ...c })),
    });
  }

  return {
    game,
    sceneName: name,
    controller(id) {
      const inst = byId.get(id);
      if (!inst) throw new Error(`controller: unknown instance "${id}"`);
      return inst.gc;
    },
    instanceIds: freeze(instances.map((i) => i.id)),
    evaluateRegions() {
      evaluateRegions();
      snapshot = null;
    },
    regionsOf(id) {
      if (!byId.has(id)) throw new Error(`regionsOf: unknown instance "${id}"`);
      return regionList.filter((r) => r.members.has(id)).map((r) => r.name);
    },
    getSnapshot() {
      return (snapshot ??= build());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    advance(dt) {
      if (!(dt >= 0)) throw new Error(`advance: dt must be a non-negative number, got ${dt}`);
      tick += 1;
      const target = time + dt;
      processHolds(target, false);
      time = target;
      // The host rule at one instant: every controller up to t, then region applications and
      // removals at t, then the events due at t. Input recorded since the last tick is routed at
      // t, after the controllers reach t and before the regions. A hold due at t is a wait due at t.
      group.advanceUntil(time);
      processInput();
      evaluateRegions();
      processHolds(time, true);
      group.flush();
      collectCues();
      snapshot = null;
      for (const l of [...listeners]) l();
    },
    setAnchorPose(id, position, rotation) {
      if (!byId.has(id)) throw new Error(`setAnchorPose: unknown instance "${id}"`);
      anchors.set(id, position, rotation);
      snapshot = null;
    },
    drainCues() {
      const out = pendingCues;
      pendingCues = [];
      return out;
    },
    activeCues() {
      return instances.flatMap((inst) => inst.gc.activeCues().map((c) => ({
        tag: c.cue, type: c.type, instance: inst.id, source: c.source ? idOf.get(c.source) ?? null : null, effect: c.effect, level: c.level, at: c.at, count: c.count,
      })));
    },
    setRawInput(name, value) {
      input.set(name, value);
      pending.push([name, value]);
      snapshot = null;
    },
  };
}
