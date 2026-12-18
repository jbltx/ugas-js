import type { Entity, Game } from './game.ts';
import { AnchorStore } from './anchors.ts';
import { moveKeys, RawInput, type MoveKeys } from './input.ts';
import type { ViewerPort } from './port.ts';
import {
  freeze,
  type InstanceSnapshot,
  type Quat,
  type RegionSnapshot,
  type Snapshot,
  type SpawnPointSnapshot,
  type Vec3,
} from './snapshot.ts';

export const DEFAULT_MOVE_SPEED = 5;
const IDENTITY: Quat = [0, 0, 0, 1];

interface Instance {
  id: string;
  controller: string;
  position: Vec3 | null;
  rotation: Quat;
  tags: string[];
  attributes: Record<string, number>;
  controlled: boolean;
}

export interface World extends ViewerPort {
  readonly game: Game;
  readonly sceneName: string;
}

function isPlayerTag(tag: string): boolean {
  return tag === 'Faction.Player' || tag.startsWith('Faction.Player.');
}

/** Base values from the controller config's AttributeSets, then the placement's AttributeOverrides. */
function baseValues(controller: Entity, overrides: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const set of controller.AttributeSets ?? []) {
    for (const attr of set.Attributes ?? []) {
      if (typeof attr.BaseValue === 'number') out[attr.Name] = attr.BaseValue;
    }
  }
  return { ...out, ...overrides };
}

/** Load a scene (§18.3: regions, then placements in declaration order, then spawn points). */
export function createWorld(game: Game, sceneName?: string): World {
  const scenes = game.byType.scene ?? {};
  const name = sceneName ?? Object.keys(scenes)[0];
  const scene = name === undefined ? undefined : scenes[name];
  if (!scene || name === undefined) {
    throw new Error(sceneName ? `Unknown scene "${sceneName}"` : 'The game has no scene');
  }
  const controllers = game.byType.gameplay_controller ?? {};

  // 1. Regions.
  const regions: RegionSnapshot[] = (scene.Regions ?? []).map((r: Entity) => ({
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
  }));

  // 2. Placements, in declaration order.
  const instances: Instance[] = [];
  const ids = new Set<string>();
  let hasControlled = false;
  (scene.Placements ?? []).forEach((p: Entity, index: number) => {
    const controller = controllers[p.Controller];
    if (!controller) {
      throw new Error(`Scene "${name}" placement ${index}: unknown controller "${p.Controller}"`);
    }
    if (p.Enabled === false) return;
    const id: string = p.InstanceId ?? `${p.Controller}#${index}`;
    if (ids.has(id)) throw new Error(`Scene "${name}" placement ${index}: duplicate InstanceId "${id}"`);
    ids.add(id);
    const tags = [...new Set<string>([...(controller.OwnedTags ?? []), ...(p.StartupTags ?? [])])];
    const controlled = !hasControlled && tags.some(isPlayerTag);
    hasControlled ||= controlled;
    instances.push({
      id,
      controller: p.Controller,
      position: p.Position ?? null,
      rotation: p.Rotation ?? IDENTITY,
      tags,
      attributes: baseValues(controller, p.AttributeOverrides),
      controlled,
    });
  });

  // 3. Spawn points.
  const spawnPoints: SpawnPointSnapshot[] = (scene.SpawnPoints ?? []).map((s: Entity) => ({
    name: s.Name,
    position: s.Position,
    rotation: s.Rotation ?? IDENTITY,
    tags: s.Tags ?? [],
  }));

  freeze(regions);
  freeze(spawnPoints);

  const keys: MoveKeys = moveKeys(game);
  const anchors = new AnchorStore();
  const input = new RawInput();
  const listeners = new Set<() => void>();
  let tick = 0;
  let time = 0;
  let snapshot: Snapshot | null = null;

  function build(): Snapshot {
    const move = input.move(keys);
    const list: InstanceSnapshot[] = instances.map((inst) => {
      const pose = anchors.get(inst.id);
      let intent: InstanceSnapshot['intent'] = null;
      if (inst.controlled) {
        const speed = inst.attributes.MoveSpeed ?? DEFAULT_MOVE_SPEED;
        intent = { velocity: [move[0] * speed, 0, -move[1] * speed] };
      }
      return {
        id: inst.id,
        controller: inst.controller,
        position: pose?.position ?? inst.position,
        rotation: pose?.rotation ?? inst.rotation,
        tags: inst.tags,
        attributes: inst.attributes,
        controlled: inst.controlled,
        intent,
      };
    });
    return freeze({
      tick,
      time,
      scene: name!,
      instances: list,
      regions,
      spawnPoints,
      actions: { Move: move },
    });
  }

  const known = (id: string) => instances.some((i) => i.id === id);

  return {
    game,
    sceneName: name,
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
      time += dt;
      snapshot = null;
      for (const l of [...listeners]) l();
    },
    setAnchorPose(id, position, rotation) {
      if (!known(id)) throw new Error(`setAnchorPose: unknown instance "${id}"`);
      anchors.set(id, position, rotation);
      snapshot = null;
    },
    setRawInput(name, value) {
      input.set(name, value);
      snapshot = null;
    },
  };
}
