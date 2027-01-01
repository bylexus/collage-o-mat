// Snap math for moving and resizing elements by hand: targets are the lines of the snap grid, the
// helper lines and the edges and centres of other objects (elements, page). Pure, no Angular, no Konva.
// Snapping is magnetic: an edge snaps only if its distance to a target is at most the tolerance.
import type {
  ArrangementMode,
  CollageSettings,
  HelperLineOrientation,
} from '../../../core/models/collage';
import { isPositiveFinite, nonNegative } from './numbers';
import { objectEdgeDelta } from './object-edges';
import type { ObjectEdge, ObjectSnapLines } from './object-edges';
import type { Rect } from './rect';

/**
 * Grid lines of one axis (mm): `marginMm + n · sizeMm` for every integer n (also outside the
 * page), plus the far margin line `farLineMm` (page side − margin).
 */
interface GridAxis {
  marginMm: number;
  sizeMm: number;
  farLineMm: number;
}

/**
 * Snap targets of one axis. Within the tolerance the nearest helper line, object edge or object centre
 * wins over every grid line.
 */
interface SnapAxis {
  /** The snap grid, or `null` when it is off. */
  grid: GridAxis | null;
  /** Positions (mm) of the helper lines; empty when there are none or they are switched off. */
  linesMm: readonly number[];
  /** Edges of the other elements and the page; empty when object snapping is off. */
  objectEdges: readonly ObjectEdge[];
  /** Their centres: only for the centre of a moved element, never for a resize. Empty like the edges. */
  objectCentres: readonly ObjectEdge[];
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
interface SnapDelta {
  dx: number;
  dy: number;
}

/**
 * The grid and the helper lines of the collage settings as snap targets, or `null` when there are
 * none: the grid is off (or has an invalid cell size) and there is no helper line (or they are
 * switched off). The object edges and centres are empty; they are known only in a gesture (see
 * `withObjects`).
 */
export function snapTargetsOf(settings: CollageSettings): SnapTargets | null {
  const { enabled, lines } = settings.helperLines;
  const linesMm = (orientation: HelperLineOrientation) =>
    enabled
      ? lines.filter((line) => line.orientation === orientation).map((line) => line.positionMm)
      : [];
  const { widthMm, heightMm } = settings.page;
  const x: SnapAxis = {
    grid: gridAxisOf(settings, widthMm),
    linesMm: linesMm('vertical'),
    objectEdges: [],
    objectCentres: [],
  };
  const y: SnapAxis = {
    grid: gridAxisOf(settings, heightMm),
    linesMm: linesMm('horizontal'),
    objectEdges: [],
    objectCentres: [],
  };
  return [x, y].some((axis) => axis.grid || axis.linesMm.length > 0) ? { x, y } : null;
}

/** The targets (`null`: no grid and no helper lines) with the edges and centres of these objects. */
export function withObjects(targets: SnapTargets | null, objects: ObjectSnapLines): SnapTargets {
  const { edges, centres } = objects;
  const none = { grid: null, linesMm: [] };
  return {
    x: { ...(targets?.x ?? none), objectEdges: edges.x, objectCentres: centres.x },
    y: { ...(targets?.y ?? none), objectEdges: edges.y, objectCentres: centres.y },
  };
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
function snapToGrid(valueMm: number, axis: GridAxis): number {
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

/**
 * Shift along one axis for a moved box, or `null` if nothing is within the tolerance:
 * - Helper lines, object edges and object centres, whichever is nearest: the start edge (left/top), the
 *   end edge or the centre of `lineSpan` lands on its nearest line, one of `edges` on its nearest
 *   object edge, or one of `centres` on its nearest object edge or centre (a tie: in this order).
 * - Without such a target, the grid: the nearer edge of `gridSpan` lands on its nearest grid line (a
 *   tie: the start edge); the centre does not snap to the grid.
 */
function snapSpanDelta(
  lineSpan: Span,
  gridSpan: Span,
  edges: readonly ObjectEdge[],
  centres: readonly ObjectEdge[],
  axis: SnapAxis,
  toleranceMm: number,
): number | null {
  const toLine = [lineSpan.start, lineSpan.end, (lineSpan.start + lineSpan.end) / 2].map(
    (valueMm) => lineDelta(valueMm, axis, toleranceMm),
  );
  const toObject = [
    ...edges.map((edge) => objectEdgeDelta(edge, axis.objectEdges, toleranceMm)),
    ...centres.flatMap((centre) =>
      [axis.objectEdges, axis.objectCentres].map((lines) =>
        objectEdgeDelta(centre, lines, toleranceMm),
      ),
    ),
  ];
  const toGrid = [gridSpan.start, gridSpan.end].map((valueMm) =>
    gridDelta(valueMm, axis, toleranceMm),
  );
  return shortest([...toLine, ...toObject]) ?? shortest(toGrid);
}

/**
 * Shift that snaps a moved element: per axis to the nearest helper line (edges and centre of
 * `lineRect`), object edge or object centre (edges and centre of `element`), or else to the grid (edges
 * of `gridRect`), if one is within the tolerance; otherwise the axis is not shifted. Both rectangles
 * are axis-aligned (e.g. the bounding box of a rotated element) and move together with `element`; they
 * differ if the helper lines use the photo inside its border.
 */
export function snapRectDelta(
  lineRect: Rect,
  gridRect: Rect,
  element: ObjectSnapLines,
  targets: SnapTargets,
  toleranceMm: number,
): SnapDelta {
  const { edges, centres } = element;
  const { x, y } = targets;
  return {
    dx: snapSpanDelta(spanX(lineRect), spanX(gridRect), edges.x, centres.x, x, toleranceMm) ?? 0,
    dy: snapSpanDelta(spanY(lineRect), spanY(gridRect), edges.y, centres.y, y, toleranceMm) ?? 0,
  };
}

/** The edge of one axis a resize handle moves: start (left/top), end (right/bottom) or none. */
type MovingEdge = 'start' | 'end' | null;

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

function spanX(rect: Rect): Span {
  return { start: rect.x, end: rect.x + rect.width };
}

function spanY(rect: Rect): Span {
  return { start: rect.y, end: rect.y + rect.height };
}

/** Distances (mm) from the sides of a box inwards to the edges that snap to helper lines or object edges. */
interface Insets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The insets of a box with the given size (they can depend on it, e.g. a Polaroid border). */
export type InsetsOf = (widthMm: number, heightMm: number) => Insets;

const NO_INSETS: Insets = { left: 0, top: 0, right: 0, bottom: 0 };

type TargetKind = 'grid' | 'line' | 'object';

/** The snap of a moving edge: its shift to the target and the kind of the target. */
interface EdgeSnap {
  delta: number;
  target: TargetKind;
}

/** Offset (mm) per kind of target from the edge that snaps to it out to the moving edge of the box. */
type EdgeOffsets = Readonly<Record<TargetKind, number>>;

/** End of the iteration in `snapResizeRect`: the largest change (mm) of the last step. */
const SOLVE_PRECISION_MM = 1e-9;
/** Limit of the steps; each one reduces the error to a half or less, a Polaroid border to a third. */
const MAX_SOLVE_STEPS = 60;
/**
 * An edge moves at most this many tolerances. A border that scales with the box needs up to about
 * 1.5; more is a jump over the size where the border fills the frame and there is no photo area.
 */
const MAX_SHIFT_TOLERANCES = 2;

/**
 * Snaps an axis-aligned box (mm) that a resize handle changes; the edges that do not move stay.
 * A moving edge snaps only to a target within `toleranceMm`: the nearest of its helper lines and the
 * object edges in its reach or, without one, its nearest grid line; never an object centre. The grid
 * takes the edge of the box, a helper line the edge that is `lineInsetsOf` inside the box and an object
 * edge the one that is `objectInsetsOf` inside it (default: the edge of the box, too). The length of
 * that edge in `rect`, before the snap, decides which object edges are in its reach.
 * - One moving edge: it lands on that target.
 * - A moving edge on both axes with `keepAspect`: only one edge lands on its target, the other side
 *   follows from the aspect of `rect`, so the opposite corner stays. A snap to a helper line or an
 *   object edge wins over a snap to the grid on the other axis; else the edge that is nearer to its
 *   target snaps (a tie: the x edge).
 * - A moving edge on both axes without `keepAspect`: each lands on its target on its own.
 *
 * The insets of the new size decide where the box edge must be, and they can depend on both sides.
 * So the shift is a fixed point: move the edges, take the insets of that box, correct the shift by
 * their change, until it is stable. The insets grow slower than the box, so this converges.
 *
 * Returns `rect` unchanged if it has no positive finite size, if no edge of a corner with
 * `keepAspect` is within the tolerance, if the snapped box would have a side of 0 or less (the
 * snapped edge would pass the fixed one), or if there is no solution near the current box.
 */
export function snapResizeRect(
  rect: Rect,
  moving: MovingEdges,
  keepAspect: boolean,
  targets: SnapTargets,
  toleranceMm: number,
  lineInsetsOf: InsetsOf = () => NO_INSETS,
  objectInsetsOf: InsetsOf = () => NO_INSETS,
): Rect {
  if (!isPositiveFinite(rect.width) || !isPositiveFinite(rect.height)) {
    return rect;
  }
  const xs = spanX(rect);
  const ys = spanY(rect);
  const offsetsOf = (width: number, height: number): { x: EdgeOffsets; y: EdgeOffsets } => {
    const line = lineInsetsOf(width, height);
    const object = objectInsetsOf(width, height);
    return {
      x: {
        grid: 0,
        line: edgeOffset(moving.x, line.left, line.right),
        object: edgeOffset(moving.x, object.left, object.right),
      },
      y: {
        grid: 0,
        line: edgeOffset(moving.y, line.top, line.bottom),
        object: edgeOffset(moving.y, object.top, object.bottom),
      },
    };
  };
  const offsets = offsetsOf(rect.width, rect.height);
  const insets = objectInsetsOf(rect.width, rect.height);
  const innerXs = { start: xs.start + insets.left, end: xs.end - insets.right };
  const innerYs = { start: ys.start + insets.top, end: ys.end - insets.bottom };
  let snapX = moving.x && snapEdge(xs[moving.x], offsets.x, innerYs, targets.x, toleranceMm);
  let snapY = moving.y && snapEdge(ys[moving.y], offsets.y, innerXs, targets.y, toleranceMm);
  const oneSnaps = keepAspect && moving.x !== null && moving.y !== null;
  if (oneSnaps) {
    if (!snapX && !snapY) {
      return rect;
    }
    if (snapX && !(snapY && winsOver(snapY, snapX))) {
      snapY = null;
    } else {
      snapX = null;
    }
  }

  const aspect = rect.width / rect.height;
  const resized = (dx: number, dy: number): Rect => {
    let newXs = moveEdge(xs, moving.x, dx);
    let newYs = moveEdge(ys, moving.y, dy);
    if (oneSnaps && snapX) {
      newYs = withLength(ys, moving.y, (newXs.end - newXs.start) / aspect);
    } else if (oneSnaps) {
      newXs = withLength(xs, moving.x, (newYs.end - newYs.start) * aspect);
    }
    return {
      x: newXs.start,
      y: newYs.start,
      width: newXs.end - newXs.start,
      height: newYs.end - newYs.start,
    };
  };

  let dx = snapX?.delta ?? 0;
  let dy = snapY?.delta ?? 0;
  for (let step = 0; step < MAX_SOLVE_STEPS; step++) {
    const box = resized(dx, dy);
    if (!isPositiveFinite(box.width) || !isPositiveFinite(box.height)) {
      return rect;
    }
    const next = offsetsOf(box.width, box.height);
    const nextDx = shiftOf(snapX, offsets.x, next.x);
    const nextDy = shiftOf(snapY, offsets.y, next.y);
    const change = Math.max(Math.abs(nextDx - dx), Math.abs(nextDy - dy));
    if (change <= SOLVE_PRECISION_MM) {
      const maxShiftMm = MAX_SHIFT_TOLERANCES * toleranceMm;
      return Math.abs(dx) <= maxShiftMm && Math.abs(dy) <= maxShiftMm ? box : rect;
    }
    dx = nextDx;
    dy = nextDy;
  }
  return rect;
}

/** Offset from an edge inside the box (see `Insets`) out to the moving edge of the box. */
function edgeOffset(edge: MovingEdge, startInset: number, endInset: number): number {
  return edge === 'start' ? -startInset : edge === 'end' ? endInset : 0;
}

/**
 * The snap of a moving box edge at `valueMm`: the edges that are `offsets` inside it to the nearest
 * helper line or object edge (a tie: the line), else the box edge to its nearest grid line, else
 * `null`. `reach`: the length of the edge for the object edges, on the other axis.
 */
function snapEdge(
  valueMm: number,
  offsets: EdgeOffsets,
  reach: Span,
  axis: SnapAxis,
  toleranceMm: number,
): EdgeSnap | null {
  const line = lineDelta(valueMm - offsets.line, axis, toleranceMm);
  const edge = { positionMm: valueMm - offsets.object, fromMm: reach.start, toMm: reach.end };
  const object = objectEdgeDelta(edge, axis.objectEdges, toleranceMm);
  if (object !== null && isNearer(object, line)) {
    return { delta: object, target: 'object' };
  }
  if (line !== null) {
    return { delta: line, target: 'line' };
  }
  const grid = gridDelta(valueMm, axis, toleranceMm);
  return grid === null ? null : { delta: grid, target: 'grid' };
}

/** True if `snap` wins over `other`: a helper line or object edge over the grid, else the shorter one. */
function winsOver(snap: EdgeSnap, other: EdgeSnap): boolean {
  const toGrid = snap.target === 'grid';
  const otherToGrid = other.target === 'grid';
  return toGrid === otherToGrid ? isNearer(snap.delta, other.delta) : otherToGrid;
}

/** Shift of the box edge for a snap (0: none) when the offsets have changed from `before` to `after`. */
function shiftOf(snap: EdgeSnap | null, before: EdgeOffsets, after: EdgeOffsets): number {
  return snap ? snap.delta + (after[snap.target] - before[snap.target]) : 0;
}

/** True if `delta` is a snap that is shorter than `other` (any snap is, if `other` is none). */
function isNearer(delta: number | null, other: number | null): boolean {
  return delta !== null && (other === null || Math.abs(delta) < Math.abs(other));
}

/** The shortest snap of the list (a tie: the first one), or `null` if there is none. */
function shortest(deltas: readonly (number | null)[]): number | null {
  return deltas.reduce((best, delta) => (isNearer(delta, best) ? delta : best), null);
}

/** The span with the edge shifted by `delta` (no moving edge: unchanged). */
function moveEdge(span: Span, edge: MovingEdge, delta: number): Span {
  return edge ? { ...span, [edge]: span[edge] + delta } : span;
}

/** The span with the given length; the edge that does not move stays. */
function withLength(span: Span, moving: MovingEdge, length: number): Span {
  return moving === 'start'
    ? { start: span.end - length, end: span.end }
    : { start: span.start, end: span.start + length };
}
