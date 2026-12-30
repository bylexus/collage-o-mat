// Fast drag, rotation and resize of one element. Plain class without Angular; owned by
// `CollageRenderer`.
import { SceneCanvas } from 'konva/lib/Canvas';
import type Konva from 'konva/lib/Core';
import type { Node as KonvaNode } from 'konva/lib/Node';
import type { Rect } from '../geometry/rect';
import { HAS_CANVAS_FILTER } from './backdrop-blur';
import type { StepPainter, ViewLayer } from './view-layer';
import { viewOf } from './view-motion';
import { rectsOverlap } from './viewport';
import { sameData } from '../../../shared/helpers';

/** The view of an element as the motion needs it. */
interface MovableView {
  readonly group: Konva.Group;
  /** The props that are drawn now. */
  readonly shownProps: unknown;
  /** Bounding box (world mm) of all that the element paints now. */
  visualBounds(): Rect;
}

/** The element that moves and what is known about the blurs above it. */
interface MotionState {
  view: MovableView;
  /** Its props before the gesture. */
  startProps: unknown;
  /** Where the element is or was when the blurs above it were made. */
  blurredAreas: Rect[];
  /** True if a step has changed the blurs above the element. */
  blursChanged: boolean;
}

/**
 * Draws the steps of a gesture that changes only one element. What is below and above it is drawn once
 * into two bitmaps; each step then draws only: bitmap, element, bitmap, overlays (helper lines,
 * handles). The bitmaps have the pixels of the layer canvas and are made again if the view or another
 * element changes. The complete draw, with the hit canvas, comes at the end of the gesture.
 *
 * Blurred elements (glasses) above the element:
 * - With the browser filter, each step is equal to a complete draw: while the element touches the
 *   backdrop of such a glass, all above it is drawn live, and only the touched glasses blur again.
 * - Without it, a blur is too slow for a step. These glasses keep their blur until the end.
 *
 * The bitmap above has a transparent background, so no glass can read its backdrop there: it shows
 * only kept blurs. If one is missing, all above the element is drawn live, which makes the blur.
 */
export class ElementMotion implements StepPainter {
  private state: MotionState | null = null;
  private below: HTMLCanvasElement | null = null;
  private above: SceneCanvas | null = null;
  private belowDrawn = false;
  private aboveDrawn = false;
  /** View and canvas size of the bitmaps. */
  private drawnView: readonly number[] = [];
  /** Backdrop regions of the glasses above the element; `null` if not known. */
  private glassesAbove: readonly Rect[] | null = null;

  /** @param overlays the children of the layer that are above all elements */
  constructor(
    private readonly layer: ViewLayer,
    private readonly overlays: ReadonlySet<KonvaNode>,
  ) {}

  /** True if a gesture of this view runs. */
  moves(view: MovableView): boolean {
    return this.state?.view === view;
  }

  /** The view whose gesture runs, or `null`. */
  get view(): MovableView | null {
    return this.state?.view ?? null;
  }

  /** A gesture starts; call it before the first change. No effect if it runs already. */
  begin(view: MovableView): void {
    if (this.moves(view)) {
      return;
    }
    this.end();
    this.state = {
      view,
      startProps: view.shownProps,
      blurredAreas: [view.visualBounds()],
      blursChanged: false,
    };
    this.layer.stepPainter = this;
  }

  /** The gesture has ended and the view shows its final (or its old) props: draws all. */
  end(): void {
    const state = this.state;
    if (!state) {
      return;
    }
    this.release();
    const { view, startProps, blurredAreas, blursChanged } = state;
    // Mostly a press without a movement, or a cancelled gesture: all blurs are still correct.
    const unchanged = !blursChanged && sameData(view.shownProps, startProps);
    if (!unchanged) {
      for (const area of [...blurredAreas, view.visualBounds()]) {
        this.layer.markChanged(view.group, area);
      }
    }
    this.layer.requestDraw();
  }

  /** Stops without a draw; call it before the stage is destroyed. */
  destroy(): void {
    this.release();
  }

  drawStep(canvas: SceneCanvas): void {
    const { state, layer } = this;
    const elements = layer.getChildren((node) => !this.overlays.has(node));
    const index = state ? elements.indexOf(state.view.group) : -1;
    if (!state || index < 0) {
      // The element was removed; its owner ends the motion.
      drawNodes(layer.getChildren(), canvas);
      return;
    }
    const view = this.currentView(canvas);
    if (layer.showsChanges || !sameData(view, this.drawnView)) {
      this.belowDrawn = false;
      this.aboveDrawn = false;
      this.glassesAbove = null;
      this.drawnView = view;
    }
    this.drawBelow(elements.slice(0, index), canvas);
    this.drawElement(state, canvas);
    this.drawAbove(state, elements.slice(index + 1), canvas);
    drawNodes(
      layer.getChildren((node) => this.overlays.has(node)),
      canvas,
    );
  }

  private currentView(canvas: SceneCanvas): readonly number[] {
    const { scale, x, y } = viewOf(this.layer.getStage());
    return [scale, x, y, canvas.width, canvas.height];
  }

  private drawBelow(nodes: readonly KonvaNode[], canvas: SceneCanvas): void {
    if (this.belowDrawn && this.below) {
      copyPixels(this.below, canvas._canvas, 'copy');
      return;
    }
    drawNodes(nodes, canvas);
    this.below ??= document.createElement('canvas');
    if (this.below.width !== canvas.width || this.below.height !== canvas.height) {
      this.below.width = canvas.width;
      this.below.height = canvas.height;
    }
    copyPixels(canvas._canvas, this.below, 'copy');
    this.belowDrawn = true;
  }

  /** The element, always live; reports its change to the glasses above if they can follow it. */
  private drawElement({ view, blurredAreas }: MotionState, canvas: SceneCanvas): void {
    if (!HAS_CANVAS_FILTER) {
      this.layer.withoutDrawnChanges(() => view.group.drawScene(canvas));
      return;
    }
    view.group.drawScene(canvas);
    for (const area of [...blurredAreas, view.visualBounds()]) {
      this.layer.addDrawnChange(view.group, area);
    }
  }

  private drawAbove(state: MotionState, nodes: readonly KonvaNode[], canvas: SceneCanvas): void {
    if (nodes.length === 0) {
      return;
    }
    const area = state.view.visualBounds();
    const touched =
      HAS_CANVAS_FILTER &&
      this.glassesAbove?.some((region) =>
        [...state.blurredAreas, area].some((moved) => rectsOverlap(region, moved)),
      );
    if (!touched && this.prepareAbove(nodes, canvas) && this.above) {
      copyPixels(this.above._canvas, canvas._canvas, 'source-over');
    } else {
      this.layer.glassRegions = [];
      drawNodes(nodes, canvas);
      this.glassesAbove = this.layer.glassRegions;
      state.blursChanged = true;
      if (!HAS_CANVAS_FILTER) {
        // Only the missing blurs show the element here; the others still show it at the old places.
        state.blurredAreas.push(area);
      }
    }
    if (HAS_CANVAS_FILTER) {
      state.blurredAreas = [area];
    }
  }

  /** Draws the bitmap above the element if needed. Returns false if a blur for it is missing. */
  private prepareAbove(nodes: readonly KonvaNode[], canvas: SceneCanvas): boolean {
    if (this.aboveDrawn) {
      return true;
    }
    const { layer } = this;
    this.above ??= new SceneCanvas({ width: 0, height: 0, pixelRatio: canvas.pixelRatio });
    // Also clears the canvas.
    this.above.setSize(layer.width(), layer.height());
    layer.glassRegions = [];
    layer.allowsNewBlurs = false;
    layer.blurMissing = false;
    try {
      for (const node of nodes) {
        node.drawScene(this.above);
        if (layer.blurMissing) {
          return false;
        }
      }
    } finally {
      layer.allowsNewBlurs = true;
    }
    this.glassesAbove = layer.glassRegions;
    this.aboveDrawn = true;
    return true;
  }

  /** Ends the step drawing and frees the memory of the bitmaps at once (it is limited on iOS). */
  private release(): void {
    this.state = null;
    this.layer.stepPainter = null;
    this.belowDrawn = false;
    this.aboveDrawn = false;
    this.glassesAbove = null;
    if (this.below) {
      this.below.width = 0;
      this.below.height = 0;
      this.below = null;
    }
    if (this.above) {
      this.above.setSize(0, 0);
      this.above = null;
    }
  }
}

function drawNodes(nodes: readonly KonvaNode[], canvas: SceneCanvas): void {
  for (const node of nodes) {
    node.drawScene(canvas);
  }
}

/** Draws a canvas onto another one of the same size, pixel by pixel. */
function copyPixels(
  source: HTMLCanvasElement,
  target: HTMLCanvasElement,
  operation: 'copy' | 'source-over',
): void {
  const context = target.getContext('2d');
  if (context) {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = operation;
    context.drawImage(source, 0, 0);
    context.restore();
  }
}
