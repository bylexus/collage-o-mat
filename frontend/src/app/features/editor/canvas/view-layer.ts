// Konva layer of the editor that knows what has changed since its last draw. Plain class without
// Angular; owned by `CollageRenderer`.
import type { SceneCanvas } from 'konva/lib/Canvas';
import Konva from 'konva/lib/Core';
import type { Node as KonvaNode } from 'konva/lib/Node';
import type { Rect } from '../geometry/rect';
import { rectsOverlap } from './viewport';

/** An element (or a node in it) that looks different inside `area` (world mm). */
interface ChangedArea {
  node: KonvaNode;
  area: Rect;
}

/** What has changed on the page from one draw to the next. */
class PageChanges {
  /** True: the change is not known, so each part of the page can be different. */
  everything = false;
  areas: ChangedArea[] = [];

  get none(): boolean {
    return !this.everything && this.areas.length === 0;
  }

  /** True if something below the element of `node` can look different inside `region`. */
  touch(node: KonvaNode, region: Rect): boolean {
    const index = stackIndex(node);
    return (
      this.everything ||
      this.areas.some(
        (change) => stackIndex(change.node) < index && rectsOverlap(change.area, region),
      )
    );
  }
}

/** Draws the steps of a gesture in place of the layer (see `ElementMotion`). */
export interface StepPainter {
  drawStep(canvas: SceneCanvas): void;
}

/**
 * Layer that knows which areas of the page have changed since the last draw, so that blurred
 * backdrops that are still correct can be used again (see `BackdropBlur`).
 *
 * Konva requests a draw for each attribute change and does not tell the cause. So each request, and
 * each direct `draw()`, counts as "everything has changed", except inside `withoutContentChange`.
 * The code that uses it reports the changed areas itself (`markChanged`). A cause that nobody thought
 * of thus gives new blurs, and never an old blur on the screen.
 *
 * With a `stepPainter`, requests do not count: they come from the gesture, and the painter knows what
 * it changes. All other changes during the gesture must be reported.
 */
export class ViewLayer extends Konva.Layer {
  /** True: `batchDraw` does nothing. A draw that was requested before still comes. */
  holdsDraws = false;
  /** Set during the gesture of an element: draws the layer. The hit canvas is then not drawn. */
  stepPainter: StepPainter | null = null;
  /** Backdrop regions (world mm) of the glasses drawn since the start of the draw (or a reset). */
  glassRegions: Rect[] = [];
  /** False: a glass without a valid kept blur draws nothing and sets `blurMissing`. */
  allowsNewBlurs = true;
  blurMissing = false;

  /** Changes for the next draw. */
  private pending = new PageChanges();
  /** Changes the running draw shows. Outside a draw all is unknown. */
  private current = unknownChanges();
  /** Requests are not a change of the content (see `withoutContentChange`). */
  private ignoresRequests = false;
  /** A draw was requested (and not held back) that has not come yet. */
  private drawRequested = false;
  private drawsView = false;

  /** True if the running draw shows a change that was reported or is not known. */
  get showsChanges(): boolean {
    return !this.current.none;
  }

  /** Runs `change`; the draws requested in it do not count as a change of the content. */
  withoutContentChange(change: () => void): void {
    const previous = this.ignoresRequests;
    this.ignoresRequests = true;
    try {
      change();
    } finally {
      this.ignoresRequests = previous;
    }
  }

  /** Requests a draw that is no change of the content. */
  requestDraw(): void {
    this.withoutContentChange(() => this.batchDraw());
  }

  /** The element looks different inside `area` (world mm) at the next draw. */
  markChanged(element: KonvaNode, area: Rect): void {
    this.pending.areas.push({ node: element, area });
  }

  /** All of the page can look different at the next draw. */
  markAllChanged(): void {
    this.pending.everything = true;
  }

  override batchDraw(): this {
    if (this.holdsDraws) {
      return this;
    }
    if (!this.ignoresRequests && !this.stepPainter) {
      this.markAllChanged();
    }
    this.drawRequested = true;
    return super.batchDraw();
  }

  /**
   * Draws at once. During a gesture, only requested draws are done: Konva also draws directly at the
   * end of a drag, but the complete draw after the gesture follows anyway.
   */
  override draw(): this {
    // Konva resets `_waitingForDraw` before it does a requested draw.
    const requested = this.drawsView || (this.drawRequested && !this._waitingForDraw);
    if (this.stepPainter && !requested) {
      return this;
    }
    if (!requested) {
      this.markAllChanged();
    }
    // Before the draw: a request or change that comes during the draw is for the next one.
    this.drawRequested = this._waitingForDraw;
    this.current = this.pending;
    this.pending = new PageChanges();
    this.glassRegions = [];
    try {
      return super.draw();
    } finally {
      this.current = unknownChanges();
    }
  }

  /** Draws at once after a view change whose draw requests were held back. */
  drawView(): void {
    this.drawsView = true;
    try {
      this.draw();
    } finally {
      this.drawsView = false;
    }
  }

  /** True if the running draw shows a change below the element of `node` inside `region`. */
  hasChangeBelow(node: KonvaNode, region: Rect): boolean {
    return this.current.touch(node, region);
  }

  /** Reports a change in the middle of the running draw (e.g. a new blur) for what is above. */
  addDrawnChange(node: KonvaNode, area: Rect): void {
    this.current.areas.push({ node, area });
  }

  /** Runs a part of the running draw; the changes that it adds do not count for the rest. */
  withoutDrawnChanges(drawPart: () => void): void {
    const { areas } = this.current;
    this.current.areas = [...areas];
    drawPart();
    this.current.areas = areas;
  }

  override drawHit(...args: Parameters<Konva.Layer['drawHit']>): this {
    return this.stepPainter ? this : super.drawHit(...args);
  }

  override _drawChildNodes(drawMethod: string, canvas: SceneCanvas, top?: KonvaNode): void {
    if (this.stepPainter && drawMethod === 'drawScene' && canvas === this.getCanvas()) {
      this.stepPainter.drawStep(canvas);
    } else {
      super._drawChildNodes(drawMethod, canvas, top);
    }
  }
}

function unknownChanges(): PageChanges {
  const changes = new PageChanges();
  changes.everything = true;
  return changes;
}

/** Position in the stacking order of the child of the layer that contains `node` (or is it). */
function stackIndex(node: KonvaNode): number {
  let child = node;
  while (child.parent && !(child.parent instanceof ViewLayer)) {
    child = child.parent;
  }
  return child.index;
}
