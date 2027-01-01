// Edges of the elements and the page as snap targets. Pure, no Angular, no Konva.
import { quarterTurnsOf } from './quarter-turns';
import { rectBottom, rectRight } from './rect';
import type { Point, Rect } from './rect';
import type { FrameBox } from './transform';

/**
 * An edge at right angles to an axis (mm): its position on the axis, and where it starts and ends
 * along the other one. The corner of a rotated element is an edge with the length 0.
 */
export interface ObjectEdge {
  positionMm: number;
  fromMm: number;
  toMm: number;
}

/** Edges per axis: `x` has the left and right edges (length along y), `y` the top and bottom ones. */
export interface ObjectEdges {
  x: readonly ObjectEdge[];
  y: readonly ObjectEdge[];
}

/** The four sides of an axis-aligned rectangle. */
export function rectEdges(rect: Rect): ObjectEdges {
  const { x: left, y: top } = rect;
  const right = rectRight(rect);
  const bottom = rectBottom(rect);
  return {
    x: [left, right].map((positionMm) => ({ positionMm, fromMm: top, toMm: bottom })),
    y: [top, bottom].map((positionMm) => ({ positionMm, fromMm: left, toMm: right })),
  };
}

/**
 * The edges of an area of a (rotated) box: its four sides if the rotation is a multiple of 90°, else
 * its four corners (on both axes). `area` is in box-local mm (origin at the top-left corner of the
 * unrotated box); default: the full box.
 */
export function boxEdges(
  box: FrameBox,
  area: Rect = { x: 0, y: 0, width: box.widthMm, height: box.heightMm },
): ObjectEdges {
  const corners = areaCorners(box, area);
  if (quarterTurnsOf((box.rotationDeg * Math.PI) / 180) === null) {
    return {
      x: corners.map(({ x, y }) => ({ positionMm: x, fromMm: y, toMm: y })),
      y: corners.map(({ x, y }) => ({ positionMm: y, fromMm: x, toMm: x })),
    };
  }
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return rectEdges({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y });
}

/** The corners (world mm) of an area of a box, turned with the box about the box centre. */
function areaCorners(box: FrameBox, area: Rect): Point[] {
  const rad = (box.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [area.x, rectRight(area)].flatMap((localX) =>
    [area.y, rectBottom(area)].map((localY) => {
      const x = localX - box.widthMm / 2;
      const y = localY - box.heightMm / 2;
      return { x: box.cxMm + x * cos - y * sin, y: box.cyMm + x * sin + y * cos };
    }),
  );
}

/** All edges of the lists together. */
export function joinEdges(all: readonly ObjectEdges[]): ObjectEdges {
  return { x: all.flatMap((edges) => edges.x), y: all.flatMap((edges) => edges.y) };
}

/**
 * Shift of an edge onto the nearest target edge of the same axis that is in reach (a tie: the first
 * one), or `null` (no snap) if there is none. In reach: the positions are at most `toleranceMm`
 * apart, and the lengths overlap or have a gap of at most `toleranceMm`.
 */
export function objectEdgeDelta(
  edge: ObjectEdge,
  targets: readonly ObjectEdge[],
  toleranceMm: number,
): number | null {
  let nearest: number | null = null;
  for (const target of targets) {
    const delta = target.positionMm - edge.positionMm;
    const gapMm = Math.max(target.fromMm - edge.toMm, edge.fromMm - target.toMm);
    const inReach = Math.abs(delta) <= toleranceMm && gapMm <= toleranceMm;
    if (inReach && (nearest === null || Math.abs(delta) < Math.abs(nearest))) {
      nearest = delta;
    }
  }
  return nearest;
}
