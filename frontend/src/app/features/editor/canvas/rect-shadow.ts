// Drop shadow of a rect (square or rounded corners) without the rect itself, and the canvas shadow
// maths it shares with the shadow of a shape contour (`contour-shadow.ts`).
// Plain module without Angular.
import type { Context } from 'konva/lib/Context';
import type { Node as KonvaNode } from 'konva/lib/Node';
import { Transform } from 'konva/lib/Util';
import type { Shadow } from '../../../core/models/shadow';
import type { Rect } from '../geometry/rect';

/** Fill of the shape that casts a shadow; any opaque colour (the shape is never visible). */
export const CASTER_FILL = '#000000';

/** The current transform of a node and the values of its shadow in device px. */
export interface ShadowGeometry {
  native: CanvasRenderingContext2D;
  /** Transform of the node (local units → device px). */
  matrix: { a: number; b: number; c: number; d: number; e: number; f: number };
  /** Spread in local units along the two sides of the node. */
  spreadX: number;
  spreadY: number;
  blurPx: number;
  offsetXPx: number;
  offsetYPx: number;
}

/**
 * Converts the shadow lengths (world mm) for the canvas that `context` draws into (its pixel ratio
 * and zoom); `null` if nothing can be drawn. Blur, offset and spread are not changed by a scale of
 * `node` itself (a running resize gesture).
 */
export function shadowGeometry(
  context: Context,
  node: KonvaNode,
  shadow: Shadow,
): ShadowGeometry | null {
  const layer = node.getLayer();
  if (!layer) {
    return null;
  }
  const native = context._context;
  const { a, b, c, d, e, f } = native.getTransform();
  // Device px per world mm (see `BackdropBlur.capture`): (context transform) × (node → stage)⁻¹ ×
  // (layer → stage), so without the scale of the node.
  const [wa, wb, wc, wd] = new Transform([a, b, c, d, e, f])
    .multiply(node.getAbsoluteTransform().copy().invert())
    .multiply(layer.getAbsoluteTransform())
    .getMatrix();
  const pxPerMm = Math.sqrt(Math.abs(wa * wd - wb * wc));
  // Device px per local unit along the two sides of the node.
  const pxPerX = Math.hypot(a, b);
  const pxPerY = Math.hypot(c, d);
  if (!(pxPerMm > 0 && pxPerX > 0 && pxPerY > 0) || !Number.isFinite(pxPerMm)) {
    return null;
  }
  const spreadPx = (shadow.spreadMm ?? 0) * pxPerMm;
  return {
    native,
    matrix: { a, b, c, d, e, f },
    spreadX: spreadPx / pxPerX,
    spreadY: spreadPx / pxPerY,
    blurPx: shadow.blurMm * pxPerMm,
    offsetXPx: shadow.offsetXMm * pxPerMm,
    offsetYPx: shadow.offsetYMm * pxPerMm,
  };
}

/**
 * Sets the canvas shadow for a caster that is drawn `shiftPx` left of its place (off the canvas):
 * the shadow offset brings the shadow back. Canvas shadow offset and blur are device px and are not
 * changed by the transform. Call between `save` and `restore`.
 */
export function setOffCanvasShadow(
  { native, blurPx, offsetXPx, offsetYPx }: ShadowGeometry,
  shadow: Shadow,
  shiftPx: number,
): void {
  // Multiplied: keeps the opacity Konva has set for the node.
  native.globalAlpha *= shadow.opacity;
  native.shadowColor = shadow.color;
  native.shadowBlur = blurPx;
  native.shadowOffsetX = offsetXPx + shiftPx;
  native.shadowOffsetY = offsetYPx;
}

/**
 * Draws only the drop shadow of `local` (a rect in the local coordinates of `node`), enlarged by
 * `spreadMm` on each side. `radius` is the corner radius of `local` in its local units (mm of the
 * frame); 0 = square. Called from the `sceneFunc` of a custom Konva shape (`node`), so it works
 * on the canvas Konva draws into, at that canvas's pixel ratio and zoom.
 *
 * A canvas shadow needs an opaque shape that casts it. To keep that shape invisible, it is drawn
 * left of the canvas (see `setOffCanvasShadow`).
 *
 * The offset is in world direction (not rotated with the node); the spread follows the sides of the
 * rect. A rounded rect gets the corner radius `radius` + spread (per axis), so the spread has the
 * same width all around; a square rect keeps its sharp corners, also with spread.
 */
export function drawRectShadow(
  context: Context,
  node: KonvaNode,
  local: Rect,
  shadow: Shadow,
  radius: number,
): void {
  const geometry = shadowGeometry(context, node, shadow);
  if (!geometry) {
    return;
  }
  const { native, matrix, spreadX, spreadY, blurPx } = geometry;
  const { a, b, c, d, e, f } = matrix;
  const x = local.x - spreadX;
  const y = local.y - spreadY;
  const width = local.width + 2 * spreadX;
  const height = local.height + 2 * spreadY;
  // Right edge of the device bounding box, moved to x < 0 with the blur as margin. Whole px: the
  // edges of the shadow keep their anti-aliasing.
  const right = e + Math.max(a * x, a * (x + width)) + Math.max(c * y, c * (y + height));
  const shift = Math.max(0, Math.ceil(right + blurPx) + 1);
  native.save();
  setOffCanvasShadow(geometry, shadow, shift);
  native.setTransform(a, b, c, d, e - shift, f);
  native.fillStyle = CASTER_FILL;
  if (radius > 0) {
    native.beginPath();
    native.roundRect(x, y, width, height, { x: radius + spreadX, y: radius + spreadY });
    native.fill();
  } else {
    native.fillRect(x, y, width, height);
  }
  native.restore();
}
