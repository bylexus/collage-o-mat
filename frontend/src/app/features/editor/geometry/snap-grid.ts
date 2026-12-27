// Snap math for moving and resizing elements by hand: targets are the lines of the snap grid and the
// helper lines. Pure, no Angular, no Konva.
// Snapping is magnetic: an edge snaps only if its distance to a target is at most the tolerance.
import type {
  ArrangementMode,
  CollageSettings,
  HelperLineOrientation,
} from '../../../core/models/collage';
import { isPositiveFinite, nonNegative } from './numbers';
import type { Rect } from './rect';

/**
 * Grid lines of one axis (mm): `marginMm + n · sizeMm` for every integer n (also outside the
 * page), plus the far margin line `farLineMm` (page side − margin).
 */
export interface GridAxis {
  marginMm: number;
  sizeMm: number;
  farLineMm: number;
}

/** Snap targets of one axis. Within the tolerance a helper line wins over every grid line. */
export interface SnapAxis {
  /** The snap grid, or `null` when it is off. */
  grid: GridAxis | null;
  /** Positions (mm) of the helper lines; empty when there are none or they are switched off. */
  linesMm: readonly number[];
}

/** The snap targets of the page per axis: vertical lines are on x, horizontal lines on y. */
export interface SnapTargets {
  x: SnapAxis;
  y: SnapAxis;
}

/** The margin setting of each arrangement mode. */
const MODE_MARGIN_MM: Readonly<Record<ArrangementMode, (settings: CollageSettings) => number>> = {
  grid: (settings) => settings.grid.marginMm,
  center: (settings) => settings.center.marginMm,
  heap: (settings) => settings.heap.marginMm,
  masonry: (settings) => settings.masonry.marginMm,
  blocks: (settings) => settings.blocks.marginMm,
};

/** Shift (mm) that puts an element on its snap targets; 0 on an axis without a snap. */
export interface SnapDelta {
  dx: number;
  dy: number;
}

/**
 * The snap targets of the collage settings, or `null` when there is nothing to snap to: the grid is
 * off (or has an invalid cell size) and there is no helper line (or they are switched off).
 */
export function snapTargetsOf(settings: CollageSettings): SnapTargets | null {
  const { enabled, lines } = settings.helperLines;
  const linesMm = (orientation: HelperLineOrientation) =>
    enabled
      ? lines.filter((line) => line.orientation === orientation).map((line) => line.positionMm)
      : [];
  const { widthMm, heightMm } = settings.page;
  const x: SnapAxis = { grid: gridAxisOf(settings, widthMm), linesMm: linesMm('vertical') };
  const y: SnapAxis = { grid: gridAxisOf(settings, heightMm), linesMm: linesMm('horizontal') };
  return [x, y].some((axis) => axis.grid || axis.linesMm.length > 0) ? { x, y } : null;
}

/**
 * The snap grid on the axis with the page side `sideMm`, or `null` (grid disabled or an invalid cell
 * size). The margin is the one of the active arrangement mode; an invalid margin counts as 0.
 */
function gridAxisOf(settings: CollageSettings, sideMm: number): GridAxis | null {
  const { enabled, sizeMm } = settings.snapGrid;
  if (!enabled || !isPositiveFinite(sizeMm)) {
    return null;
  }
  const marginMm = nonNegative(MODE_MARGIN_MM[settings.mode](settings));
  return { marginMm, sizeMm, farLineMm: sideMm - marginMm };
}

/**
 * The grid line of the axis that is nearest to `valueMm` (the value itself if it or the axis is
 * invalid). On a tie the regular grid line wins over the far margin line.
 */
export function snapToGrid(valueMm: number, axis: GridAxis): number {
  if (!Number.isFinite(valueMm) || !isPositiveFinite(axis.sizeMm)) {
    return valueMm;
  }
  const steps = Math.round((valueMm - axis.marginMm) / axis.sizeMm);
  const gridLine = axis.marginMm + steps * axis.sizeMm;
  const far = axis.farLineMm;
  if (Number.isFinite(far) && Math.abs(far - valueMm) < Math.abs(gridLine - valueMm)) {
    return far;
  }
  return gridLine;
}

/**
 * The target that is nearest to `valueMm` (a tie: the first one), or `null` (no snap) if none is
 * within `toleranceMm`.
 */
export function nearestTargetMm(
  valueMm: number,
  targetsMm: readonly number[],
  toleranceMm: number,
): number | null {
  let nearest: number | null = null;
  let distance = toleranceMm;
  for (const target of targetsMm) {
    const candidate = Math.abs(target - valueMm);
    if (nearest === null ? candidate <= distance : candidate < distance) {
      nearest = target;
      distance = candidate;
    }
  }
  return nearest;
}

/**
 * Shift of a value onto its nearest helper line, or `null` (no snap) if none is within
 * `toleranceMm`. 0: the value is on the line already.
 */
function lineDelta(valueMm: number, axis: SnapAxis, toleranceMm: number): number | null {
  const target = nearestTargetMm(valueMm, axis.linesMm, toleranceMm);
  return target === null ? null : target - valueMm;
}

/** Like `lineDelta` for the nearest grid line; `null` also when the grid is off. */
function gridDelta(valueMm: number, axis: SnapAxis, toleranceMm: number): number | null {
  if (!axis.grid) {
    return null;
  }
  const delta = snapToGrid(valueMm, axis.grid) - valueMm;
  return Math.abs(delta) <= toleranceMm ? delta : null;
}

/** Shift of a value onto its nearest helper line, else onto its nearest grid line, else `null`. */
function snapValueDelta(valueMm: number, axis: SnapAxis, toleranceMm: number): number | null {
  return lineDelta(valueMm, axis, toleranceMm) ?? gridDelta(valueMm, axis, toleranceMm);
}

/**
 * Shift along one axis for a moved box from `startMm` to `endMm`, or `null` if nothing is within the
 * tolerance:
 * - Helper lines: the start edge (left/top), the end edge or the centre lands on its nearest line,
 *   whichever is nearest (a tie: in this order).
 * - Without such a line, the grid: the nearer edge lands on its nearest grid line (a tie: the start
 *   edge); the centre does not snap to the grid.
 */
function snapSpanDelta(
  startMm: number,
  endMm: number,
  axis: SnapAxis,
  toleranceMm: number,
): number | null {
  const toLine = [startMm, endMm, (startMm + endMm) / 2].map((valueMm) =>
    lineDelta(valueMm, axis, toleranceMm),
  );
  const toGrid = [startMm, endMm].map((valueMm) => gridDelta(valueMm, axis, toleranceMm));
  return shortest(toLine) ?? shortest(toGrid);
}

/**
 * Shift that snaps a moved axis-aligned rectangle (e.g. the bounding box of a rotated element): per
 * axis to a helper line (edges and centre) or else to the grid (edges only), if one is within the
 * tolerance; otherwise the axis is not shifted.
 */
export function snapRectDelta(rect: Rect, targets: SnapTargets, toleranceMm: number): SnapDelta {
  return {
    dx: snapSpanDelta(rect.x, rect.x + rect.width, targets.x, toleranceMm) ?? 0,
    dy: snapSpanDelta(rect.y, rect.y + rect.height, targets.y, toleranceMm) ?? 0,
  };
}

/** The edge of one axis a resize handle moves: start (left/top), end (right/bottom) or none. */
export type MovingEdge = 'start' | 'end' | null;

/** The edges a resize handle moves, per axis of an axis-aligned box. */
export interface MovingEdges {
  x: MovingEdge;
  y: MovingEdge;
}

/** The edges of one axis (mm). */
interface Span {
  start: number;
  end: number;
}

/**
 * Snaps an axis-aligned box (mm) that a resize handle changes; the edges that do not move stay.
 * A moving edge snaps only to a line within `toleranceMm`: its nearest helper line or, without one,
 * its nearest grid line.
 * - One moving edge: it lands on that line.
 * - A moving edge on both axes with `keepAspect`: only one edge lands on its line, the other side
 *   follows from the aspect of `rect`, so the opposite corner stays. A snap to a helper line wins over
 *   a snap to the grid on the other axis; else the edge that is nearer to its line snaps (a tie: the
 *   x edge).
 * - A moving edge on both axes without `keepAspect`: each lands on its line on its own.
 *
 * Returns `rect` unchanged if it has no positive finite size, if no edge of a corner with
 * `keepAspect` is within the tolerance, or if the snapped box would have a side of 0 or less (the
 * snapped edge would pass the fixed one).
 */
export function snapResizeRect(
  rect: Rect,
  moving: MovingEdges,
  keepAspect: boolean,
  targets: SnapTargets,
  toleranceMm: number,
): Rect {
  if (!isPositiveFinite(rect.width) || !isPositiveFinite(rect.height)) {
    return rect;
  }
  let xs: Span = { start: rect.x, end: rect.x + rect.width };
  let ys: Span = { start: rect.y, end: rect.y + rect.height };
  if (keepAspect && moving.x && moving.y) {
    const aspect = rect.width / rect.height;
    let dx = lineDelta(xs[moving.x], targets.x, toleranceMm);
    let dy = lineDelta(ys[moving.y], targets.y, toleranceMm);
    if (dx === null && dy === null) {
      dx = gridDelta(xs[moving.x], targets.x, toleranceMm);
      dy = gridDelta(ys[moving.y], targets.y, toleranceMm);
    }
    if (dx !== null && !isNearer(dy, dx)) {
      xs = moveEdge(xs, moving.x, dx);
      ys = withLength(ys, moving.y, (xs.end - xs.start) / aspect);
    } else if (dy !== null) {
      ys = moveEdge(ys, moving.y, dy);
      xs = withLength(xs, moving.x, (ys.end - ys.start) * aspect);
    } else {
      return rect;
    }
  } else {
    if (moving.x) {
      const dx = snapValueDelta(xs[moving.x], targets.x, toleranceMm);
      xs = moveEdge(xs, moving.x, dx ?? 0);
    }
    if (moving.y) {
      const dy = snapValueDelta(ys[moving.y], targets.y, toleranceMm);
      ys = moveEdge(ys, moving.y, dy ?? 0);
    }
  }
  const snapped = { x: xs.start, y: ys.start, width: xs.end - xs.start, height: ys.end - ys.start };
  return isPositiveFinite(snapped.width) && isPositiveFinite(snapped.height) ? snapped : rect;
}

/** True if `delta` is a snap that is shorter than `other` (any snap is, if `other` is none). */
function isNearer(delta: number | null, other: number | null): boolean {
  return delta !== null && (other === null || Math.abs(delta) < Math.abs(other));
}

/** The shortest snap of the list (a tie: the first one), or `null` if there is none. */
function shortest(deltas: readonly (number | null)[]): number | null {
  return deltas.reduce((best, delta) => (isNearer(delta, best) ? delta : best), null);
}

/** The span with the edge shifted by `delta`. */
function moveEdge(span: Span, edge: 'start' | 'end', delta: number): Span {
  return { ...span, [edge]: span[edge] + delta };
}

/** The span with the given length; the edge that does not move stays. */
function withLength(span: Span, moving: 'start' | 'end', length: number): Span {
  return moving === 'start'
    ? { start: span.end - length, end: span.end }
    : { start: span.start, end: span.start + length };
}
