// Contour of a geometric shape in its box. Pure functions: no Angular, no Konva, no DOM.
import type { ShapeForm, ShapeProps } from '../../../core/models/shape';
import { sizeInFrameMm } from '../border-geometry';
import type { Rect } from './rect';

/** A point in mm. */
interface ContourPoint {
  x: number;
  y: number;
}

/**
 * The path methods the contour needs. `CanvasRenderingContext2D`, `Path2D` and Konva's `Context`
 * satisfy it, so fill, border, shadow, glass and click area draw exactly the same outline.
 */
export interface ContourPath {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ): void;
  closePath(): void;
}

/** A form with straight sides: its corners can be rounded. */
type CornerForm = Extract<ShapeForm, { kind: 'polygon' | 'star' }>;

/** True if the form has straight sides, so that the corner radius applies (not oval and heart). */
export function hasCorners(form: ShapeForm): form is CornerForm {
  return form.kind === 'polygon' || form.kind === 'star';
}

/** Width / height of the regular heart. */
const HEART_RATIO = 1.1;

/** Notch between the two arcs of the heart, as part of the box (0..1). */
const HEART_NOTCH: ContourPoint = { x: 0.5, y: 0.2 };

/**
 * Right half of the heart from the notch to the tip, as Bézier curves (two control points, end
 * point) in parts of the box (0..1). The curves touch the top edge at their first and the right edge
 * at their second end point, so the heart fills the box exactly. The left half is the mirror image.
 */
const HEART_RIGHT_HALF: readonly (readonly [ContourPoint, ContourPoint, ContourPoint])[] = [
  [
    { x: 0.54, y: 0.08 },
    { x: 0.63, y: 0 },
    { x: 0.74, y: 0 },
  ],
  [
    { x: 0.885, y: 0 },
    { x: 1, y: 0.12 },
    { x: 1, y: 0.28 },
  ],
  [
    { x: 1, y: 0.55 },
    { x: 0.72, y: 0.75 },
    { x: 0.5, y: 1 },
  ],
];

/** A box position (0..1) closer than this to an edge is float noise of the trigonometry. */
const EDGE_TOLERANCE = 1e-9;

/**
 * The vertices of the regular form on a circle of radius 1 around the origin (y down): a polygon
 * with a flat bottom edge, or a star with the first spike up and the inner vertices at
 * `depthPercent` / 100.
 */
function regularVertices(form: CornerForm): ContourPoint[] {
  if (form.kind === 'polygon') {
    const step = (2 * Math.PI) / form.corners;
    // The bottom edge is centred on the angle 90° (down).
    const start = Math.PI / 2 + step / 2;
    return Array.from({ length: form.corners }, (_, i) => onCircle(start + i * step, 1));
  }
  const step = Math.PI / form.spikes;
  const inner = form.depthPercent / 100;
  return Array.from({ length: 2 * form.spikes }, (_, i) =>
    onCircle(-Math.PI / 2 + i * step, i % 2 === 0 ? 1 : inner),
  );
}

/**
 * Width / height of the bounding box of the regular form, before it is stretched to the box of a
 * shape (oval and polygon with 4 corners: 1, heart: `HEART_RATIO`).
 */
export function regularRatio(form: ShapeForm): number {
  if (form.kind === 'oval') {
    return 1;
  }
  if (form.kind === 'heart') {
    return HEART_RATIO;
  }
  const { width, height } = boundsOf(regularVertices(form));
  return Math.round((width / height) * 1e9) / 1e9;
}

/** The regular vertices with their bounding box stretched to `box`. */
function stretchedVertices(form: CornerForm, box: Rect): ContourPoint[] {
  const vertices = regularVertices(form);
  const bounds = boundsOf(vertices);
  return vertices.map(({ x, y }) => ({
    x: box.x + onEdge((x - bounds.x) / bounds.width) * box.width,
    y: box.y + onEdge((y - bounds.y) / bounds.height) * box.height,
  }));
}

/** Corner radius of the shape in mm (ovals and hearts: 0). */
export function shapeRadiusMm({ form, radius, widthMm, heightMm }: ShapeProps): number {
  return hasCorners(form) ? sizeInFrameMm(radius, widthMm, heightMm) : 0;
}

/**
 * Adds the closed contour of the form in `box` to the current path (call `beginPath` before).
 * `radiusMm` rounds all corners (not of a heart); each arc uses at most half of its two sides, so two arcs never
 * overlap (a smaller radius at such a corner).
 */
export function traceContour(
  path: ContourPath,
  form: ShapeForm,
  box: Rect,
  radiusMm: number,
): void {
  if (form.kind === 'oval') {
    const rx = Math.max(0, box.width / 2);
    const ry = Math.max(0, box.height / 2);
    const cx = box.x + rx;
    const cy = box.y + ry;
    path.moveTo(cx + rx, cy);
    path.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
    path.closePath();
    return;
  }
  if (form.kind === 'heart') {
    traceHeart(path, box);
    return;
  }
  const vertices = stretchedVertices(form, box);
  if (!(radiusMm > 0)) {
    vertices.forEach(({ x, y }, i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
    path.closePath();
    return;
  }
  const count = vertices.length;
  // Starts in the middle of the last side: every arc then has its whole side half before it.
  path.moveTo(
    (vertices[count - 1].x + vertices[0].x) / 2,
    (vertices[count - 1].y + vertices[0].y) / 2,
  );
  vertices.forEach((corner, i) => {
    const next = vertices[(i + 1) % count];
    const radius = cornerRadius(vertices[(i + count - 1) % count], corner, next, radiusMm);
    path.arcTo(corner.x, corner.y, next.x, next.y, radius);
  });
  path.closePath();
}

/** Adds the closed heart that fills `box`: clockwise from the notch, tip at the bottom centre. */
function traceHeart(path: ContourPath, box: Rect): void {
  const curveTo = (c1: ContourPoint, c2: ContourPoint, end: ContourPoint, mirrored: boolean) => {
    const [a, b, c] = [c1, c2, end].map(({ x, y }) => ({
      x: box.x + (mirrored ? 1 - x : x) * box.width,
      y: box.y + y * box.height,
    }));
    path.bezierCurveTo(a.x, a.y, b.x, b.y, c.x, c.y);
  };
  path.moveTo(box.x + HEART_NOTCH.x * box.width, box.y + HEART_NOTCH.y * box.height);
  for (const [c1, c2, end] of HEART_RIGHT_HALF) {
    curveTo(c1, c2, end, false);
  }
  // The left half runs back from the tip to the notch: the same curves in the reverse direction.
  for (let i = HEART_RIGHT_HALF.length - 1; i >= 0; i--) {
    const [c1, c2] = HEART_RIGHT_HALF[i];
    curveTo(c2, c1, i > 0 ? HEART_RIGHT_HALF[i - 1][2] : HEART_NOTCH, true);
  }
  path.closePath();
}

/**
 * The radius at `corner`: `radiusMm`, reduced so that the tangent length (from the corner to where
 * the arc starts) is at most half of the shorter adjacent side.
 */
function cornerRadius(
  previous: ContourPoint,
  corner: ContourPoint,
  next: ContourPoint,
  radiusMm: number,
): number {
  const a = { x: previous.x - corner.x, y: previous.y - corner.y };
  const b = { x: next.x - corner.x, y: next.y - corner.y };
  const lengthA = Math.hypot(a.x, a.y);
  const lengthB = Math.hypot(b.x, b.y);
  if (!(lengthA > 0 && lengthB > 0)) {
    return 0;
  }
  const cos = Math.min(1, Math.max(-1, (a.x * b.x + a.y * b.y) / (lengthA * lengthB)));
  // tan(angle / 2) of the angle between the sides: radius = tangent length × this.
  const slope = Math.tan(Math.acos(cos) / 2);
  return Math.min(radiusMm, (Math.min(lengthA, lengthB) / 2) * slope);
}

function onCircle(angle: number, radius: number): ContourPoint {
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

function boundsOf(points: readonly ContourPoint[]): Rect {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** `t` (0..1 across the bounding box), with float noise at the edges removed. */
function onEdge(t: number): number {
  if (Math.abs(t) < EDGE_TOLERANCE) {
    return 0;
  }
  return Math.abs(t - 1) < EDGE_TOLERANCE ? 1 : t;
}
