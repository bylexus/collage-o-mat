// Frosted glass: blurs what is already drawn below a node. Plain module without Angular.
import { SceneCanvas } from 'konva/lib/Canvas';
import type { Context } from 'konva/lib/Context';
import { Blur } from 'konva/lib/filters/Blur';
import type { FilterFunction, Node as KonvaNode } from 'konva/lib/Node';
import { Transform } from 'konva/lib/Util';
import type { Rect } from '../geometry/rect';

/**
 * Blur radius in working px that the working resolution aims for (same value as the background
 * image blur in `blurred-image.ts`). A larger radius gives a smoother result but more pixels to
 * blur on every draw; the strong blur hides the low resolution.
 */
const TARGET_RADIUS_PX = 16;

/** Largest radius of the Konva stack blur (`MAX_RADIUS` in `konva/lib/filters/Blur`). */
const MAX_BLUR_RADIUS_PX = 180;

/** Axis-aligned rectangle in whole device px of a canvas bitmap. */
export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Blurs the part `area` of `source` (device px) into `target` and returns the scale of `target`
 * (working px per device px), or `null` if `area` and `clamp` do not overlap (nothing to read).
 *
 * Only the pixels of `source` inside `clamp` (e.g. the page, cut to the canvas) are read; the rest
 * of `area` repeats the edge pixels of that part. So the blur does not fade at the page edge, and
 * what is drawn outside the page (editor workspace, photos beside the page) does not leak in.
 *
 * The working resolution is chosen so that the blur radius is about `TARGET_RADIUS_PX` working px
 * (never above the device resolution): the cost stays about the same at every zoom and export DPI.
 * `target` is resized only when its size changes, so a caller can reuse it on every draw.
 */
export function blurBackdrop(
  source: CanvasImageSource,
  area: PixelRect,
  clamp: PixelRect,
  radiusPx: number,
  target: HTMLCanvasElement,
): number | null {
  const visible = intersect(area, clamp);
  if (!visible) {
    return null;
  }
  const scale = Math.min(1, TARGET_RADIUS_PX / radiusPx);
  const width = Math.max(1, Math.ceil(area.width * scale));
  const height = Math.max(1, Math.ceil(area.height * scale));
  if (target.width !== width || target.height !== height) {
    target.width = width;
    target.height = height;
  }
  const context = target.getContext('2d', { willReadFrequently: true });
  if (!context) {
    return null;
  }
  // The visible part in whole working px; the small stretch (< 1 working px) is hidden by the blur.
  const x0 = Math.min(width - 1, Math.floor((visible.x - area.x) * scale));
  const y0 = Math.min(height - 1, Math.floor((visible.y - area.y) * scale));
  const x1 = Math.max(
    x0 + 1,
    Math.min(width, Math.ceil((visible.x + visible.width - area.x) * scale)),
  );
  const y1 = Math.max(
    y0 + 1,
    Math.min(height, Math.ceil((visible.y + visible.height - area.y) * scale)),
  );
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  // `copy`: the old pixels of the reused canvas and the alpha of the source do not mix in.
  context.globalCompositeOperation = 'copy';
  context.drawImage(
    source,
    visible.x,
    visible.y,
    visible.width,
    visible.height,
    x0,
    y0,
    x1 - x0,
    y1 - y0,
  );
  const imageData = context.getImageData(0, 0, width, height);
  repeatEdges(imageData, x0, y0, x1, y1);
  const radius = Math.min(MAX_BLUR_RADIUS_PX, Math.max(1, Math.round(radiusPx * scale)));
  // Konva's filter reads only `this.blurRadius()`; the radius stays an integer within its limit.
  (Blur as FilterFunction).call({ blurRadius: () => radius } as never, imageData);
  context.putImageData(imageData, 0, 0);
  return scale;
}

/**
 * The frosted-glass helper of one node: `capture` reads and blurs the backdrop under a rect, `draw`
 * draws it back (later in the same draw pass, e.g. by a node above in z-order). Both are called
 * from the `sceneFunc` of custom Konva shapes, so they work on the canvas Konva draws into: the
 * editor layer, the export layer or the thumbnail layer, at that canvas's pixel ratio and zoom.
 *
 * Device px come from the current transform of the native context (Konva has applied the node's
 * absolute transform and the canvas pixel ratio), like Konva does for its own buffers
 * (`SceneCanvas._prepareIsolationCanvas`). The working canvas is kept and reused.
 */
export class BackdropBlur {
  /** Working canvas with the blurred backdrop; created on the first capture. */
  private canvas: HTMLCanvasElement | null = null;
  /** Last capture: the canvas it was read from, its area there (device px) and the scale. */
  private captured: { source: unknown; area: PixelRect; scale: number } | null = null;
  /** Mask canvas of `drawMasked` (device px of the capture area); created on its first use. */
  private mask: SceneCanvas | null = null;

  /**
   * Reads and blurs the backdrop under `local` (a rect in the local coordinates of `node`, the
   * node whose `sceneFunc` calls this) by `blurMm` world mm. `page` is the page in world mm (the
   * layer coordinates): only pixels inside it are used (see `blurBackdrop`). Reads the axis-aligned
   * device bounding box of `local` (a rotated rect too) plus the blur radius, cut to the canvas plus
   * the radius. Draws nothing. A capture that is not possible (no layer, empty area) is dropped.
   */
  capture(context: Context, node: KonvaNode, local: Rect, page: Rect, blurMm: number): void {
    this.captured = null;
    const layer = node.getLayer();
    const native = context._context;
    if (!layer || !(blurMm > 0)) {
      return;
    }
    const { a, b, c, d, e, f } = native.getTransform();
    const nodeToDevice = new Transform([a, b, c, d, e, f]);
    // Device = (context transform) × (node → stage)⁻¹ × (layer → stage): the world (layer
    // coordinates) to device px, whatever the zoom, pan, pixel ratio or export scale.
    const worldToDevice = nodeToDevice
      .copy()
      .multiply(node.getAbsoluteTransform().copy().invert())
      .multiply(layer.getAbsoluteTransform());
    const [wa, wb, wc, wd] = worldToDevice.getMatrix();
    const radiusPx = blurMm * Math.sqrt(Math.abs(wa * wd - wb * wc));
    if (!(radiusPx > 0) || !Number.isFinite(radiusPx)) {
      return;
    }
    const { width, height } = native.canvas;
    const bitmap: PixelRect = { x: 0, y: 0, width, height };
    const pad = Math.ceil(radiusPx);
    const area = intersect(expand(outerBox(nodeToDevice, local), pad), expand(bitmap, pad));
    const clamp = intersect(innerBox(worldToDevice, page), bitmap);
    if (!area || !clamp) {
      return;
    }
    this.canvas ??= document.createElement('canvas');
    const scale = blurBackdrop(native.canvas, area, clamp, radiusPx, this.canvas);
    if (scale !== null) {
      this.captured = { source: native.canvas, area, scale };
    }
  }

  /**
   * Draws the last capture at its device area (opaque inside the page), into the current clip of
   * the context (e.g. the frame clip of a group), and forgets it: a capture is used once, so a
   * later draw without a new capture draws nothing (no stale glass). Nothing is drawn if the
   * context draws into another canvas than the capture was read from.
   */
  draw(context: Context): void {
    const captured = this.captured;
    this.captured = null;
    const native = context._context;
    if (!captured || !this.canvas || captured.source !== native.canvas) {
      return;
    }
    const { area, scale } = captured;
    native.save();
    // Device px: the clip set before stays (a clip is kept in device space).
    native.setTransform(1, 0, 0, 1, 0, 0);
    native.imageSmoothingEnabled = true;
    native.drawImage(
      this.canvas,
      area.x,
      area.y,
      this.canvas.width / scale,
      this.canvas.height / scale,
    );
    native.restore();
  }

  /**
   * Like `draw`, but only where `drawMask` paints: `drawMask` draws the mask shape (any
   * colour; its alpha is the strength of the glass) into a canvas of the capture area that has the current transform of `context` (so the
   * shape lines up exactly with what the node draws next, e.g. the same text). The blurred backdrop
   * is kept only inside the shape (`source-in`, anti-aliased edges included) and drawn at its
   * device area. Forgets the capture, like `draw`.
   */
  drawMasked(context: Context, drawMask: (mask: SceneCanvas) => void): void {
    const captured = this.captured;
    this.captured = null;
    const native = context._context;
    if (!captured || !this.canvas || captured.source !== native.canvas) {
      return;
    }
    const { area, scale } = captured;
    const { a, b, c, d, e, f } = native.getTransform();
    // Pixel ratio 1: the mask canvas is in device px, like the capture area.
    this.mask ??= new SceneCanvas({ width: 0, height: 0, pixelRatio: 1 });
    const mask = this.mask;
    if (mask.width !== area.width || mask.height !== area.height) {
      mask.setSize(area.width, area.height);
    }
    const maskContext = mask.getContext()._context;
    maskContext.save();
    maskContext.setTransform(1, 0, 0, 1, 0, 0);
    maskContext.clearRect(0, 0, area.width, area.height);
    // The transform of the node, moved so the capture area starts at 0,0.
    maskContext.setTransform(a, b, c, d, e - area.x, f - area.y);
    drawMask(mask);
    maskContext.setTransform(1, 0, 0, 1, 0, 0);
    maskContext.globalCompositeOperation = 'source-in';
    maskContext.imageSmoothingEnabled = true;
    maskContext.drawImage(this.canvas, 0, 0, this.canvas.width / scale, this.canvas.height / scale);
    maskContext.restore();
    native.save();
    // Device px: the clip set before stays (a clip is kept in device space).
    native.setTransform(1, 0, 0, 1, 0, 0);
    native.drawImage(mask._canvas, area.x, area.y);
    native.restore();
  }
}

/** Axis-aligned bounding box in whole device px (rounded outwards) of `rect` mapped by `matrix`. */
function outerBox(matrix: Transform, rect: Rect): PixelRect {
  const box = mappedBox(matrix, rect);
  const x = Math.floor(box.minX);
  const y = Math.floor(box.minY);
  return { x, y, width: Math.ceil(box.maxX) - x, height: Math.ceil(box.maxY) - y };
}

/**
 * Bounding box in whole device px (rounded inwards) of `rect` mapped by `matrix` (the page: no
 * rotation, so the box is the page). Inwards: the anti-aliased edge pixels, which mix in what is
 * outside the page, are not used.
 */
function innerBox(matrix: Transform, rect: Rect): PixelRect {
  const box = mappedBox(matrix, rect);
  const x = Math.ceil(box.minX);
  const y = Math.ceil(box.minY);
  return { x, y, width: Math.floor(box.maxX) - x, height: Math.floor(box.maxY) - y };
}

/** Min/max of the four corners of `rect` mapped by `matrix`. */
function mappedBox(
  matrix: Transform,
  rect: Rect,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const [a, b, c, d, e, f] = matrix.getMatrix();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const x of [rect.x, rect.x + rect.width]) {
    for (const y of [rect.y, rect.y + rect.height]) {
      const px = a * x + c * y + e;
      const py = b * x + d * y + f;
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
  }
  return { minX, minY, maxX, maxY };
}

function expand(rect: PixelRect, by: number): PixelRect {
  return {
    x: rect.x - by,
    y: rect.y - by,
    width: rect.width + 2 * by,
    height: rect.height + 2 * by,
  };
}

/** The overlap of both rects, or `null` if it is empty. */
function intersect(a: PixelRect | null, b: PixelRect | null): PixelRect | null {
  if (!a || !b) {
    return null;
  }
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/**
 * Fills the pixels of `imageData` outside the rect `x0..x1` × `y0..y1` with the nearest edge pixel
 * of that rect (left/right in its rows, then the first/last row above/below it).
 */
function repeatEdges(imageData: ImageData, x0: number, y0: number, x1: number, y1: number): void {
  const { width, height } = imageData;
  const pixels = new Uint32Array(imageData.data.buffer, imageData.data.byteOffset, width * height);
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    pixels.fill(pixels[row + x0], row, row + x0);
    pixels.fill(pixels[row + x1 - 1], row + x1, row + width);
  }
  for (let y = 0; y < y0; y++) {
    pixels.copyWithin(y * width, y0 * width, (y0 + 1) * width);
  }
  for (let y = y1; y < height; y++) {
    pixels.copyWithin(y * width, (y1 - 1) * width, y1 * width);
  }
}
