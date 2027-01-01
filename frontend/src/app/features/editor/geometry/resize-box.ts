// Box math of the resize handles: snapping, fixed aspect and minimum size of the resized box. Pure
// functions: no Angular, no Konva.
import { quarterTurnsOf } from './quarter-turns';
import type { Rect } from './rect';
import { InsetsOf, MovingEdges, snapResizeRect, SnapTargets } from './snap-grid';

/**
 * A box as the resize handles change it (screen px): `x`/`y` is its top-left corner, `width` and
 * `height` run along its axes, turned clockwise by `rotation` (radians). A side is negative while
 * its handle is dragged past the opposite one.
 */
interface ResizeBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/** How the page is shown: screen px per mm and the screen position of the page origin. */
interface PageView {
  scale: number;
  x: number;
  y: number;
}

/**
 * An area of a frame that snaps to the helper lines or object edges, for a frame of the given size
 * (mm, frame-local: origin at the top-left frame corner), e.g. the photo inside its border.
 */
export type FrameArea = (widthMm: number, heightMm: number) => Rect;

/** The areas that snap to the helper lines and to the object edges; `null`: the full frame. */
export interface SnapAreas {
  lines: FrameArea | null;
  objects: FrameArea | null;
}

export const FULL_FRAME: SnapAreas = { lines: null, objects: null };

/** Edge (middle) handles: they change one side; the corner handles change both. */
const EDGE_ANCHORS: ReadonlySet<string> = new Set([
  'top-center',
  'middle-left',
  'middle-right',
  'bottom-center',
]);
/** All resize handles (Konva anchor names); the rotation handles are not in it. */
const RESIZE_ANCHORS: ReadonlySet<string> = new Set([
  ...EDGE_ANCHORS,
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]);
/** Sides of a box in clockwise order (one quarter turn clockwise moves a side one step on). */
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
type Side = (typeof SIDES)[number];
/** Keeps a side that was enlarged to the minimum from being below it by float noise. */
const MIN_SIDE_MARGIN = 1 + 1e-9;

export function isResizeAnchor(anchor: string): boolean {
  return RESIZE_ANCHORS.has(anchor);
}

export function isEdgeAnchor(anchor: string): boolean {
  return EDGE_ANCHORS.has(anchor);
}

/**
 * Snaps a box that the resize handle `anchor` changes (see `snapResizeRect`): converts it into the
 * axis-aligned box in world mm, snaps it and converts it back. No change for rotations that are not
 * a multiple of 90° and for a side of 0 or less.
 *
 * `ratio` is the fixed aspect (width / height) or `null`. A corner box must have it already. For an
 * edge handle the other side follows from it, symmetric about the box axis: before the snap, so that
 * the dragged edge has its real length for the object edges. The caller sets it again after the snap
 * (`ratioResizeBox`).
 *
 * With `snapAreas`, the edges of these areas snap to the helper lines and the object edges, not the
 * edges of the box; the grid always takes the edges of the box.
 */
export function snapResizeBox(
  rawBox: ResizeBox,
  anchor: string,
  ratio: number | null,
  targets: SnapTargets,
  toleranceMm: number,
  view: PageView,
  snapAreas: SnapAreas = FULL_FRAME,
): ResizeBox {
  const quarterTurns = quarterTurnsOf(rawBox.rotation);
  if (quarterTurns === null || !(rawBox.width > 0 && rawBox.height > 0)) {
    return rawBox;
  }
  const edgeRatio = isEdgeAnchor(anchor) ? ratio : null;
  const box =
    edgeRatio === null
      ? rawBox
      : restoreSideBox(rawBox, anchor, rawBox.height * edgeRatio, rawBox.width / edgeRatio);
  const insetsOf = (area: FrameArea | null): InsetsOf | undefined =>
    area
      ? worldInsetsOf(
          edgeRatio === null ? area : ratioFrameArea(area, anchor, edgeRatio),
          quarterTurns,
        )
      : undefined;
  const { scale } = view;
  const cos = Math.cos(box.rotation);
  const sin = Math.sin(box.rotation);
  const widthMm = box.width / scale;
  const heightMm = box.height / scale;
  // Centre of the box (world mm): from the top-left corner along the rotated box axes.
  const cx = (box.x - view.x) / scale + (widthMm * cos - heightMm * sin) / 2;
  const cy = (box.y - view.y) / scale + (widthMm * sin + heightMm * cos) / 2;
  const swapped = quarterTurns % 2 === 1;
  const worldWidth = swapped ? heightMm : widthMm;
  const worldHeight = swapped ? widthMm : heightMm;
  const snapped = snapResizeRect(
    { x: cx - worldWidth / 2, y: cy - worldHeight / 2, width: worldWidth, height: worldHeight },
    movingEdgesOf(anchor, quarterTurns),
    ratio !== null,
    targets,
    toleranceMm,
    insetsOf(snapAreas.lines),
    insetsOf(snapAreas.objects),
  );
  const newWidthMm = swapped ? snapped.height : snapped.width;
  const newHeightMm = swapped ? snapped.width : snapped.height;
  const newCx = snapped.x + snapped.width / 2;
  const newCy = snapped.y + snapped.height / 2;
  return {
    x: view.x + (newCx - (newWidthMm * cos - newHeightMm * sin) / 2) * scale,
    y: view.y + (newCy - (newWidthMm * sin + newHeightMm * cos) / 2) * scale,
    width: newWidthMm * scale,
    height: newHeightMm * scale,
    rotation: box.rotation,
  };
}

/**
 * The area of a frame that gets the aspect `ratio` only after the snap: an edge handle snaps its own
 * side, then `ratioResizeBox` sets the other one, and the border can depend on both.
 */
function ratioFrameArea(area: FrameArea, anchor: string, ratio: number): FrameArea {
  return anchor.startsWith('middle')
    ? (widthMm) => area(widthMm, widthMm / ratio)
    : (_widthMm, heightMm) => area(heightMm * ratio, heightMm);
}

/**
 * The box of a resize step with the aspect `ratio` (width / height):
 * - Corner handle: the diagonal keeps its length (as Konva's own aspect lock), the opposite corner
 *   stays.
 * - Edge handle: the side of the dragged edge stays as it is, the other one follows, symmetric about
 *   the box axis.
 * - `centred`: the centre stays.
 *
 * No side gets shorter than `minSide` (both grow together). Signs of the sides are kept. A box with
 * a side of 0 or an invalid ratio is returned unchanged.
 */
export function ratioResizeBox(
  box: ResizeBox,
  anchor: string,
  ratio: number,
  centred: boolean,
  minSide: number,
): ResizeBox {
  const w = Math.abs(box.width);
  const h = Math.abs(box.height);
  if (!(w > 0 && h > 0 && ratio > 0 && Number.isFinite(ratio))) {
    return box;
  }
  let width: number;
  if (!isEdgeAnchor(anchor)) {
    width = (Math.hypot(w, h) * ratio) / Math.hypot(ratio, 1);
  } else {
    width = anchor.startsWith('middle') ? w : h * ratio;
  }
  const min = minSide * MIN_SIDE_MARGIN;
  width = Math.max(width, min, min * ratio);
  return withSides(
    box,
    anchor,
    centred,
    width * Math.sign(box.width),
    (width / ratio) * Math.sign(box.height),
  );
}

/**
 * The box of a free resize step with no dragged side shorter than `minSide`; the side opposite to the
 * handle stays (`centred`: the centre). Signs of the sides are kept.
 */
export function minSizeBox(
  box: ResizeBox,
  anchor: string,
  centred: boolean,
  minSide: number,
): ResizeBox {
  const min = minSide * MIN_SIDE_MARGIN;
  const limited = (side: number) => (Math.abs(side) < min ? (side < 0 ? -min : min) : side);
  const dragsWidth = anchor.includes('left') || anchor.includes('right');
  const dragsHeight = anchor.startsWith('top') || anchor.startsWith('bottom');
  const width = dragsWidth ? limited(box.width) : box.width;
  const height = dragsHeight ? limited(box.height) : box.height;
  return width === box.width && height === box.height
    ? box
    : withSides(box, anchor, centred, width, height);
}

/**
 * The box of an edge handle with the side it does not drag set to `width` or `height` (e.g. the size
 * before the gesture), symmetric about the box axis. Corner handles: unchanged.
 */
export function restoreSideBox(
  box: ResizeBox,
  anchor: string,
  width: number,
  height: number,
): ResizeBox {
  if (!isEdgeAnchor(anchor)) {
    return box;
  }
  return anchor.startsWith('middle')
    ? withSides(box, anchor, false, box.width, height)
    : withSides(box, anchor, false, width, box.height);
}

/**
 * The box with new sides. Per axis, the side opposite to the handle stays; the centre stays on an
 * axis the handle does not drag, and on both with `centred`.
 */
function withSides(
  box: ResizeBox,
  anchor: string,
  centred: boolean,
  width: number,
  height: number,
): ResizeBox {
  // The fixed point as a part of the sides (0 = left/top, 1 = right/bottom).
  const fx = centred ? 0.5 : anchor.includes('left') ? 1 : anchor.includes('right') ? 0 : 0.5;
  const fy = centred ? 0.5 : anchor.startsWith('top') ? 1 : anchor.startsWith('bottom') ? 0 : 0.5;
  const dx = fx * (box.width - width);
  const dy = fy * (box.height - height);
  const cos = Math.cos(box.rotation);
  const sin = Math.sin(box.rotation);
  return {
    x: box.x + dx * cos - dy * sin,
    y: box.y + dx * sin + dy * cos,
    width,
    height,
    rotation: box.rotation,
  };
}

/** The insets of `area` on the page, for a frame turned by `quarterTurns` (sizes: of the turned frame). */
function worldInsetsOf(area: FrameArea, quarterTurns: number): InsetsOf {
  return (worldWidth, worldHeight) => {
    const swapped = quarterTurns % 2 === 1;
    const width = swapped ? worldHeight : worldWidth;
    const height = swapped ? worldWidth : worldHeight;
    const { x, y, width: areaWidth, height: areaHeight } = area(width, height);
    // In the order of `SIDES`; the side `i` of the frame is the side `i + quarterTurns` on the page.
    const local = [y, width - x - areaWidth, height - y - areaHeight, x];
    const [top, right, bottom, left] = SIDES.map(
      (_side, index) => local[(index - quarterTurns + SIDES.length) % SIDES.length],
    );
    return { top, right, bottom, left };
  };
}

/**
 * The world edges a resize handle moves: the box sides in the anchor name, turned with the box
 * (e.g. 'middle-right' of a box rotated by 90° moves the bottom edge on the page).
 */
function movingEdgesOf(anchor: string, quarterTurns: number): MovingEdges {
  const edges: MovingEdges = { x: null, y: null };
  for (const [index, side] of SIDES.entries()) {
    if (anchor.includes(side)) {
      setEdge(edges, SIDES[(index + quarterTurns) % SIDES.length]);
    }
  }
  return edges;
}

function setEdge(edges: MovingEdges, worldSide: Side): void {
  if (worldSide === 'left' || worldSide === 'right') {
    edges.x = worldSide === 'left' ? 'start' : 'end';
  } else {
    edges.y = worldSide === 'top' ? 'start' : 'end';
  }
}
