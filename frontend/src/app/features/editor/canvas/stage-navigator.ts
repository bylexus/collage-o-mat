// Pan and zoom of the editor stage. Plain class without Angular; owned by `CollageRenderer`.
import type Konva from 'konva/lib/Core';
import type { KonvaEventObject } from 'konva/lib/Node';
import type { Point, Rect } from '../geometry/rect';
import { primaryModifierKey } from '../shortcuts';
import {
  pointInElement,
  centreOf,
  fitRect,
  keepCentre,
  panBy,
  Size,
  ViewTransform,
  wheelZoomFactor,
  zoomBy,
  zoomOfScale,
} from './viewport';
import type { PressGestureTracker } from './press-gesture';
import { viewOf } from './view-motion';
import type { ViewMotion } from './view-motion';

/** Konva event namespace of the navigator listeners. */
const EVENT_NAMESPACE = '.navigator';
/** Free space around the content after "zoom to fit", in screen px. */
const FIT_MARGIN_PX = 24;
/** Zoom factor of one zoom button step. */
const ZOOM_BUTTON_STEP = 1.25;
/** Pointer movement (screen px) after which a press becomes a pan. */
const PAN_THRESHOLD_PX = 4;
/** `MouseEvent.button` of the primary (left) button. */
const PRIMARY_BUTTON = 0;
/** Px per line for wheel events in line mode (Firefox with some mouse drivers). */
const WHEEL_LINE_HEIGHT_PX = 16;

const CURSOR_DEFAULT = '';
const CURSOR_GRAB = 'grab';
const CURSOR_GRABBING = 'grabbing';

interface StageNavigatorOptions {
  /** Marks a press that became a pan, so that the following click is ignored. */
  gestures: PressGestureTracker;
  /** Shows the steps of a continuous pan or zoom without a full draw. */
  motion: ViewMotion;
  /** Bounds (world mm) that "zoom to fit" shows; `null` while there is nothing to show. */
  contentBounds: () => Rect | null;
  /** Called with the zoom (1 = real size) after each view change. */
  onZoomChange: (zoom: number) => void;
  /**
   * Gets plain (vertical) wheel events first, with the pointer in container px and the vertical
   * delta in px; returns true if it handled the event (no view pan then). Used by crop mode.
   */
  interceptWheel?: (pointer: Point, deltaYPx: number) => boolean;
  /**
   * Cursor for the node below the pointer if the element has its own one (e.g. a helper line), else
   * `null`.
   */
  hoverCursor?: (target: Konva.Node) => string | null;
  /**
   * True if a press with the pan key held at this point (container px) belongs to the element there
   * (resize handles: the key gives the regular form) and does not pan.
   */
  ignoresPanKey?: (point: Point) => boolean;
}

/**
 * A press of the primary button that can become a pan (empty workspace, or pan key held). A touch
 * press never pans, but is tracked too: its movement must not end as a tap.
 */
interface PressGesture {
  pointerId: number;
  /** Client px of the press. */
  start: Point;
  /** Client px of the last applied movement. */
  last: Point;
  /** True for a finger: the press does not move the view. */
  touch: boolean;
  /** True once the pointer moved more than `PAN_THRESHOLD_PX`. */
  moved: boolean;
}

/**
 * Pan and zoom of a Konva stage; the stage scale (px per mm) and position are the view transform.
 *
 * - Wheel / trackpad scroll pans (Shift + wheel pans horizontally).
 * - Ctrl/Cmd + wheel and trackpad pinch zoom at the pointer.
 * - Plain wheel events go to `interceptWheel` first (crop mode zooms the crop over the frame).
 * - Dragging the empty workspace (page included, photos excluded) with mouse or pen pans; the cursor
 *   shows grab / grabbing. A press without movement stays a click (a movement is marked in
 *   `PressGestureTracker`).
 * - One finger never pans (a near miss of a small target must not move the view). Its movement is
 *   marked too, so a swipe over the empty workspace does not deselect.
 * - Dragging with the pan key held (Cmd on Apple platforms, else Ctrl) pans from everywhere, also over
 *   photos, texts and in crop mode, but not on the resize handles (`ignoresPanKey`). Konva does not get
 *   such a press, so it selects and moves nothing; without movement (and with a finger) it does
 *   nothing.
 * - Two fingers move and zoom the view (`moveAndZoom`, detected by `TouchGestures`).
 * - Zoom buttons zoom around the view centre.
 * - Wheel, trackpad, drag and two fingers are continuous movements (`ViewMotion`: drawn sharp after a
 *   pause); zoom buttons, "zoom to fit" and a resize draw the view at once.
 * - Resize: until the user moves the view (and again after each "zoom to fit") the content is
 *   fitted again; after a manual pan or zoom, the zoom stays and the view centre stays in place.
 */
export class StageNavigator {
  private press: PressGesture | null = null;
  /** True after the first successful "zoom to fit". */
  private fitted = false;
  /** True when the user panned or zoomed since the last "zoom to fit". */
  private navigated = false;
  /** The latest press with the pan key is one for the element below (see `ignoresPanKey`). */
  private panKeyIgnored = false;

  constructor(
    private readonly stage: Konva.Stage,
    private readonly options: StageNavigatorOptions,
  ) {
    this.container.addEventListener('wheel', this.onWheel, { passive: false });
    // Capture phase on the container: runs before the Konva listeners on the stage content. Konva
    // starts element drags and transforms on mousedown / touchstart, so these are kept from it too.
    this.container.addEventListener('pointerdown', this.onPanKeyPointerDown, true);
    this.container.addEventListener('mousedown', this.onPanKeyPress, true);
    this.container.addEventListener('touchstart', this.onPanKeyPress, true);
    stage.on(`pointerdown${EVENT_NAMESPACE}`, (event) => this.onPointerDown(event));
    stage.on(`pointermove${EVENT_NAMESPACE}`, (event) =>
      this.updateHoverCursor(event.target, isPanKeyHeld(event.evt)),
    );
    stage.on(`pointerleave${EVENT_NAMESPACE}`, () => this.updateHoverCursor(null));
  }

  /** Shows the content as large as possible. Returns false if there is nothing to fit. */
  zoomToFit(): boolean {
    const bounds = this.options.contentBounds();
    const size = this.stage.size();
    if (!bounds || size.width === 0 || size.height === 0) {
      return false;
    }
    this.apply(fitRect(bounds, size, FIT_MARGIN_PX));
    this.fitted = true;
    this.navigated = false;
    return true;
  }

  /** Zooms to fit if this has not been done yet (first content, stage was hidden). */
  fitOnce(): void {
    if (!this.fitted) {
      this.zoomToFit();
    }
  }

  /** Zooms in by one button step around the view centre. */
  zoomIn(): void {
    this.zoomAroundCentre(ZOOM_BUTTON_STEP);
  }

  /** Zooms out by one button step around the view centre. */
  zoomOut(): void {
    this.zoomAroundCentre(1 / ZOOM_BUTTON_STEP);
  }

  /** World point (mm) at the view centre; `null` while the stage has no size (no view yet). */
  viewCentre(): Point | null {
    const size = this.stage.size();
    if (size.width === 0 || size.height === 0) {
      return null;
    }
    const centre = centreOf(size);
    const { scale, x, y } = this.view();
    return { x: (centre.x - x) / scale, y: (centre.y - y) / scale };
  }

  /** Sets the stage size in px; see the class doc for how the view follows. */
  resize(size: Size): void {
    const previous = this.stage.size();
    this.stage.size(size);
    if (this.navigated) {
      this.apply(keepCentre(this.view(), previous, size));
    } else if (!this.zoomToFit()) {
      this.stage.batchDraw();
    }
  }

  /**
   * Sets the cursor of an element whose drag starts: a fast pointer can have left the element before.
   * Konva sends no `pointermove` during a drag, so the cursor stays until the drag ends.
   */
  setDragCursor(cursor: string): void {
    this.setCursor(cursor);
  }

  /**
   * One step of a gesture with 2 fingers: moves the view by `move` px and zooms by `factor` around
   * `anchor` (container px, the finger centre after the movement).
   */
  moveAndZoom(move: Point, factor: number, anchor: Point): void {
    this.moveView(zoomBy(panBy(this.view(), move.x, move.y), factor, anchor));
  }

  /** Ends the press or pan of one of these pointers; the view stays as it is. */
  cancelPress(pointerIds: readonly number[]): void {
    if (this.press && pointerIds.includes(this.press.pointerId)) {
      this.endPress(this.press);
    }
  }

  /** Removes the DOM listeners (the Konva listeners go with the stage). */
  destroy(): void {
    this.container.removeEventListener('wheel', this.onWheel);
    this.container.removeEventListener('pointerdown', this.onPanKeyPointerDown, true);
    this.container.removeEventListener('mousedown', this.onPanKeyPress, true);
    this.container.removeEventListener('touchstart', this.onPanKeyPress, true);
    this.stopTrackingPress();
  }

  private get container(): HTMLDivElement {
    return this.stage.container();
  }

  private view(): ViewTransform {
    return viewOf(this.stage);
  }

  private apply(view: ViewTransform): void {
    this.stage.scale({ x: view.scale, y: view.scale });
    this.stage.position({ x: view.x, y: view.y });
    this.stage.batchDraw();
    this.options.onZoomChange(zoomOfScale(view.scale));
  }

  /** A view change made by the user (pan, zoom); ends the "follow fit on resize" state. */
  private navigate(view: ViewTransform): void {
    this.navigated = true;
    this.apply(view);
  }

  /** One step of a continuous view change made by the user (wheel, drag, 2 fingers). */
  private moveView(view: ViewTransform): void {
    this.options.motion.step(() => this.navigate(view));
  }

  private zoomAroundCentre(factor: number): void {
    this.navigate(zoomBy(this.view(), factor, centreOf(this.stage.size())));
  }

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const size = this.stage.size();
    const dx = wheelDeltaPx(event.deltaX, event.deltaMode, size.width);
    const dy = wheelDeltaPx(event.deltaY, event.deltaMode, size.height);
    const pointer = pointInElement(this.container, event);
    if (event.ctrlKey || event.metaKey) {
      // Trackpad pinch arrives as a wheel event with `ctrlKey`.
      this.moveView(zoomBy(this.view(), wheelZoomFactor(dy), pointer));
    } else if (!event.shiftKey && this.options.interceptWheel?.(pointer, dy)) {
      return;
    } else if (event.shiftKey && dx === 0) {
      // Mouse wheel with Shift: browsers that do not swap the axes themselves.
      this.moveView(panBy(this.view(), -dy, 0));
    } else {
      this.moveView(panBy(this.view(), -dx, -dy));
    }
  };

  /** A press with the pan key held: pans, whatever is below the pointer. */
  private readonly onPanKeyPointerDown = (event: PointerEvent): void => {
    if (event.button === PRIMARY_BUTTON && isPanKeyHeld(event)) {
      this.panKeyIgnored =
        this.options.ignoresPanKey?.(pointInElement(this.container, event)) ?? false;
      if (this.panKeyIgnored) {
        return;
      }
      event.stopPropagation();
      this.startPress(event);
    }
  };

  /**
   * Keeps the mouse / touch event of a press with the pan key from Konva (no drag, no click). It comes
   * after the `pointerdown` of the same press.
   */
  private readonly onPanKeyPress = (event: MouseEvent | TouchEvent): void => {
    const primary = !('button' in event) || event.button === PRIMARY_BUTTON;
    if (primary && isPanKeyHeld(event) && !this.panKeyIgnored) {
      event.stopPropagation();
    }
  };

  private onPointerDown(event: KonvaEventObject<PointerEvent>): void {
    if (event.target === this.stage && event.evt.button === PRIMARY_BUTTON) {
      this.startPress(event.evt);
    }
  }

  /** Tracks a press that becomes a pan when the pointer moves; ignored while another one runs. */
  private startPress(event: PointerEvent): void {
    if (this.press) {
      return;
    }
    const point = clientPoint(event);
    this.press = {
      pointerId: event.pointerId,
      start: point,
      last: point,
      touch: event.pointerType === 'touch',
      moved: false,
    };
    // On the window: the pan goes on when the pointer leaves the canvas.
    window.addEventListener('pointermove', this.onPressMove);
    window.addEventListener('pointerup', this.onPressEnd);
    window.addEventListener('pointercancel', this.onPressEnd);
  }

  private readonly onPressMove = (event: PointerEvent): void => {
    const press = this.press;
    if (!press || event.pointerId !== press.pointerId) {
      return;
    }
    const point = clientPoint(event);
    if (!press.moved) {
      if (distance(press.start, point) < PAN_THRESHOLD_PX) {
        return;
      }
      press.moved = true;
      this.options.gestures.markGesture();
      if (!press.touch) {
        this.setCursor(CURSOR_GRABBING);
      }
    }
    if (press.touch) {
      return;
    }
    this.moveView(panBy(this.view(), point.x - press.last.x, point.y - press.last.y));
    press.last = point;
  };

  private readonly onPressEnd = (event: PointerEvent): void => {
    if (event.pointerId === this.press?.pointerId) {
      this.endPress(this.press);
    }
  };

  private endPress({ moved, touch }: PressGesture): void {
    this.stopTrackingPress();
    if (moved && !touch) {
      this.setCursor(CURSOR_GRAB);
    }
  }

  private stopTrackingPress(): void {
    this.press = null;
    window.removeEventListener('pointermove', this.onPressMove);
    window.removeEventListener('pointerup', this.onPressEnd);
    window.removeEventListener('pointercancel', this.onPressEnd);
  }

  /**
   * With the pan key held: grab cursor everywhere. Else the cursor of `hoverCursor` if there is one,
   * grab over the empty workspace, default over the other elements and outside. Kept while panning.
   */
  private updateHoverCursor(target: Konva.Node | null, panKeyHeld = false): void {
    if (this.press?.moved && !this.press.touch) {
      return;
    }
    const elementCursor = target && !panKeyHeld ? this.options.hoverCursor?.(target) : null;
    const grab = panKeyHeld || target === this.stage;
    this.setCursor(elementCursor ?? (grab ? CURSOR_GRAB : CURSOR_DEFAULT));
  }

  private setCursor(cursor: string): void {
    if (this.container.style.cursor !== cursor) {
      this.container.style.cursor = cursor;
    }
  }
}

/** Wheel delta in px; `pagePx` is the view length used for page mode. */
function wheelDeltaPx(delta: number, deltaMode: number, pagePx: number): number {
  switch (deltaMode) {
    case WheelEvent.DOM_DELTA_LINE:
      return delta * WHEEL_LINE_HEIGHT_PX;
    case WheelEvent.DOM_DELTA_PAGE:
      return delta * pagePx;
    default:
      return delta;
  }
}

/** True if the key that pans from everywhere is held: Cmd on Apple platforms, Ctrl on others. */
function isPanKeyHeld(event: MouseEvent | TouchEvent): boolean {
  return event[primaryModifierKey()];
}

function clientPoint(event: MouseEvent): Point {
  return { x: event.clientX, y: event.clientY };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}
