// Crop mode of one photo: pan, zoom, rotate and mirror the image inside its frame. Plain class without Angular.
import Konva from 'konva/lib/Core';
import type { KonvaEventObject } from 'konva/lib/Node';
import { Image as KonvaImage } from 'konva/lib/shapes/Image';
import { Rect as KonvaRect } from 'konva/lib/shapes/Rect';
import { imageOrientation } from '../../../core/models/photo';
import type { ImageOrientation, NormalizedRect, PhotoProps } from '../../../core/models/photo';
import { joinRotation, splitRotation } from '../geometry/image-orientation';
import type { SplitRotation } from '../geometry/image-orientation';
import { clamp } from '../geometry/numbers';
import { cropZoom, panCrop, reorientCrop, zoomCrop } from '../geometry/transform';
import type { ImageSize } from '../geometry/transform';
import { SELECTION_COLOR, SELECTION_STROKE_PX } from './canvas-theme';
import { CropGrid } from './crop-grid';
import { bottomCentreOf } from './element-anchor';
import { imagePlacement } from './image-placement';
import type { PhotoView } from './photo-view';
import { pointInElement } from './pointer';
import type { PressGestureTracker } from './press-gesture';
import { sameCrop, sameGeometry, sameOrientation, ScenePhoto } from './scene';
import type { ElementGesture } from './touch-gestures';
import { Point, wheelZoomFactor } from './viewport';

/** Konva event namespace of the crop mode listeners on the photo group. */
const EVENT_NAMESPACE = '.cropMode';
/** Opacity of the full source image shown around the frame. */
const GHOST_OPACITY = 0.35;
/** Smallest crop zoom: the cover crop (largest crop with the frame aspect). */
export const CROP_MIN_ZOOM = 1;
/** Largest crop zoom (crop width = cover crop width / zoom). */
export const CROP_MAX_ZOOM = 5;
/** Largest fine rotation to both sides of the current quarter turn (degrees). */
export const CROP_MAX_FINE_ROTATION_DEG = 45;
/** Rotations are multiples of 1 / this value (0.1°), without float noise. */
const ROTATION_STEPS_PER_DEG = 10;
/** A relative zoom change below this is float noise (no change). */
const ZOOM_TOLERANCE = 1e-9;
/** A wheel zoom is committed this long after its last change (ms). */
const ZOOM_COMMIT_DELAY_MS = 300;
/** `MouseEvent.button` of the primary (left) button. */
const PRIMARY_BUTTON = 0;
const ESCAPE_KEY = 'Escape';
/** Normalized centre of the frame (zoom anchor of the slider). */
const FRAME_CENTRE: Readonly<Point> = { x: 0.5, y: 0.5 };
/** The photo as it was taken: not rotated, not mirrored. */
const DEFAULT_ORIENTATION: Readonly<ImageOrientation> = { rotationDeg: 0, mirrored: false };

/** Mirror direction as the user sees the photo: left-right or top-bottom along the frame axes. */
export type MirrorAxis = 'horizontal' | 'vertical';

/** What the crop mode controls (zoom, rotation) show. */
export interface CropModeState {
  photoId: number;
  /** Current zoom, `CROP_MIN_ZOOM`..`CROP_MAX_ZOOM`. */
  zoom: number;
  minZoom: number;
  maxZoom: number;
  /**
   * Fine rotation relative to the current quarter turn, in 0.1° steps,
   * -`CROP_MAX_FINE_ROTATION_DEG`..`CROP_MAX_FINE_ROTATION_DEG`.
   */
  rotationDeg: number;
  /** Container px: horizontal centre and bottom of the frame's bounding box (rotation included). */
  anchor: Point;
}

/** Events of the crop mode to its owner. */
export interface CropModeCallbacks {
  /** A committed change of the crop, rotation or mirror: the complete new props of the photo. */
  onCommit: (photoId: number, props: PhotoProps) => void;
  /** The zoom or rotation changed, or crop mode ended (`null`). */
  onStateChange: (state: CropModeState | null) => void;
}

/** The photo in crop mode. */
interface CropSession {
  view: PhotoView;
  image: ImageSize;
  /**
   * Props at the start or of the last commit; a scene with another frame, crop, rotation or mirror
   * ends crop mode.
   */
  props: PhotoProps;
  /** Crop, rotation and mirror shown now; ahead of `props` until they are committed. */
  shown: OrientedCrop;
  /**
   * The shown rotation as quarter turns and fine angle. Kept, not derived from the total angle:
   * that is ambiguous at ±45°.
   */
  turn: SplitRotation;
  /**
   * State after the last pan or zoom (or the start). Each rotation and mirror is calculated from it,
   * not from the shown crop: a crop that had to move away from the image edge at one angle is back
   * at the initial place at the initial angle (rotation gesture, 4 quarter turns).
   */
  base: OrientedCrop;
  /** True from the first `setRotation` until the next commit. */
  rotating: boolean;
}

/** A crop with the rotation and mirror it belongs to. */
interface OrientedCrop {
  crop: NormalizedRect;
  orientation: ImageOrientation;
}

/** The crop before a gesture, for its cancel. */
interface CropStart {
  startCrop: NormalizedRect;
  /** `CropSession.base` before the gesture. */
  startBase: OrientedCrop;
}

/** A drag inside the frame. */
interface PanGesture extends CropStart {
  pointerId: number;
  /** Frame-local mm of the press. */
  start: Point;
}

/**
 * Crop mode of one photo. The full source image is shown semi-transparent around the frame (lined
 * up with the frame content, rotation included) with a helper grid and an outline of the image area
 * on top. The outline has the corner radius of the image area (`PhotoView.imageAreaRadiusMm`); the
 * grid stays rectangular.
 *
 * The image area is where `PhotoView` draws the image (`PhotoView.imageLayout`): the frame, or the
 * inner area of a Polaroid border. With a Polaroid only the centred cover part of the stored crop is
 * drawn there; the ghost, the pan and the wheel zoom anchor use that placement, so the crop is
 * edited exactly as it is visible (the stored crop keeps the frame aspect).
 *
 * - Drag inside the frame pans the image; committed on release (or cancelled, see `cancelPan`).
 * - Wheel over the frame (see `handleWheel`) zooms the crop; committed `ZOOM_COMMIT_DELAY_MS`
 *   after the last change.
 * - A pinch with 2 fingers on the frame (see `pinchAt`) zooms the crop; committed at its end.
 * - `setZoom` (slider) zooms the crop live; `commitZoom` commits it (slider released).
 * - `setRotation` (slider) rotates the image live; `commitRotation` commits it.
 * - `turn`, `mirror` and `resetOrientation` are committed at once.
 * - Zoom, rotation and pan are separate commits (undo steps): the start of one commits a pending
 *   other one.
 * - `Esc` ends crop mode (pending changes are committed); the owner ends it for other reasons.
 *
 * The owner must call `sync` after each scene update: a changed frame, crop, rotation or
 * mirror of the photo (undo, re-arrange) or its removal ends crop mode and drops an uncommitted
 * change.
 */
export class CropMode {
  private readonly ghost = new Konva.Group({ listening: false, visible: false });
  private readonly ghostImage = new KonvaImage({
    image: undefined,
    opacity: GHOST_OPACITY,
    perfectDrawEnabled: false,
  });
  private readonly grid = new CropGrid();
  private readonly outline = new KonvaRect({
    stroke: SELECTION_COLOR,
    strokeWidth: SELECTION_STROKE_PX,
    strokeScaleEnabled: false,
    listening: false,
    visible: false,
  });
  private session: CropSession | null = null;
  private pan: PanGesture | null = null;
  /** The crop before the running pinch; `null` without one, or after a commit in the middle of it. */
  private pinchStart: CropStart | null = null;
  private commitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly layer: Konva.Layer,
    private readonly gestures: PressGestureTracker,
    private readonly callbacks: CropModeCallbacks,
  ) {
    this.ghost.add(this.ghostImage);
    layer.add(this.ghost, this.grid.group, this.outline);
  }

  /** Id of the photo in crop mode, or `null`. */
  get photoId(): number | null {
    return this.session?.view.id ?? null;
  }

  /** Starts crop mode for a photo (ends a running one first, committing its changes). */
  start(view: PhotoView, photo: ScenePhoto): void {
    this.end(true);
    const { props } = photo;
    const shown: OrientedCrop = { crop: props.crop, orientation: imageOrientation(props) };
    const { quarterTurns, fineDeg } = splitRotation(shown.orientation.rotationDeg);
    this.session = {
      view,
      image: photo.image,
      props,
      shown,
      turn: { quarterTurns, fineDeg: roundRotation(fineDeg) },
      base: shown,
      rotating: false,
    };
    view.group.on(`pointerdown${EVENT_NAMESPACE}`, (event) => this.onPointerDown(event));
    window.addEventListener('keydown', this.onKeyDown, true);
    this.ghost.visible(true);
    this.grid.group.visible(true);
    this.outline.visible(true);
    this.drawOverlay();
    this.notify();
  }

  /** Ends crop mode; pending changes are committed or dropped. */
  end(commitPending: boolean): void {
    const session = this.session;
    if (!session) {
      return;
    }
    if (commitPending) {
      this.commitPending();
    } else {
      this.cancelCommitTimer();
    }
    this.stopPan();
    this.pinchStart = null;
    session.view.group.off(EVENT_NAMESPACE);
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.ghost.visible(false);
    this.grid.group.visible(false);
    this.outline.visible(false);
    this.session = null;
    this.layer.batchDraw();
    this.callbacks.onStateChange(null);
  }

  /**
   * Follows a scene update. The photo keeps crop mode while its frame, crop, rotation and
   * mirror are the committed ones (border or z changes are taken over); otherwise crop mode ends without committing.
   */
  sync(view: PhotoView | undefined, photo: ScenePhoto | undefined): void {
    const session = this.session;
    if (!session) {
      return;
    }
    if (view !== session.view || !photo || !sameGeometry(photo.props, session.props)) {
      this.end(false);
      return;
    }
    session.props = photo.props;
    session.image = photo.image;
    view.showCrop(session.shown.crop, session.shown.orientation);
    this.drawOverlay();
  }

  /** Draws the overlay again (e.g. after the source image has loaded). */
  redraw(): void {
    this.drawOverlay();
  }

  /** True if the node belongs to the photo in crop mode. */
  contains(node: Konva.Node): boolean {
    return this.session?.view.contains(node) ?? false;
  }

  /** Puts the overlay in front: source image, then the photo, then grid and outline. */
  raise(): void {
    if (this.session) {
      this.ghost.moveToTop();
      this.session.view.group.moveToTop();
      this.grid.group.moveToTop();
      this.outline.moveToTop();
    }
  }

  /**
   * Wheel over the frame zooms the crop at the pointer (container px). Returns false (not handled)
   * outside crop mode or outside the frame.
   */
  handleWheel(pointer: Point, deltaYPx: number): boolean {
    const session = this.session;
    if (!session || !isOnFrame(session, pointer)) {
      return false;
    }
    this.commitRotationBeforeZoom(session);
    if (this.zoomBy(wheelZoomFactor(deltaYPx), this.zoomAnchorAt(session, pointer))) {
      this.scheduleCommit();
    }
    return true;
  }

  /**
   * The zoom of the crop by a pinch that starts with this finger centre (container px), or `null`
   * outside crop mode or outside the frame. Anchored at the finger centre. A pending zoom or rotation
   * is committed before it; the end of crop mode ends it.
   */
  pinchAt(centre: Point): ElementGesture | null {
    const session = this.session;
    if (!session || !isOnFrame(session, centre)) {
      return null;
    }
    return {
      step: (step) => {
        if (this.session !== session) {
          return;
        }
        if (!this.pinchStart) {
          this.commitPending();
          this.pinchStart = { startCrop: session.shown.crop, startBase: session.base };
        }
        this.zoomBy(step.factor, this.zoomAnchorAt(session, step.centre));
      },
      end: (commit) => {
        const start = this.pinchStart;
        if (this.session !== session || !start) {
          return;
        }
        if (commit) {
          this.commitPending();
        } else {
          this.pinchStart = null;
          this.restore(session, start);
        }
      },
    };
  }

  /** Sets the zoom around the frame centre while the slider moves (not committed). */
  setZoom(zoom: number): void {
    const session = this.session;
    if (session) {
      this.commitRotationBeforeZoom(session);
      this.cancelCommitTimer();
      this.zoomBy(zoom / this.zoomOf(session), FRAME_CENTRE);
    }
  }

  /** Commits the zoom of the slider (slider released). */
  commitZoom(): void {
    this.commitPending();
  }

  /** Rotates the image by 90° to the right (1) or left (-1); the fine angle stays. */
  turn(quarterTurns: 1 | -1): void {
    this.changeOrientation(({ turn, shown }) => ({
      turn: { ...turn, quarterTurns: turn.quarterTurns + quarterTurns },
      mirrored: shown.orientation.mirrored,
    }));
  }

  /** Mirrors the image as the user sees it; the angle changes its sign (see the parts of the turn). */
  mirror(axis: MirrorAxis): void {
    this.changeOrientation(({ turn, shown }) => ({
      turn: {
        quarterTurns: (axis === 'vertical' ? 2 : 0) - turn.quarterTurns,
        fineDeg: -turn.fineDeg,
      },
      mirrored: !shown.orientation.mirrored,
    }));
  }

  /** Removes rotation and mirror; the zoom value stays. Nothing if there is nothing to remove. */
  resetOrientation(): void {
    const session = this.session;
    if (session && !sameOrientation(session.shown.orientation, DEFAULT_ORIENTATION)) {
      this.changeOrientation(() => ({ turn: { quarterTurns: 0, fineDeg: 0 }, mirrored: false }));
    }
  }

  /**
   * Sets the fine angle relative to the current quarter turn while the slider moves (not committed);
   * limited to ±`CROP_MAX_FINE_ROTATION_DEG` and rounded to 0.1°. An invalid angle is ignored.
   */
  setRotation(fineDeg: number): void {
    const session = this.session;
    if (!session || !Number.isFinite(fineDeg)) {
      return;
    }
    const limited = roundRotation(
      clamp(fineDeg, -CROP_MAX_FINE_ROTATION_DEG, CROP_MAX_FINE_ROTATION_DEG),
    );
    if (limited === session.turn.fineDeg) {
      return;
    }
    if (!session.rotating) {
      this.stopPan();
      this.commitPending();
      session.rotating = true;
    }
    this.showOrientation(
      session,
      { ...session.turn, fineDeg: limited },
      session.shown.orientation.mirrored,
    );
  }

  /** Commits the angle of the slider (slider released). */
  commitRotation(): void {
    this.commitPending();
  }

  /** The view (pan/zoom of the stage) changed: reports the new position of the frame. */
  viewChanged(): void {
    this.notify();
  }

  /**
   * Cancels a running pan of one of these pointers: the crop from before the pan, no commit. A press
   * that has not moved the crop yet changes nothing (no draw).
   */
  cancelPan(pointerIds: readonly number[]): void {
    const { session, pan } = this;
    if (!session || !pan || !pointerIds.includes(pan.pointerId)) {
      return;
    }
    this.stopPan();
    // Each step of the pan sets a new base (`showCrop`).
    if (session.base !== pan.startBase) {
      this.restore(session, pan);
    }
  }

  /** Stops listeners and timers without callbacks (the Konva nodes go with the stage). */
  destroy(): void {
    this.cancelCommitTimer();
    this.stopPan();
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.session = null;
  }

  /** Shows the crop from before a cancelled gesture. */
  private restore(session: CropSession, { startCrop, startBase }: CropStart): void {
    session.base = startBase;
    this.show(session, { crop: startCrop, orientation: session.shown.orientation });
    this.notify();
  }

  /**
   * Zoom anchor for a point (container px): its place in the crop along the frame axes. The centre
   * of the crop is at the centre of the image area, also if only its cover part is drawn (Polaroid).
   */
  private zoomAnchorAt(session: CropSession, point: Point): Point {
    const local = session.view.toLocal(point);
    const { image: area } = session.view.imageLayout();
    const size = this.cropSizeMm(session, session.shown.crop);
    return {
      x: FRAME_CENTRE.x + (local.x - area.x - area.width / 2) / size.width,
      y: FRAME_CENTRE.y + (local.y - area.y - area.height / 2) / size.height,
    };
  }

  /**
   * Zooms by `factor` (limited to the zoom range) around a normalized frame point. Returns false
   * if the zoom did not change.
   */
  private zoomBy(factor: number, anchor: Point): boolean {
    const session = this.session;
    if (!session) {
      return false;
    }
    const zoom = this.zoomOf(session);
    const limitedFactor = clamp(zoom * factor, CROP_MIN_ZOOM, CROP_MAX_ZOOM) / zoom;
    if (Math.abs(limitedFactor - 1) < ZOOM_TOLERANCE) {
      return false;
    }
    const { crop, orientation } = session.shown;
    this.showCrop(session, zoomCrop(crop, limitedFactor, anchor, session.image, orientation));
    this.notify();
    return true;
  }

  /** Zoom of the shown crop (1 = largest crop at the shown rotation). */
  private zoomOf({ image, shown }: CropSession): number {
    return cropZoom(shown.crop, image, shown.orientation);
  }

  /** A rotation that is not committed yet is its own change (undo step), separate from a zoom. */
  private commitRotationBeforeZoom(session: CropSession): void {
    if (session.rotating) {
      this.commitPending();
    }
  }

  /** Changes rotation and mirror as one own commit (pending changes are committed before). */
  private changeOrientation(
    change: (session: CropSession) => { turn: SplitRotation; mirrored: boolean },
  ): void {
    const session = this.session;
    if (!session) {
      return;
    }
    this.stopPan();
    this.commitPending();
    const { turn, mirrored } = change(session);
    this.showOrientation(session, turn, mirrored);
    this.commitPending();
  }

  /** Shows the image with another rotation and mirror; the crop is calculated from `session.base`. */
  private showOrientation(session: CropSession, turn: SplitRotation, mirrored: boolean): void {
    const { base, image } = session;
    session.turn = { quarterTurns: turn.quarterTurns, fineDeg: roundRotation(turn.fineDeg) };
    const orientation = { rotationDeg: roundRotation(joinRotation(session.turn)), mirrored };
    const crop = sameOrientation(orientation, base.orientation)
      ? base.crop
      : reorientCrop(base.crop, image, base.orientation, orientation);
    this.show(session, { crop, orientation });
    this.notify();
  }

  /** Shows a panned or zoomed crop; the next rotation starts from it. */
  private showCrop(session: CropSession, crop: NormalizedRect): void {
    session.base = { crop, orientation: session.shown.orientation };
    this.show(session, session.base);
  }

  private show(session: CropSession, shown: OrientedCrop): void {
    session.shown = shown;
    session.view.showCrop(shown.crop, shown.orientation);
    this.drawOverlay();
    this.layer.batchDraw();
  }

  /**
   * Size of the whole crop in frame-local mm as it is drawn. Without a border it is the frame; with
   * a Polaroid it is larger than the image area (only the cover part of the crop is visible).
   */
  private cropSizeMm(
    session: CropSession,
    crop: NormalizedRect,
  ): { width: number; height: number } {
    const { view, image, shown } = session;
    const { scaleY: mmPerPx } = imagePlacement(crop, shown.orientation, image, view.imageLayout());
    return {
      width: crop.width * image.widthPx * mmPerPx,
      height: crop.height * image.heightPx * mmPerPx,
    };
  }

  /** Lines the ghost up with the drawn image and puts grid and outline on the image area. */
  private drawOverlay(): void {
    const session = this.session;
    if (!session) {
      return;
    }
    const { view, image, shown } = session;
    const frame = view.frameTransform();
    const layout = view.imageLayout();
    const area = layout.image;
    const source = view.loadedImage();
    this.ghost.setAttrs(frame);
    this.ghostImage.setAttrs({
      image: source ?? undefined,
      visible: source !== null,
      ...imagePlacement(shown.crop, shown.orientation, image, layout),
    });
    this.grid.update(frame, area);
    this.outline.setAttrs({
      ...frame,
      offsetX: frame.offsetX - area.x,
      offsetY: frame.offsetY - area.y,
      width: area.width,
      height: area.height,
      cornerRadius: view.imageAreaRadiusMm(),
    });
  }

  private notify(): void {
    const session = this.session;
    if (session) {
      this.callbacks.onStateChange({
        photoId: session.view.id,
        zoom: this.zoomOf(session),
        minZoom: CROP_MIN_ZOOM,
        maxZoom: CROP_MAX_ZOOM,
        rotationDeg: session.turn.fineDeg,
        anchor: bottomCentreOf(session.view.group),
      });
    }
  }

  private scheduleCommit(): void {
    this.cancelCommitTimer();
    this.commitTimer = setTimeout(() => this.commitPending(), ZOOM_COMMIT_DELAY_MS);
  }

  private cancelCommitTimer(): void {
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer);
      this.commitTimer = null;
    }
  }

  /** Commits the shown crop, rotation and mirror if they differ from the committed ones. */
  private commitPending(): void {
    this.cancelCommitTimer();
    this.pinchStart = null;
    const session = this.session;
    if (!session) {
      return;
    }
    session.rotating = false;
    const { props, shown } = session;
    if (
      sameCrop(shown.crop, props.crop) &&
      sameOrientation(shown.orientation, imageOrientation(props))
    ) {
      return;
    }
    session.props = withOrientedCrop(props, shown);
    this.callbacks.onCommit(session.view.id, session.props);
  }

  private onPointerDown(event: KonvaEventObject<PointerEvent>): void {
    const session = this.session;
    const evt = event.evt;
    if (!session || evt.button !== PRIMARY_BUTTON || this.pan) {
      return;
    }
    // A pending zoom or rotation is its own change (undo step), separate from the pan.
    this.commitPending();
    this.pan = {
      pointerId: evt.pointerId,
      start: session.view.toLocal(this.pointerOf(evt)),
      startCrop: session.shown.crop,
      startBase: session.base,
    };
    window.addEventListener('pointermove', this.onPanMove);
    window.addEventListener('pointerup', this.onPanEnd);
    window.addEventListener('pointercancel', this.onPanEnd);
  }

  /**
   * Pans from the start crop by the pointer movement in frame-local mm (clamping stays exact). The
   * crop's size in mm is the one it is drawn with, so the image moves 1:1 with the pointer.
   */
  private readonly onPanMove = (event: PointerEvent): void => {
    const pan = this.pan;
    const session = this.session;
    if (!pan || !session || event.pointerId !== pan.pointerId) {
      return;
    }
    const local = session.view.toLocal(this.pointerOf(event));
    const size = this.cropSizeMm(session, pan.startCrop);
    const crop = panCrop(
      pan.startCrop,
      local.x - pan.start.x,
      local.y - pan.start.y,
      size.width,
      size.height,
      session.image,
      session.shown.orientation,
    );
    this.gestures.markGesture();
    this.showCrop(session, crop);
  };

  private readonly onPanEnd = (event: PointerEvent): void => {
    if (event.pointerId !== this.pan?.pointerId) {
      return;
    }
    this.stopPan();
    this.commitPending();
  };

  private stopPan(): void {
    this.pan = null;
    window.removeEventListener('pointermove', this.onPanMove);
    window.removeEventListener('pointerup', this.onPanEnd);
    window.removeEventListener('pointercancel', this.onPanEnd);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === ESCAPE_KEY) {
      event.preventDefault();
      event.stopPropagation();
      this.end(true);
    }
  };

  private pointerOf(event: MouseEvent): Point {
    return pointInElement(this.layer.getStage().container(), event);
  }
}

/** True if the point (container px) is on the frame of the photo in crop mode. */
function isOnFrame({ view }: CropSession, point: Point): boolean {
  const { x, y } = view.toLocal(point);
  return x >= 0 && y >= 0 && x <= view.widthMm && y <= view.heightMm;
}

/** Rotation in degrees rounded to 0.1° (`+ 0` turns a possible -0 into 0). */
function roundRotation(rotationDeg: number): number {
  return Math.round(rotationDeg * ROTATION_STEPS_PER_DEG) / ROTATION_STEPS_PER_DEG + 0;
}

/**
 * The props with another crop, rotation and mirror. Default values are only written over existing
 * ones, so photos that were never rotated or mirrored keep their props without these fields.
 */
function withOrientedCrop(props: PhotoProps, { crop, orientation }: OrientedCrop): PhotoProps {
  const { rotationDeg, mirrored } = orientation;
  return {
    ...props,
    crop,
    ...(rotationDeg !== 0 || props.imageRotationDeg !== undefined
      ? { imageRotationDeg: rotationDeg }
      : {}),
    ...(mirrored || props.mirrored !== undefined ? { mirrored } : {}),
  };
}
