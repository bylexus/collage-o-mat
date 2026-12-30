// Drop shadow of a shape contour without the shape itself. Plain module without Angular.
import type { Context } from 'konva/lib/Context';
import type { Node as KonvaNode } from 'konva/lib/Node';
import type { Shadow } from '../../../core/models/shadow';
import type { Rect } from '../geometry/rect';
import type { ContourPath } from '../geometry/shape-contour';
import { CASTER_FILL, setOffCanvasShadow, shadowGeometry, ShadowGeometry } from './rect-shadow';

/**
 * Longest miter as a multiple of half the outline width (the canvas default); sharper tips are cut
 * off.
 */
export const MITER_LIMIT = 10;

/** The contour that casts the shadow. */
export interface ShadowContour {
  /** Box of the contour in the local coordinates of the node. */
  box: Rect;
  /** Adds the closed contour to the path. */
  trace: (path: ContourPath) => void;
  /** Corner join of the spread outline: round contours stay round, sharp corners stay sharp. */
  lineJoin: 'round' | 'miter';
}

/**
 * Draws only the drop shadow of a contour (see `drawRectShadow` for the technique and the units).
 * The spread is an extra outline of the silhouette. Fill and outline must cast one shadow together
 * (two draws would add up where they overlap), so with a spread the opaque silhouette is first drawn
 * into an own canvas, which then casts the shadow.
 */
export class ContourShadow {
  /** Canvas of the silhouette with spread; created on its first use. */
  private canvas: HTMLCanvasElement | null = null;

  draw(context: Context, node: KonvaNode, contour: ShadowContour, shadow: Shadow): void {
    const geometry = shadowGeometry(context, node, shadow);
    if (!geometry) {
      return;
    }
    // Both are equal, except for the rounding of an export size.
    const spread = (geometry.spreadX + geometry.spreadY) / 2;
    if (spread > 0) {
      this.drawSpread(geometry, contour, shadow, spread);
    } else {
      drawPlain(geometry, contour, shadow);
    }
  }

  private drawSpread(
    geometry: ShadowGeometry,
    { box, trace, lineJoin }: ShadowContour,
    shadow: Shadow,
    spread: number,
  ): void {
    const { native, matrix, blurPx, offsetXPx, offsetYPx } = geometry;
    const { a, b, c, d, e, f } = matrix;
    const reach = lineJoin === 'miter' ? spread * MITER_LIMIT : spread;
    const bounds = deviceBounds(matrix, {
      x: box.x - reach,
      y: box.y - reach,
      width: box.width + 2 * reach,
      height: box.height + 2 * reach,
    });
    // Only the part whose shadow reaches the canvas: the size stays bounded at every zoom.
    const margin = Math.ceil(2 * blurPx) + 1;
    const x = Math.floor(Math.max(bounds.minX, -offsetXPx - margin));
    const y = Math.floor(Math.max(bounds.minY, -offsetYPx - margin));
    const width = Math.ceil(Math.min(bounds.maxX, native.canvas.width - offsetXPx + margin)) - x;
    const height = Math.ceil(Math.min(bounds.maxY, native.canvas.height - offsetYPx + margin)) - y;
    if (!(width > 0 && height > 0)) {
      return;
    }
    this.canvas ??= document.createElement('canvas');
    // Setting the size also clears the canvas and resets its state.
    this.canvas.width = width;
    this.canvas.height = height;
    const silhouette = this.canvas.getContext('2d');
    if (!silhouette) {
      return;
    }
    silhouette.setTransform(a, b, c, d, e - x, f - y);
    silhouette.beginPath();
    trace(silhouette);
    silhouette.fillStyle = CASTER_FILL;
    silhouette.fill();
    silhouette.strokeStyle = CASTER_FILL;
    silhouette.lineWidth = 2 * spread;
    silhouette.lineJoin = lineJoin;
    silhouette.miterLimit = MITER_LIMIT;
    silhouette.stroke();
    const shift = Math.max(0, Math.ceil(x + width + blurPx) + 1);
    native.save();
    setOffCanvasShadow(geometry, shadow, shift);
    native.setTransform(1, 0, 0, 1, 0, 0);
    native.drawImage(this.canvas, x - shift, y);
    native.restore();
  }
}

/** Shadow of the contour itself: one fill off the canvas. */
function drawPlain(geometry: ShadowGeometry, { box, trace }: ShadowContour, shadow: Shadow): void {
  const { native, matrix, blurPx } = geometry;
  const { a, b, c, d, e, f } = matrix;
  const shift = Math.max(0, Math.ceil(deviceBounds(matrix, box).maxX + blurPx) + 1);
  native.save();
  setOffCanvasShadow(geometry, shadow, shift);
  native.setTransform(a, b, c, d, e - shift, f);
  native.fillStyle = CASTER_FILL;
  native.beginPath();
  trace(native);
  native.fill();
  native.restore();
}

/** Bounding box in device px of `rect` mapped by the transform. */
function deviceBounds(
  { a, b, c, d, e, f }: ShadowGeometry['matrix'],
  { x, y, width, height }: Rect,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const xs = [x, x + width];
  const ys = [y, y + height];
  const px = xs.flatMap((left) => ys.map((top) => a * left + c * top + e));
  const py = xs.flatMap((left) => ys.map((top) => b * left + d * top + f));
  return {
    minX: Math.min(...px),
    minY: Math.min(...py),
    maxX: Math.max(...px),
    maxY: Math.max(...py),
  };
}
