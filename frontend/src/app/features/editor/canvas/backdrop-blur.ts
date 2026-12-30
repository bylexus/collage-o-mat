// Frosted glass: blurs what is already drawn below a node. Plain module without Angular.
import { SceneCanvas } from 'konva/lib/Canvas';
import type { Context } from 'konva/lib/Context';
import { Blur } from 'konva/lib/filters/Blur';
import type { FilterFunction, Node as KonvaNode } from 'konva/lib/Node';
import { Transform } from 'konva/lib/Util';
import type { Rect } from '../geometry/rect';
import { ViewLayer } from './view-layer';
import { BLUR_REACH } from './visual-bounds';

/**
 * Blur radius in working px that the working resolution of the JavaScript blur aims for (same
 * value as the background image blur in `blurred-image.ts`). A larger radius gives a smoother
 * result but more pixels to blur on every draw; the strong blur hides the low resolution.
 */
const TARGET_RADIUS_PX = 16;

/**
 * Like `TARGET_RADIUS_PX`, for the browser filter: half of it looks the same there (its Gaussian
 * blur leaves no visible pixel steps) and costs only a quarter of the pixels.
 */
const FILTER_TARGET_RADIUS_PX = 8;

/** Largest radius of the Konva stack blur (`MAX_RADIUS` in `konva/lib/filters/Blur`). */
const MAX_BLUR_RADIUS_PX = 180;

/**
 * A kept blur is used again only if its radius in working px is at least this part of the radius
 * that a new blur would have now. Below it (after zooming in), its pixels become visible as blocks.
 */
const MIN_KEPT_RADIUS_RATIO = 0.5;

/** Whether the 2D context has `filter` (WebKit, e.g. Safari, has none). */
export const HAS_CANVAS_FILTER = 'filter' in CanvasRenderingContext2D.prototype;

/** Added to the backdrop region of a glass (device px): rounding and anti-aliased edges. */
const REGION_MARGIN_PX = 3;

/** Working canvas of the filter blur per `target`, so its size stays the same between draws. */
const filterCanvases = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

/** Axis-aligned rectangle in whole device px of a canvas bitmap. */
export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The visible part of a backdrop: in the source (device px) and in the blurred result. */
interface VisiblePart {
  from: PixelRect;
  /** In whole working px, relative to the blur area. */
  to: PixelRect;
}

/** A blurred backdrop that a later draw can use again if nothing below the glass has changed. */
interface KeptBlur {
  /** The glass it was made for: place, size, page and blur (all in world mm). */
  glass: readonly number[];
  /** View and canvas size at that time. */
  view: readonly number[];
  /** All of the needed backdrop was visible. If not, the blur is only valid for the same view. */
  complete: boolean;
  /** Where it was captured (device px at that time). */
  area: PixelRect;
  /** Working px per device px at that time. */
  scale: number;
  /** Blur radius in working px. */
  radius: number;
  /** World mm to device px at that time. */
  worldToDevice: Transform;
}

/** Working px per device px for a blur radius in device px (see `blurBackdrop`). */
function workingScale(radiusPx: number): number {
  const targetRadius = HAS_CANVAS_FILTER ? FILTER_TARGET_RADIUS_PX : TARGET_RADIUS_PX;
  return Math.min(1, targetRadius / radiusPx);
}

/**
 * Blurs the part `area` of `source` (device px) into `target` and returns the scale of `target`
 * (working px per device px), or `null` if `area` and `clamp` do not overlap (nothing to read).
 *
 * Only the pixels of `source` inside `clamp` (e.g. the page, cut to the canvas) are read; the rest
 * of `area` repeats the edge pixels of that part. So the blur does not fade at the page edge, and
 * what is drawn outside the page (editor workspace, photos beside the page) does not leak in.
 *
 * The blur is the `filter` of the browser, or a stack blur in JavaScript if it has none. The
 * working resolution is chosen so that the blur radius is about `FILTER_TARGET_RADIUS_PX` or
 * `TARGET_RADIUS_PX` working px (never above the device resolution): the cost stays about the same
 * at every zoom and export DPI. `target` is resized only when its size changes, so a caller can
 * reuse it on every draw.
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
  const scale = workingScale(radiusPx);
  const width = Math.max(1, Math.ceil(area.width * scale));
  const height = Math.max(1, Math.ceil(area.height * scale));
  if (target.width !== width || target.height !== height) {
    target.width = width;
    target.height = height;
  }
  const context = target.getContext('2d', { willReadFrequently: !HAS_CANVAS_FILTER });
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
  const part: VisiblePart = {
    from: visible,
    to: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
  };
  if (HAS_CANVAS_FILTER) {
    return filterBlur(context, source, part, radiusPx * scale) ? scale : null;
  }
  stackBlur(context, source, part, radiusPx * scale);
  return scale;
}

/**
 * Draws the visible part scaled down into the working canvas of `context`, `margin` px right of and
 * below its place in the result. `copy`: the rest of the canvas is cleared, so the old pixels of a
 * reused canvas do not stay, and the alpha of the source does not mix with them.
 */
function drawVisible(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  { from, to }: VisiblePart,
  margin: number,
): void {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.globalCompositeOperation = 'copy';
  context.drawImage(
    source,
    from.x,
    from.y,
    from.width,
    from.height,
    to.x + margin,
    to.y + margin,
    to.width,
    to.height,
  );
  context.globalCompositeOperation = 'source-over';
}

/**
 * Blurs with the `filter` of the browser into the canvas of `context` (no pixel read-back). The
 * working canvas is larger than the result by a margin on each side, which the blur reads instead
 * of fading out. `radius` is a stack blur radius in working px. Returns `false` without a context.
 */
function filterBlur(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  part: VisiblePart,
  radius: number,
): boolean {
  const target = context.canvas;
  let working = filterCanvases.get(target);
  if (!working) {
    working = document.createElement('canvas');
    filterCanvases.set(target, working);
  }
  const margin = Math.ceil(BLUR_REACH * radius);
  const width = target.width + 2 * margin;
  const height = target.height + 2 * margin;
  if (working.width !== width || working.height !== height) {
    working.width = width;
    working.height = height;
  }
  const workingContext = working.getContext('2d');
  if (!workingContext) {
    return false;
  }
  drawVisible(workingContext, source, part, margin);
  drawEdges(workingContext, source, part, margin);
  context.clearRect(0, 0, target.width, target.height);
  // A stack blur of radius r is about a Gaussian blur with sigma r / 2.
  context.filter = `blur(${radius / 2}px)`;
  context.drawImage(working, -margin, -margin);
  context.filter = 'none';
  return true;
}

/**
 * Fills the working canvas of `context` outside the visible part (drawn by `drawVisible` with the
 * same `margin`) with its edge pixels: strips of `source`, one working px wide, are stretched
 * outwards. They come from `source` and not from the working canvas, because a canvas drawn onto
 * itself needs an internal copy each time (slow in Chrome).
 */
function drawEdges(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  { from, to }: VisiblePart,
  margin: number,
): void {
  const { width, height } = context.canvas;
  const columns = edgeBands(from.x, from.width, to.x + margin, to.width, width);
  const rows = edgeBands(from.y, from.height, to.y + margin, to.height, height);
  // The strips are stretched along one axis only; a better quality is not visible after the blur.
  context.imageSmoothingQuality = 'low';
  columns.forEach((column, i) =>
    rows.forEach((row, j) => {
      const middle = i === 1 && j === 1;
      if (!middle && column.toSize > 0 && row.toSize > 0) {
        context.drawImage(
          source,
          column.from,
          row.from,
          column.fromSize,
          row.fromSize,
          column.to,
          row.to,
          column.toSize,
          row.toSize,
        );
      }
    }),
  );
}

/** Part of one axis: what is read from the source and where it goes in the working canvas. */
interface Band {
  from: number;
  fromSize: number;
  to: number;
  toSize: number;
}

/** The bands of one axis: before, along and after the visible part (`end`: size of the canvas). */
function edgeBands(
  from: number,
  fromSize: number,
  to: number,
  toSize: number,
  end: number,
): Band[] {
  // One working px in source px.
  const strip = fromSize / toSize;
  return [
    { from, fromSize: strip, to: 0, toSize: to },
    { from, fromSize, to, toSize },
    { from: from + fromSize - strip, fromSize: strip, to: to + toSize, toSize: end - to - toSize },
  ];
}

/** Blurs with the stack blur of Konva in JavaScript (for browsers without canvas `filter`). */
function stackBlur(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  part: VisiblePart,
  radiusWorkingPx: number,
): void {
  const { width, height } = context.canvas;
  const { x, y } = part.to;
  drawVisible(context, source, part, 0);
  const imageData = context.getImageData(0, 0, width, height);
  repeatEdges(imageData, x, y, x + part.to.width, y + part.to.height);
  const radius = Math.min(MAX_BLUR_RADIUS_PX, Math.max(1, Math.round(radiusWorkingPx)));
  // Konva's filter reads only `this.blurRadius()`; the radius stays an integer within its limit.
  (Blur as FilterFunction).call({ blurRadius: () => radius } as never, imageData);
  context.putImageData(imageData, 0, 0);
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
 *
 * The blur is the slow part of a draw without the browser filter. So the editor layer uses the last
 * blur again (after a pan or zoom at its new place) while the glass is the same and no change below it
 * touches its backdrop (`ViewLayer.hasChangeBelow`). A new blur is itself a change for the glasses
 * above it. Other layers (export, thumbnail) blur in each draw.
 */
export class BackdropBlur {
  /** Working canvas with the blurred backdrop; created on the first capture. */
  private canvas: HTMLCanvasElement | null = null;
  /**
   * Last capture: the canvas it was read from, its area there (device px; not whole px for a kept
   * blur) and the scale.
   */
  private captured: { source: unknown; area: Rect; scale: number } | null = null;
  /** What `canvas` holds; `null` if it must not be used again. */
  private kept: KeptBlur | null = null;
  /** Mask canvas of `drawMasked` (visible part of the capture area); created on its first use. */
  private mask: SceneCanvas | null = null;

  /**
   * Reads and blurs the backdrop under `local` (a rect in the local coordinates of `node`, the
   * node whose `sceneFunc` calls this) by `blurMm` world mm. `page` is the page in world mm (the
   * layer coordinates): only pixels inside it are used (see `blurBackdrop`). Reads the axis-aligned
   * device bounding box of `local` (a rotated rect too) plus the blur radius, cut to the canvas plus
   * the radius. Draws nothing. A capture that is not possible (no layer, empty area) is dropped.
   * Takes the kept blur in place of a new one if it is still correct.
   */
  capture(context: Context, node: KonvaNode, local: Rect, page: Rect, blurMm: number): void {
    this.captured = null;
    const layer = node.getLayer();
    const native = context._context;
    if (!layer || !(blurMm > 0)) {
      this.kept = null;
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
    const pxPerMm = Math.sqrt(Math.abs(wa * wd - wb * wc));
    const radiusPx = blurMm * pxPerMm;
    if (!(radiusPx > 0) || !Number.isFinite(radiusPx)) {
      this.kept = null;
      return;
    }
    const nodeToWorld = node.getAbsoluteTransform(layer);
    const glass = [...nodeToWorld.getMatrix(), ...rectValues(local), ...rectValues(page), blurMm];
    const glassBox = worldBox(nodeToWorld, local);
    const tracked = layer instanceof ViewLayer ? layer : null;
    if (tracked) {
      const reach = BLUR_REACH * blurMm + REGION_MARGIN_PX / pxPerMm;
      const region = expand(glassBox, reach);
      tracked.glassRegions.push(region);
      // Also if the glass is not visible now: the blur must not be used again later.
      if (tracked.hasChangeBelow(node, region)) {
        this.kept = null;
      }
    } else {
      this.kept = null;
    }
    if (this.kept && !sameValues(this.kept.glass, glass)) {
      this.kept = null;
    }
    const { width, height } = native.canvas;
    const view = [...worldToDevice.getMatrix(), width, height];
    const bitmap: PixelRect = { x: 0, y: 0, width, height };
    const pad = Math.ceil(radiusPx);
    const box = outerBox(nodeToDevice, local);
    const pageBox = innerBox(worldToDevice, page);
    const area = intersect(expand(box, pad), expand(bitmap, pad));
    const clamp = intersect(pageBox, bitmap);
    if (!area || !clamp) {
      // Not visible now; the kept blur stays for the time when the view shows the node again.
      return;
    }
    const { kept } = this;
    if (kept && sameValues(kept.view, view)) {
      this.captured = { source: native.canvas, area: kept.area, scale: kept.scale };
      return;
    }
    if (
      kept?.complete &&
      kept.radius >= MIN_KEPT_RADIUS_RATIO * radiusPx * workingScale(radiusPx)
    ) {
      this.captured = { source: native.canvas, ...movedBlur(kept, worldToDevice) };
      return;
    }
    if (tracked && !tracked.allowsNewBlurs) {
      tracked.blurMissing = true;
      return;
    }
    // After a view change only, the glass looks the same: no change for the glasses above.
    if (tracked && !kept) {
      tracked.addDrawnChange(node, glassBox);
    }
    this.kept = null;
    this.canvas ??= document.createElement('canvas');
    const scale = blurBackdrop(native.canvas, area, clamp, radiusPx, this.canvas);
    if (scale !== null) {
      this.captured = { source: native.canvas, area, scale };
      // The second condition: beside the page the glass needs no backdrop, but `area` must cover it.
      const needed = intersect(expand(box, pad), pageBox);
      const complete = needed !== null && contains(bitmap, needed) && contains(area, box);
      this.kept = { glass, view, complete, area, scale, radius: radiusPx * scale, worldToDevice };
    }
  }

  /** Call it when the glass is switched off: changes below it are then not noticed any more. */
  forget(): void {
    this.kept = null;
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
   * colour; its alpha is the strength of the glass) into a canvas that has the current transform of
   * `context` (so the shape lines up exactly with what the node draws next, e.g. the same text). That
   * canvas is the visible part of the capture area in whole device px: the area of a kept blur can be
   * much larger than the bitmap after zooming in. The blurred backdrop is kept only inside the shape
   * (`source-in`, anti-aliased edges included). Forgets the capture, like `draw`.
   */
  drawMasked(context: Context, drawMask: (mask: SceneCanvas) => void): void {
    const captured = this.captured;
    this.captured = null;
    const native = context._context;
    if (!captured || !this.canvas || captured.source !== native.canvas) {
      return;
    }
    const { area, scale } = captured;
    const { width, height } = native.canvas;
    const visible = intersect(area, { x: 0, y: 0, width, height });
    if (!visible) {
      return;
    }
    const part = roundOut(visible);
    const { a, b, c, d, e, f } = native.getTransform();
    // Pixel ratio 1: the mask canvas is in device px, like the capture area.
    this.mask ??= new SceneCanvas({ width: 0, height: 0, pixelRatio: 1 });
    const mask = this.mask;
    if (mask.width !== part.width || mask.height !== part.height) {
      mask.setSize(part.width, part.height);
    }
    const maskContext = mask.getContext()._context;
    maskContext.save();
    maskContext.setTransform(1, 0, 0, 1, 0, 0);
    maskContext.clearRect(0, 0, part.width, part.height);
    // The transform of the node, moved so the visible part starts at 0,0.
    maskContext.setTransform(a, b, c, d, e - part.x, f - part.y);
    drawMask(mask);
    maskContext.setTransform(1, 0, 0, 1, 0, 0);
    maskContext.globalCompositeOperation = 'source-in';
    maskContext.imageSmoothingEnabled = true;
    maskContext.drawImage(
      this.canvas,
      area.x - part.x,
      area.y - part.y,
      this.canvas.width / scale,
      this.canvas.height / scale,
    );
    maskContext.restore();
    native.save();
    // Device px: the clip set before stays (a clip is kept in device space).
    native.setTransform(1, 0, 0, 1, 0, 0);
    native.drawImage(mask._canvas, part.x, part.y);
    native.restore();
  }
}

/** Area (device px) and scale of a kept blur with the current world to device transform. */
function movedBlur(kept: KeptBlur, worldToDevice: Transform): { area: Rect; scale: number } {
  // The view has only a zoom and an offset, so the area stays axis-aligned.
  const change = worldToDevice.copy().multiply(kept.worldToDevice.copy().invert());
  const [zoom] = change.getMatrix();
  const { x, y } = change.point(kept.area);
  return {
    area: { x, y, width: kept.area.width * zoom, height: kept.area.height * zoom },
    scale: kept.scale / zoom,
  };
}

function sameValues(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function rectValues({ x, y, width, height }: Rect): number[] {
  return [x, y, width, height];
}

/** Axis-aligned bounding box (world mm) of `rect` mapped by `matrix`. */
function worldBox(matrix: Transform, rect: Rect): Rect {
  const { minX, minY, maxX, maxY } = mappedBox(matrix, rect);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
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

/** The smallest rect in whole px that contains `rect`. */
function roundOut(rect: Rect): PixelRect {
  const x = Math.floor(rect.x);
  const y = Math.floor(rect.y);
  return {
    x,
    y,
    width: Math.ceil(rect.x + rect.width) - x,
    height: Math.ceil(rect.y + rect.height) - y,
  };
}

/** True if `inner` is completely inside `outer`. */
function contains(outer: PixelRect, inner: PixelRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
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
