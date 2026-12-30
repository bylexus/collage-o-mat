// Gestures with 2 fingers on the editor stage. Plain class without Angular; owned by `CollageRenderer`.
import type Konva from 'konva/lib/Core';
import { pointInElement } from './pointer';
import type { PressGestureTracker } from './press-gesture';
import type { Point } from './viewport';

/**
 * Movement (screen px) after which the type of a gesture is decided. Larger: safer decision, but the
 * view reacts later.
 */
const DECISION_THRESHOLD_PX = 10;
/** Smallest finger distance (px) used in calculations (two fingers can report the same point). */
const MIN_FINGER_DISTANCE_PX = 1;

/** Movement of the two fingers from one step to the next. */
export interface FingerStep {
  /** Movement of the finger centre (px). */
  move: Point;
  /** New finger distance / old finger distance. */
  factor: number;
  /** Turn of the fingers (degrees, clockwise). */
  turnDeg: number;
  /** The finger centre after the step (container px). */
  centre: Point;
}

/** A gesture that changes an element and not the view. */
export interface ElementGesture {
  /** One step; the first one comes after the decision for this gesture. */
  step(step: FingerStep): void;
  /**
   * Once at the end, also if there was no step: a finger is up (`commit`), or the browser
   * cancelled the touch (the element must be restored).
   */
  end(commit: boolean): void;
}

export interface TouchGesturesOptions {
  /** Marks the press as a gesture, so that a following click is ignored. */
  gestures: PressGestureTracker;
  /**
   * The second finger is down: cancel what these pointers do outside Konva (view pan, crop pan).
   * Konva has already ended its drags and transforms (see `TouchGestures.cancelling`).
   */
  onCancelPress: (pointerIds: readonly number[]) => void;
  /** One step of a gesture that moves and zooms the view. */
  onViewChange: (step: FingerStep) => void;
  /** What a turn changes if the gesture starts with this finger centre; `null`: no effect. */
  twistAt: (centre: Point) => ElementGesture | null;
  /**
   * What a pinch changes in place of the view if the gesture starts with this finger centre; a
   * movement then only moves the view. `null`: both move and zoom the view.
   */
  pinchAt: (centre: Point) => ElementGesture | null;
}

/** Position of two fingers to each other (container px). */
interface FingerPair {
  centre: Point;
  distance: number;
  /** Direction from the first to the second finger (radians). */
  angle: number;
}

/** The type of a gesture: the movement of the fingers that was the largest one. */
type GestureType = 'move' | 'pinch' | 'twist';

/** A gesture from the second finger down until all fingers are up. */
interface TouchGesture {
  /** Pointer ids of the two fingers. */
  ids: readonly [number, number];
  /** `waiting`: not decided yet; `ended`: a finger is up, the others do nothing. */
  state: 'waiting' | GestureType | 'ended';
  /** The fingers at the start (`waiting`) or at the last step. */
  last: FingerPair;
  /** What a turn and a pinch change (see `TouchGesturesOptions`). */
  twist: ElementGesture | null;
  pinch: ElementGesture | null;
}

/**
 * Detects gestures with 2 fingers that start on the canvas. Only touch pointers count; mouse, pen and
 * trackpad are never handled here.
 *
 * - The second finger cancels what the first one does (element drag, handle, helper line, view pan,
 *   crop pan) without a commit. Konva does not get the press of the second and each further finger.
 * - After `DECISION_THRESHOLD_PX` the largest movement decides (see `decide`): the view moves and
 *   zooms, or the fingers turn (`twistAt`). The decision stays until the end. Where a pinch is for an
 *   element (`pinchAt`), it changes only the element, and a movement only moves the view.
 * - The gesture ends when one of the two fingers is up. All fingers on the canvas are then ignored
 *   until the last one is up. A third finger is always ignored.
 *
 * Create it before the other classes that listen on the container: their listeners must not get the
 * suppressed events.
 */
export class TouchGestures {
  /** Position (container px) of each finger that went down on the canvas, by pointer id. */
  private readonly fingers = new Map<number, Point>();
  /** The touches Konva knows; their identifiers are not the pointer ids. */
  private konvaTouches: Touch[] = [];
  private gesture: TouchGesture | null = null;
  /** `pointerType` of the last press; its `touchstart` comes after the `pointerdown`. */
  private pressType = '';
  private cancellingTouches = false;

  constructor(
    private readonly stage: Konva.Stage,
    private readonly options: TouchGesturesOptions,
  ) {
    // Capture phase on the container: before the Konva listeners on the stage content.
    this.container.addEventListener('pointerdown', this.onPointerDown, true);
    this.container.addEventListener('touchstart', this.onTouchStart, {
      capture: true,
      passive: false,
    });
  }

  /**
   * True while Konva ends the drags and transforms of a cancelled press: the `dragend` and
   * `transformend` handlers must restore the element and not commit it.
   */
  get cancelling(): boolean {
    return this.cancellingTouches;
  }

  destroy(): void {
    this.container.removeEventListener('pointerdown', this.onPointerDown, true);
    this.container.removeEventListener('touchstart', this.onTouchStart, true);
    this.reset();
  }

  private get container(): HTMLDivElement {
    return this.stage.container();
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.pressType = event.pointerType;
    if (event.pointerType !== 'touch') {
      return;
    }
    if (this.fingers.size === 0) {
      // On the window: a finger can leave the canvas.
      window.addEventListener('pointermove', this.onPointerMove);
      window.addEventListener('pointerup', this.onPointerEnd);
      window.addEventListener('pointercancel', this.onPointerEnd);
      window.addEventListener('touchmove', this.onTouchMove);
    }
    this.fingers.set(event.pointerId, pointInElement(this.container, event));
    if (this.fingers.size > 1) {
      event.stopImmediatePropagation();
      if (!this.gesture) {
        this.start();
      }
    }
  };

  /** Keeps the touch of the second and each further finger from Konva (no drag, no tap). */
  private readonly onTouchStart = (event: TouchEvent): void => {
    if (this.pressType !== 'touch') {
      return;
    }
    if (this.gesture && event.touches.length === 1) {
      // The browser did not report the end of an earlier finger.
      this.finish(false);
      this.reset();
    }
    if (this.gesture) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else {
      this.konvaTouches.push(...event.changedTouches);
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.fingers.has(event.pointerId)) {
      this.fingers.set(event.pointerId, pointInElement(this.container, event));
    }
  };

  /**
   * One step of the gesture. `pointermove` comes for one finger at a time, and a parallel movement
   * would look like a turn after the first of them. `touchmove` comes after those of all fingers.
   */
  private readonly onTouchMove = (): void => {
    const gesture = this.gesture;
    if (!gesture || gesture.state === 'ended') {
      return;
    }
    const pair = this.pairOf(gesture.ids);
    if (!pair) {
      return;
    }
    if (gesture.state === 'waiting') {
      const decision = decide(gesture.last, pair);
      if (decision) {
        // The movement until now has no effect, so nothing jumps.
        gesture.state = decision;
        gesture.last = pair;
      }
      return;
    }
    const step = stepBetween(gesture.last, pair);
    gesture.last = pair;
    const element = elementGestureOf(gesture);
    if (element) {
      element.step(step);
    } else if (gesture.state !== 'twist') {
      this.options.onViewChange(gesture.pinch ? { ...step, factor: 1 } : step);
    }
  };

  private readonly onPointerEnd = (event: PointerEvent): void => {
    if (!this.fingers.delete(event.pointerId)) {
      return;
    }
    if (this.gesture?.ids.includes(event.pointerId)) {
      this.finish(event.type === 'pointerup');
    }
    if (this.fingers.size === 0) {
      this.reset();
    }
  };

  /** Ends the running gesture; the fingers that are still down do nothing. */
  private finish(commit: boolean): void {
    const gesture = this.gesture;
    if (!gesture) {
      return;
    }
    const element = elementGestureOf(gesture);
    gesture.state = 'ended';
    element?.end(commit);
  }

  /** Two fingers are down: starts a gesture in place of the running press. */
  private start(): void {
    const [first, second] = [...this.fingers.keys()];
    const ids = [first, second] as const;
    const pair = this.pairOf(ids);
    if (!pair) {
      return;
    }
    this.options.gestures.markGesture();
    this.cancelKonvaTouches();
    this.options.onCancelPress(ids);
    // After the cancel: the elements are back at their places.
    const twist = this.options.twistAt(pair.centre);
    const pinch = this.options.pinchAt(pair.centre);
    this.gesture = { ids, state: 'waiting', last: pair, twist, pinch };
  }

  /**
   * Tells Konva that the browser cancelled its touches: it ends drags (also those that wait for the
   * first movement) and transforms and forgets the tap. A plain event with the fields Konva reads,
   * because not all browsers can construct a `TouchEvent`.
   */
  private cancelKonvaTouches(): void {
    const changedTouches = this.konvaTouches;
    if (changedTouches.length === 0) {
      return;
    }
    this.konvaTouches = [];
    const event = new Event('touchcancel', { bubbles: true });
    this.cancellingTouches = true;
    try {
      this.stage.getContent().dispatchEvent(Object.assign(event, { touches: [], changedTouches }));
    } finally {
      this.cancellingTouches = false;
    }
  }

  /** Forgets all fingers and stops listening until the next one. */
  private reset(): void {
    this.fingers.clear();
    this.konvaTouches = [];
    this.gesture = null;
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerEnd);
    window.removeEventListener('pointercancel', this.onPointerEnd);
    window.removeEventListener('touchmove', this.onTouchMove);
  }

  private pairOf([firstId, secondId]: readonly [number, number]): FingerPair | null {
    const first = this.fingers.get(firstId);
    const second = this.fingers.get(secondId);
    if (!first || !second) {
      return null;
    }
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    return {
      centre: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
      distance: Math.max(MIN_FINGER_DISTANCE_PX, Math.hypot(dx, dy)),
      angle: Math.atan2(dy, dx),
    };
  }
}

/** The element gesture that runs, or `null` (not decided, for the view, without effect or ended). */
function elementGestureOf({ state, twist, pinch }: TouchGesture): ElementGesture | null {
  switch (state) {
    case 'twist':
      return twist;
    case 'pinch':
      return pinch;
    default:
      return null;
  }
}

/**
 * The type of a gesture from its start to now, or `null` below `DECISION_THRESHOLD_PX`. Compares px:
 * movement of the centre, change of the finger distance and arc length of the turn; the largest one
 * wins. If one finger stands still and the other moves by `s`, the centre moves by only
 * `s / 2`: around the still finger is a turn (`s`), away from it is a pinch (`s`).
 */
function decide(start: FingerPair, now: FingerPair): GestureType | null {
  const move = Math.hypot(now.centre.x - start.centre.x, now.centre.y - start.centre.y);
  const pinch = Math.abs(now.distance - start.distance);
  const twist = Math.abs(angleBetween(start.angle, now.angle)) * start.distance;
  if (Math.max(move, pinch, twist) < DECISION_THRESHOLD_PX) {
    return null;
  }
  if (twist > Math.max(move, pinch)) {
    return 'twist';
  }
  return pinch > move ? 'pinch' : 'move';
}

function stepBetween(from: FingerPair, to: FingerPair): FingerStep {
  return {
    move: { x: to.centre.x - from.centre.x, y: to.centre.y - from.centre.y },
    factor: to.distance / from.distance,
    turnDeg: (angleBetween(from.angle, to.angle) * 180) / Math.PI,
    centre: to.centre,
  };
}

/** The turn from one direction to another, the short way round (radians, -π to π). */
function angleBetween(from: number, to: number): number {
  const turn = to - from;
  return Math.atan2(Math.sin(turn), Math.cos(turn));
}
