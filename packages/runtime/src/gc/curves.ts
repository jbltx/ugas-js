// Curves (§9.4.2): named tables of points a `ScalableFloat` magnitude reads at an application's Level.
import type { DataErrorCode } from '../errors.ts';

export interface CurvePoint { In: number; Out: number }

/** A curve the runtime refused when it read the data set (§9.4.2); a magnitude naming it resolves nothing. */
export interface RefusedCurve { curve: string; code: DataErrorCode; reason: string }

/**
 * `Curve(x)` (§9.4.2): the first point's `Out` at or below the first `In`, the last point's `Out`
 * at or above the last `In`, linear between two neighbouring points. Points ascend strictly.
 */
export function curveValue(points: readonly CurvePoint[], x: number): number {
  const first = points[0]!;
  if (x <= first.In) return first.Out;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (x <= b.In) return a.Out + (b.Out - a.Out) * (x - a.In) / (b.In - a.In);
  }
  return points[points.length - 1]!.Out;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The curves of one data set, by `Name`. A curve whose points are not in strictly ascending `In`
 * (or are not a non-empty list of finite `In`/`Out`), and every curve of a repeated name, is refused:
 * the rest still load, and the refusals are listed in data order (§9.4.2).
 */
export class CurveTable {
  private readonly byName = new Map<string, readonly CurvePoint[]>();
  private readonly refusals: RefusedCurve[] = [];

  constructor(curves: readonly unknown[] = []) {
    const counts = new Map<string, number>();
    for (const c of curves) if (isObj(c) && typeof c.Name === 'string') counts.set(c.Name, (counts.get(c.Name) ?? 0) + 1);
    curves.forEach((c, i) => {
      const name = isObj(c) && typeof c.Name === 'string' && c.Name ? c.Name : `<curve ${i}>`;
      const refuse = (reason: string) => this.refusals.push({ curve: name, code: 'data-refused', reason: `curve ${JSON.stringify(name)}: ${reason}` });
      if (!isObj(c) || typeof c.Name !== 'string' || !c.Name) return refuse('has no Name');
      if ((counts.get(name) ?? 0) > 1) return refuse('the name is used by another curve of the data set (§9.4.2)');
      const points = c.Points;
      if (!Array.isArray(points) || !points.length) return refuse('Points must be a non-empty list');
      if (!points.every((p) => isObj(p) && Number.isFinite(p.In) && Number.isFinite(p.Out)))
        return refuse('every point needs a finite In and Out');
      const pts = points.map((p) => ({ In: p.In as number, Out: p.Out as number }));
      for (let k = 1; k < pts.length; k++)
        if (!(pts[k]!.In > pts[k - 1]!.In)) return refuse(`points are not in strictly ascending In (point ${k}) (§9.4.2)`);
      this.byName.set(name, pts);
    });
  }

  /** The points of a curve the runtime resolves, or undefined for an unknown or refused one. */
  points(name: string): readonly CurvePoint[] | undefined {
    return this.byName.get(name);
  }

  /** Every refused curve, in data order. */
  refused(): RefusedCurve[] {
    return this.refusals.map((r) => ({ ...r }));
  }
}
