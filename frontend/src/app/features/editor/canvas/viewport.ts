// View math of the editor canvas. Pure, no Angular, no Konva.
import type { FrameBox } from '../geometry/transform';

/** Axis-aligned rectangle. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Point in screen px. */
export interface Point {
  x: number;
  y: number;
}

/** Size of the view in screen px. */
export interface Size {
  width: number;
  height: number;
}

/** Scale and offset of the stage: screen px = world mm × scale + offset. */
export interface ViewTransform {
  scale: number;
  x: number;
  y: number;
}

/** Screen px per mm at 100 % zoom (CSS reference pixel: 96 px per inch, 25.4 mm per inch). */
const PX_PER_MM = 96 / 25.4;
/** Smallest zoom (1 = real size). */
const MIN_ZOOM = 0.1;
/** Largest zoom (1 = real size). */
const MAX_ZOOM = 8;
/** Zoom change per wheel delta px: factor = e^(−delta × sensitivity). Tuned for trackpad pinch. */
const WHEEL_ZOOM_SENSITIVITY = 0.01;
/**
 * Largest wheel delta (px) used per event. A mouse wheel notch (~100 px) is limited to this, so
 * one notch zooms by about the factor of a zoom button step instead of a large jump.
 */
const MAX_WHEEL_ZOOM_DELTA_PX = 25;

/** Axis-aligned bounding box of a (rotated) box: a photo frame or a text box. */
export function frameBounds(props: FrameBox): Rect {
  const rad = (props.rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const width = props.widthMm * cos + props.heightMm * sin;
  const height = props.widthMm * sin + props.heightMm * cos;
  return { x: props.cxMm - width / 2, y: props.cyMm - height / 2, width, height };
}

/**
 * Axis-aligned world bounding box of an area of a (rotated) box. `area` is in box-local mm (origin
 * at the top-left corner of the unrotated box) and turns with the box about the box centre.
 */
export function areaBounds(box: FrameBox, area: Rect): Rect {
  const rad = (box.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Centre of the area relative to the box centre, before the rotation.
  const x = area.x + area.width / 2 - box.widthMm / 2;
  const y = area.y + area.height / 2 - box.heightMm / 2;
  return frameBounds({
    cxMm: box.cxMm + x * cos - y * sin,
    cyMm: box.cyMm + x * sin + y * cos,
    widthMm: area.width,
    heightMm: area.height,
    rotationDeg: box.rotationDeg,
  });
}

/** True if the world point (mm) is inside the (rotated) box. */
export function boxContains(box: FrameBox, point: Point): boolean {
  const rad = (box.rotationDeg * Math.PI) / 180;
  const dx = point.x - box.cxMm;
  const dy = point.y - box.cyMm;
  // The point relative to the box centre along the box axes.
  const x = dx * Math.cos(rad) + dy * Math.sin(rad);
  const y = dy * Math.cos(rad) - dx * Math.sin(rad);
  return Math.abs(x) <= box.widthMm / 2 && Math.abs(y) <= box.heightMm / 2;
}

/** True if both rectangles share an area (touching edges do not count). */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Smallest rectangle that contains all rectangles (at least one is required). */
export function unionRects(first: Rect, ...others: readonly Rect[]): Rect {
  let left = first.x;
  let top = first.y;
  let right = first.x + first.width;
  let bottom = first.y + first.height;
  for (const r of others) {
    left = Math.min(left, r.x);
    top = Math.min(top, r.y);
    right = Math.max(right, r.x + r.width);
    bottom = Math.max(bottom, r.y + r.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Transform that shows `rect` as large as possible and centred in a view, with a margin in px. The
 * zoom is limited to `MIN_ZOOM`..`MAX_ZOOM`; the rectangle stays centred.
 */
export function fitRect(rect: Rect, view: Size, marginPx: number): ViewTransform {
  const availableWidth = Math.max(1, view.width - 2 * marginPx);
  const availableHeight = Math.max(1, view.height - 2 * marginPx);
  const scale = Math.min(availableWidth / rect.width, availableHeight / rect.height);
  const fit = {
    scale,
    x: (view.width - rect.width * scale) / 2 - rect.x * scale,
    y: (view.height - rect.height * scale) / 2 - rect.y * scale,
  };
  return zoomTo(fit, scale, centreOf(view));
}

/** Zoom (1 = real size) of a stage scale (px per mm). */
export function zoomOfScale(scale: number): number {
  return scale / PX_PER_MM;
}

/** The scale limited to the zoom range `MIN_ZOOM`..`MAX_ZOOM`. */
function clampScale(scale: number): number {
  return clamp(scale, MIN_ZOOM * PX_PER_MM, MAX_ZOOM * PX_PER_MM);
}

/**
 * Transform with a new scale (limited to the zoom range). The world point under `anchor` (screen
 * px) stays under it.
 */
function zoomTo(view: ViewTransform, scale: number, anchor: Point): ViewTransform {
  const newScale = clampScale(scale);
  const ratio = newScale / view.scale;
  return {
    scale: newScale,
    x: anchor.x - (anchor.x - view.x) * ratio,
    y: anchor.y - (anchor.y - view.y) * ratio,
  };
}

/** Transform zoomed by `factor` around `anchor` (screen px); see `zoomTo`. */
export function zoomBy(view: ViewTransform, factor: number, anchor: Point): ViewTransform {
  return zoomTo(view, view.scale * factor, anchor);
}

/** Transform moved by `dx`/`dy` screen px. */
export function panBy(view: ViewTransform, dx: number, dy: number): ViewTransform {
  return { scale: view.scale, x: view.x + dx, y: view.y + dy };
}

/** Transform after a view resize: the world point at the old view centre is at the new centre. */
export function keepCentre(view: ViewTransform, oldSize: Size, newSize: Size): ViewTransform {
  return panBy(view, (newSize.width - oldSize.width) / 2, (newSize.height - oldSize.height) / 2);
}

/** Transform that moves a picture (screen px) drawn with the view `from` to where `to` shows it. */
export function viewChange(from: ViewTransform, to: ViewTransform): ViewTransform {
  const scale = to.scale / from.scale;
  return { scale, x: to.x - from.x * scale, y: to.y - from.y * scale };
}

/** Centre of a view in screen px. */
export function centreOf(size: Size): Point {
  return { x: size.width / 2, y: size.height / 2 };
}

/**
 * Zoom factor of a wheel or trackpad pinch event with the vertical delta `deltaYPx` (px; negative =
 * zoom in). Smooth for the small pinch deltas, limited for mouse wheel notches.
 */
export function wheelZoomFactor(deltaYPx: number): number {
  const delta = clamp(deltaYPx, -MAX_WHEEL_ZOOM_DELTA_PX, MAX_WHEEL_ZOOM_DELTA_PX);
  return Math.exp(-delta * WHEEL_ZOOM_SENSITIVITY);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Position of a mouse/pointer event relative to the top-left corner of an element (px). */
export function pointInElement(element: HTMLElement, event: MouseEvent): Point {
  const bounds = element.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}
