// Spatial queries over a group's controllers (§17.1, §17.2): Distance, OverlapSphere, Nearest.
// A linear scan: the group is small, and §17.6 leaves the index to the engine.
import type { GameplayController, Vec3 } from './controller.ts';

export type Affiliation = 'Any' | 'Allied' | 'Hostile' | 'Neutral' | 'SelfOnly' | 'ExcludeSelf';

/** The §17.2 `SpatialFilter`. Absent fields: no tag requirement, `Any`, unbounded. */
export interface SpatialFilter {
  requireTags?: readonly string[];
  excludeTags?: readonly string[];
  affiliation?: Affiliation;
  /** 0 or absent: unbounded. */
  maxResults?: number;
}

/** Euclidean distance between two positions, or two controllers' anchors; Infinity when one has no anchor (§17.3: out of any range). */
export function distance(a: GameplayController | Vec3, b: GameplayController | Vec3): number {
  const p = position(a);
  const q = position(b);
  if (!p || !q) return Infinity;
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Whether `target`'s anchor is within `range` of `from`'s; a distance equal to the range is within it (§17.2 Boundary). */
export function withinRange(from: GameplayController, target: GameplayController, range: number): boolean {
  return distance(from, target) <= range;
}

/**
 * Whether `candidate` passes the filter relative to `querying` (§17.2 rules 1 and 2): tags with
 * hierarchical matching, and the affiliation by the querying controller's group team model.
 * `Any`, `Allied` and `SelfOnly` include the querying controller; the others exclude it.
 */
export function passesFilter(querying: GameplayController, candidate: GameplayController, filter: SpatialFilter): boolean {
  const self = candidate === querying;
  let ok: boolean;
  switch (filter.affiliation ?? 'Any') {
    case 'Any': ok = true; break;
    case 'SelfOnly': ok = self; break;
    case 'ExcludeSelf': ok = !self; break;
    case 'Allied': ok = self || querying.group.relation(querying, candidate) === 'Allied'; break;
    case 'Hostile': ok = !self && querying.group.relation(querying, candidate) === 'Hostile'; break;
    case 'Neutral': ok = !self && querying.group.relation(querying, candidate) === 'Neutral'; break;
  }
  return ok && (filter.requireTags ?? []).every((t) => candidate.allTagCount(t) > 0) &&
    !(filter.excludeTags ?? []).some((t) => candidate.allTagCount(t) > 0);
}

/**
 * `OverlapSphere` (§17.2): the querying controller's group members with an anchor within `radius`
 * of `center` (inclusive), passing the filter, ordered by ascending distance then ascending GC
 * identifier (creation order in the group; §17.2 rule 3, §17.3), truncated to `maxResults`.
 */
export function overlapSphere(querying: GameplayController, center: Vec3, radius: number, filter: SpatialFilter): GameplayController[] {
  return ordered(querying, center, filter, radius);
}

/** `Nearest` (§17.2): the `count` nearest matching anchors to `center`, nearest first, same order as `overlapSphere`. */
export function nearest(querying: GameplayController, center: Vec3, count: number, filter: SpatialFilter): GameplayController[] {
  return ordered(querying, center, filter, Infinity).slice(0, count);
}

function ordered(querying: GameplayController, center: Vec3, filter: SpatialFilter, radius: number): GameplayController[] {
  const group = querying.group;
  const hits: { gc: GameplayController; d: number; id: number }[] = [];
  group.controllers.forEach((gc, id) => {
    if (!passesFilter(querying, gc, filter)) return; // filter, then test (rule 1)
    const d = distance(center, gc);
    if (d <= radius) hits.push({ gc, d, id }); // a non-spatial controller is at Infinity (rule 4)
  });
  hits.sort((a, b) => a.d - b.d || a.id - b.id);
  const max = filter.maxResults ?? 0;
  return (max > 0 ? hits.slice(0, max) : hits).map((h) => h.gc);
}

function position(x: GameplayController | Vec3): Vec3 | undefined {
  return Array.isArray(x) ? (x as Vec3) : (x as GameplayController).anchor;
}
