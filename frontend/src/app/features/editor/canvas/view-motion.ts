// Fast pan and zoom of the editor stage. Plain class without Angular; owned by `CollageRenderer`.
import type Konva from 'konva/lib/Core';
import type { ViewLayer } from './view-layer';
import { viewChange, ViewTransform } from './viewport';

/** Konva event namespace of the listeners on the layer. */
const EVENT_NAMESPACE = '.viewMotion';
/** The view is drawn sharp this long after the last step of a movement (ms). */
const SETTLE_DELAY_MS = 150;
/** DOM events of a press; Konva looks for the element below the pointer in each of them. */
const PRESS_EVENTS = ['pointerdown', 'mousedown', 'touchstart'] as const;

/**
 * Moves the bitmap of the layer during a pan or zoom, because a full draw in each step is too slow
 * for a collage with many shadows and blurred elements.
 *
 * - A step (`step`) holds back the draws it requests and puts a CSS transform on the layer canvas.
 *   The bitmap is not sharp during a zoom, and the hit canvas (click detection) is out of date.
 *   Parts of the stage that the bitmap does not cover stay empty: a draw in the middle of the
 *   movement would stop it for the time of the draw (1 to 2 s on a tablet).
 * - `SETTLE_DELAY_MS` after the last step, the layer is drawn completely.
 * - A draw with another cause (element drag, loaded image, resize) is not held back. Each draw shows
 *   the current view, so it removes the CSS transform.
 * - A press draws first if a draw is held back: the hit canvas must fit the visible view.
 *
 * Create it before the other classes that listen on the container: their press listeners can already
 * look for the element below the pointer.
 */
export class ViewMotion {
  /** The view the bitmap was drawn with. */
  private drawnView: ViewTransform;
  /** Runs while a complete draw is held back. */
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly stage: Konva.Stage,
    private readonly layer: ViewLayer,
  ) {
    this.drawnView = viewOf(stage);
    this.canvas.style.transformOrigin = '0 0';
    layer.on(`beforeDraw${EVENT_NAMESPACE}`, () => this.onBeforeDraw());
    // Capture phase on the container: before the Konva listeners on the stage content.
    for (const type of PRESS_EVENTS) {
      stage.container().addEventListener(type, this.onPress, { capture: true, passive: true });
    }
  }

  /** One step of a continuous movement; `change` sets the new view and all that follows it. */
  step(change: () => void): void {
    this.layer.holdsDraws = true;
    try {
      change();
    } finally {
      this.layer.holdsDraws = false;
    }
    this.moveBitmap();
    this.restartSettleTimer();
  }

  /** Stops the timer and the listeners; call it before the stage is destroyed. */
  destroy(): void {
    this.cancelSettleTimer();
    this.layer.off(EVENT_NAMESPACE);
    for (const type of PRESS_EVENTS) {
      this.stage.container().removeEventListener(type, this.onPress, true);
    }
  }

  private get canvas(): HTMLCanvasElement {
    return this.layer.getNativeCanvasElement();
  }

  /** Shows the current view with the drawn bitmap. */
  private moveBitmap(): void {
    const { x, y, scale } = viewChange(this.drawnView, viewOf(this.stage));
    this.canvas.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  /** The draw follows in the same task, so nothing jumps when the transform is removed. */
  private onBeforeDraw(): void {
    this.cancelSettleTimer();
    this.drawnView = viewOf(this.stage);
    this.canvas.style.transform = '';
  }

  private readonly onPress = (): void => {
    if (this.settleTimer !== null) {
      this.layer.drawView();
    }
  };

  private restartSettleTimer(): void {
    this.cancelSettleTimer();
    this.settleTimer = setTimeout(() => this.layer.drawView(), SETTLE_DELAY_MS);
  }

  private cancelSettleTimer(): void {
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
  }
}

/** The view transform of a stage. */
export function viewOf(stage: Konva.Stage): ViewTransform {
  return { scale: stage.scaleX(), x: stage.x(), y: stage.y() };
}
