// Konva rendering of a collage. Plain class without Angular; owned by `EditorCanvas`.
// Core + the used shapes only (smaller bundle than the full 'konva' entry).
import Konva from 'konva/lib/Core';
import type { HelperLine } from '../../../core/models/collage';
import type { PhotoProps } from '../../../core/models/photo';
import type { ShapeProps } from '../../../core/models/shape';
import type { TextProps } from '../../../core/models/text';
import { photoArea } from '../border-geometry';
import { regularRatio } from '../geometry/shape-contour';
import { snapRectDelta } from '../geometry/snap-grid';
import { applyFrameBox, FrameBox } from '../geometry/transform';
import { draggedHelperLinePositionMm, helperLineTargetsMm } from '../helper-lines/helper-lines';
import { effectiveBorder } from '../photo-border';
import {
  EditorSelection,
  sameSelection,
  selectedHelperLineIdOf,
  selectedPhotoIdOf,
} from '../selection';
import { CropMode, CropModeState, MirrorAxis } from './crop-mode';
import { SNAP_DISTANCE_PX } from './canvas-theme';
import {
  HelperLineAnchor,
  sameAnchor,
  sameHelperLineAnchor,
  SelectionToolbarAnchor,
  selectionToolbarAnchorOf,
} from './element-anchor';
import { ElementMotion } from './element-motion';
import { FontLoader } from './font-loader';
import { HelperLinesView } from './helper-lines-view';
import { ImageCache } from './image-cache';
import { PageBackgroundView } from './page-background-view';
import { PhotoTransformer } from './photo-transformer';
import { photoGroupOf, PhotoView } from './photo-view';
import { PressGestureTracker } from './press-gesture';
import {
  applyShapeBox,
  applyTextBox,
  elementsByZ,
  sameGeometry,
  sameSceneStructure,
  sameShapeBox,
  sameTextBox,
  Scene,
  ScenePhoto,
  SceneShape,
  SceneText,
  TextBox,
} from './scene';
import { snapRotationDeg } from './selection-transformer';
import { ShapeTransformer } from './shape-transformer';
import { shapeGroupOf, ShapeView } from './shape-view';
import { StageNavigator } from './stage-navigator';
import { TextTransformer } from './text-transformer';
import { textGroupOf, TextView } from './text-view';
import { ElementGesture, TouchGestures } from './touch-gestures';
import { ViewLayer } from './view-layer';
import { ViewMotion } from './view-motion';
import { areaBounds, boxContains, frameBounds, Point, Rect, unionRects } from './viewport';
import { sameData } from '../../../shared/helpers';

export type { Scene, ScenePhoto, SceneShape, SceneText } from './scene';
export type { CropModeState } from './crop-mode';
export type { HelperLineAnchor, SelectionToolbarAnchor } from './element-anchor';

/** The view of an element that can be moved and rotated. */
type ElementView = PhotoView | TextView | ShapeView;

/** Callbacks of the renderer to its owner. */
interface RendererCallbacks {
  /** Click/tap on a photo, text, shape or helper line, or `null` for the empty area (not after a gesture). */
  onSelect: (selection: EditorSelection) => void;
  /** The zoom (1 = real size) changed. */
  onZoomChange: (zoom: number) => void;
  /** A committed move, rotation, resize or crop change: the complete new props of the photo. */
  onPhotoChange: (photoId: number, props: PhotoProps) => void;
  /** A committed move, rotation or box width change: the complete new props of the text. */
  onTextChange: (textId: string, props: TextProps) => void;
  /** A committed move or rotation of a shape: its complete new props. */
  onShapeChange: (shapeId: string, props: ShapeProps) => void;
  /** A committed drag of a helper line: its new position. */
  onHelperLineChange: (lineId: string, positionMm: number) => void;
  /** Double-click on a text: the owner shows its text for editing. */
  onTextEditRequest: (textId: string) => void;
  /** Double-click on a shape: the owner shows its settings for editing. */
  onShapeEditRequest: (shapeId: string) => void;
  /** Crop mode started, its zoom changed, or it ended (`null`). */
  onCropModeChange: (state: CropModeState | null) => void;
  /** Swap mode: click on a photo other than the selected one (its id). */
  onSwapTarget: (photoId: number) => void;
  /** Pick mode: click on a photo (its id). */
  onPickTarget: (photoId: number) => void;
  /**
   * New position and element bounds size of the selection toolbar anchor (container px, bottom
   * centre of the selected element's bounding box), or `null` when it must be hidden: no photo,
   * text or shape selected, a drag/rotate/resize gesture runs or crop mode is on. In swap mode it
   * is the anchor of the selected (source) photo. Only reported when the value changes.
   */
  onToolbarAnchorChange: (anchor: SelectionToolbarAnchor | null) => void;
  /**
   * New state of the selected helper line for its popup (during a drag with the live position), or
   * `null`: no helper line selected, or crop, swap or pick mode is on. Only reported when a value
   * changes.
   */
  onHelperLineAnchorChange: (anchor: HelperLineAnchor | null) => void;
  /**
   * An image load has finished (loaded or failed) and no image is loading any more. Not called for
   * a scene whose images are all loaded already; check `allImagesLoaded()` for the start state.
   */
  onImagesSettled: () => void;
}

/**
 * Owns a Konva stage in a container element and draws a `Scene`: page background
 * (`PageBackgroundView`, at the bottom), photos (`PhotoView`, matched by photo id, images loaded
 * once), texts (`TextView`, matched by text id, web fonts loaded by `FontLoader`) and shapes
 * (`ShapeView`, matched by shape id), images of image fills from the same cache as the photos,
 * stacked together by `props.z`. The stage scale is px per mm.
 * This class is the only entry point for the owning component; the interactions are delegated:
 *
 * - `StageNavigator`: pan and zoom of the view.
 * - `ViewMotion`: moves the drawn bitmap during a pan or zoom; the full draw comes after a pause.
 * - `ViewLayer`: knows what has changed since the last draw, so blurs that are still correct stay. All
 *   changes made here are reported to it (`changeElement`, `markAllChanged`).
 * - `ElementMotion`: draws the steps of a drag, rotation or resize of an element without the others.
 * - `TouchGestures`: two fingers move and zoom the view; the second finger cancels what the first
 *   one does (the element goes back, no commit). A turn of two fingers on the selected photo, text
 *   or shape rotates it around its centre (snaps as the rotation handle; not in crop, swap and pick
 *   mode).
 * - `PhotoTransformer`: handles on the selected photo (rotate, resize; a resize snaps to the
 *   scene's snap grid and helper lines near them; with `snapToPhoto` the helper lines take the
 *   edges of the photo area).
 * - `TextTransformer`: handles on the selected text (rotate, box width).
 * - `ShapeTransformer`: handles on the selected shape (rotate, resize; as for photos).
 * - `PhotoView` / `TextView` / `ShapeView` drag events: move (an unselected element is selected first); a
 *   bounding-box edge or centre near a helper line, or else an edge near a line of the snap grid,
 *   snaps to it at each step (Alt/Option held: free move). With `Scene.snapToPhoto` the helper
 *   lines take the bounding box of a photo's area inside the border; the grid takes the frame.
 * - `CropMode`: double-click a photo to pan/zoom the image inside its frame (also with 2 fingers).
 * - Double-click a text: `onTextEditRequest`; a shape: `onShapeEditRequest`.
 * - Helper lines (`HelperLinesView`): above all elements, below the handles; they follow
 *   pan, zoom and stage size and are no part of the zoom-to-fit bounds. A click selects a line, a
 *   drag moves it along its axis (an unselected line is selected first) and snaps it to edges and
 *   centres of the page and the elements (with `snapToPhoto`: of the photo areas, not the photo
 *   frames; Alt/Option held: free). In crop, swap and pick
 *   mode they do not listen.
 * - Swap mode (`setSwapMode`): no edits; the selected photo shows its frame without handles and a
 *   click on another photo reports `onSwapTarget`. Pan and zoom stay.
 * - Pick mode (`setPickMode`): no edits; texts and shapes do not listen (a photo below them can be clicked),
 *   the selected element shows its frame without handles and a click on a photo reports
 *   `onPickTarget`. Pan and zoom stay.
 * - Selection toolbar anchor: reported with `onToolbarAnchorChange` on render, pan/zoom, gesture
 *   start/end and mode changes.
 * - Popup anchor of the selected helper line: reported with `onHelperLineAnchorChange` on render,
 *   pan/zoom, stage resize, each drag step and mode changes.
 *
 * Each interaction reports one `onPhotoChange` / `onTextChange` / `onShapeChange` /
 * `onHelperLineChange` when it is committed, never during
 * the gesture.
 */
export class CollageRenderer {
  private readonly stage: Konva.Stage;
  private readonly layer = new ViewLayer();
  private readonly background = new PageBackgroundView();
  private readonly helperLines = new HelperLinesView({
    dragPosition: (line, positionMm, event) => this.dragHelperLine(line, positionMm, event),
    onDragStart: (id, cursor) => this.onHelperLineDragStart(id, cursor),
    onDragMove: () => this.updateHelperLineAnchor(),
    onDragEnd: (id, positionMm) => this.onHelperLineDragEnd(id, positionMm),
  });
  private readonly views = new Map<number, PhotoView>();
  private readonly viewsByGroup = new WeakMap<Konva.Node, PhotoView>();
  private readonly textViews = new Map<string, TextView>();
  private readonly textViewsByGroup = new WeakMap<Konva.Node, TextView>();
  private readonly shapeViews = new Map<string, ShapeView>();
  private readonly shapeViewsByGroup = new WeakMap<Konva.Node, ShapeView>();
  private readonly images = new ImageCache(
    (photoId, image) => this.onImageLoaded(photoId, image),
    () => this.callbacks.onImagesSettled(),
  );
  private readonly fonts = new FontLoader((face) => this.onFontLoaded(face));
  private readonly gestures: PressGestureTracker;
  private readonly motion: ViewMotion;
  private readonly elementMotion: ElementMotion;
  private readonly touchGestures: TouchGestures;
  private readonly navigator: StageNavigator;
  private readonly transformer: PhotoTransformer;
  private readonly textTransformer: TextTransformer;
  private readonly shapeTransformer: ShapeTransformer;
  private readonly cropMode: CropMode;
  private scene: Scene | null = null;
  /**
   * Photo id of the bg photo drawn by the background view (`null`: none). Its image shares the
   * `images` entry of the photo view (same file, same key), as the images of text fills do.
   */
  private backgroundPhotoId: number | null = null;
  /** Photo ids with an `images` entry after the last render (see `releaseUnusedImages`). */
  private imageIds: ReadonlySet<number> = new Set();
  /** Swap mode is on (see `setSwapMode`). */
  private swapMode = false;
  /** Pick mode is on (see `setPickMode`). */
  private pickMode = false;
  /** A drag, rotate or resize of the selected element runs (the toolbar is hidden). */
  private elementGesture = false;
  /** Last reported toolbar anchor. */
  private toolbarAnchor: SelectionToolbarAnchor | null = null;
  /** Last reported anchor of the selected helper line. */
  private helperLineAnchor: HelperLineAnchor | null = null;

  constructor(
    container: HTMLDivElement,
    private readonly callbacks: RendererCallbacks,
  ) {
    this.stage = new Konva.Stage({
      container,
      width: container.clientWidth,
      height: container.clientHeight,
    });
    this.layer.add(this.background.group, this.helperLines.group);
    this.stage.add(this.layer);
    // First stage listener: clears the gesture flag before the others can set it.
    this.gestures = new PressGestureTracker(this.stage);
    // First listener on the container: a press must find an up-to-date hit canvas.
    this.motion = new ViewMotion(this.stage, this.layer);
    // Before the navigator: it must not get the presses that belong to a touch gesture.
    this.touchGestures = new TouchGestures(this.stage, {
      gestures: this.gestures,
      onCancelPress: (pointerIds) => this.cancelPress(pointerIds),
      onViewChange: ({ move, factor, centre }) => this.navigator.moveAndZoom(move, factor, centre),
      twistAt: (centre) => this.twistAt(centre),
      pinchAt: (centre) => this.cropMode.pinchAt(centre),
    });
    this.navigator = new StageNavigator(this.stage, {
      gestures: this.gestures,
      motion: this.motion,
      contentBounds: () => this.contentBounds(),
      onZoomChange: (zoom) => {
        callbacks.onZoomChange(zoom);
        // Called on every pan/zoom; the crop mode controls and the toolbar follow on screen.
        this.cropMode?.viewChanged();
        this.updateHelperLines();
        this.updateToolbarAnchor();
      },
      interceptWheel: (pointer, deltaYPx) => this.cropMode.handleWheel(pointer, deltaYPx),
      hoverCursor: (target) => this.helperLines.cursorOf(target),
      ignoresPanKey: (point) => this.isResizeHandleAt(point),
    });
    this.transformer = new PhotoTransformer(this.layer, this.gestures, {
      onTransformStart: (view) => this.elementMotion.begin(view),
      onTransform: (view, box, keepAspect) => {
        this.startElementGesture();
        this.previewFrame(view, box, keepAspect);
      },
      onTransformEnd: (view, box, keepAspect) => {
        this.commitFrame(view, box, keepAspect);
        this.endElementGesture();
      },
    });
    this.textTransformer = new TextTransformer(this.layer, this.gestures, {
      onTransformStart: (view) => this.elementMotion.begin(view),
      onTransform: (view, box) => {
        this.startElementGesture();
        this.previewTextBox(view, box);
      },
      onTransformEnd: (view, box) => {
        this.commitTextBox(view, box);
        this.endElementGesture();
      },
    });
    this.shapeTransformer = new ShapeTransformer(this.layer, this.gestures, {
      regularRatio: (view) => {
        const form = this.sceneShape(view.id)?.props.form;
        return form ? regularRatio(form) : 1;
      },
      onTransformStart: (view) => this.elementMotion.begin(view),
      onTransform: (view, box) => {
        this.startElementGesture();
        this.previewShapeBox(view, box);
      },
      onTransformEnd: (view, box) => {
        this.commitShapeBox(view, box);
        this.endElementGesture();
      },
    });
    this.cropMode = new CropMode(this.layer, this.gestures, {
      onCommit: callbacks.onPhotoChange,
      onStateChange: (state) => this.onCropModeChange(state),
    });
    this.elementMotion = new ElementMotion(
      this.layer,
      new Set([
        this.helperLines.group,
        this.transformer.node,
        this.textTransformer.node,
        this.shapeTransformer.node,
      ]),
    );
    this.stage.on('click tap', (event) => this.onClick(event.target));
    this.stage.on('dblclick dbltap', (event) => this.onDoubleClick(event.target));
  }

  /** Draws the scene. The first scene is also zoomed to fit. */
  render(scene: Scene): void {
    const previous = this.scene;
    this.scene = scene;
    // The crop mode shows another crop than the scene, and draws on the page.
    const comparable = previous !== null && this.cropMode.photoId === null;
    if (!comparable || !sameSceneStructure(previous, scene)) {
      this.layer.markAllChanged();
    }
    this.layer.withoutContentChange(() =>
      this.syncScene(scene, selectedPhotoIdOf(previous?.selection ?? null)),
    );
    this.endLostGesture();
  }

  /** Updates all that shows the scene. The changes of the page are reported to the layer. */
  private syncScene(scene: Scene, previousPhotoId: number | null): void {
    this.syncBackground(scene);
    this.transformer.setSnapTargets(scene.snapTargets);
    this.transformer.setSnapToPhoto(scene.snapToPhoto);
    this.shapeTransformer.setSnapTargets(scene.snapTargets);
    this.syncPhotos(scene);
    this.syncTexts(scene);
    this.syncShapes(scene);
    this.releaseUnusedImages(scene);
    this.orderByZ();
    this.syncCropMode(scene, previousPhotoId);
    this.applyInteractionState();
    this.navigator.fitOnce();
    this.updateHelperLines();
    this.updateToolbarAnchor();
  }

  /** Sets the stage size in px (call when the container size changes). */
  setSize(width: number, height: number): void {
    this.navigator.resize({ width, height });
    this.updateHelperLines();
    this.updateToolbarAnchor();
  }

  /** Page position (mm) of a point in client px (the view transform of the stage). */
  clientToPage(client: Point): Point {
    const bounds = this.stage.container().getBoundingClientRect();
    const scale = this.stage.scaleX();
    return {
      x: (client.x - bounds.left - this.stage.x()) / scale,
      y: (client.y - bounds.top - this.stage.y()) / scale,
    };
  }

  /** Length in page mm of a length in screen px at the current zoom. */
  screenToPageLength(px: number): number {
    return px / this.stage.scaleX();
  }

  /** Shows the page and all elements as large as possible. Returns false if there is nothing to fit. */
  zoomToFit(): boolean {
    return this.navigator.zoomToFit();
  }

  /** Zooms in by one step around the view centre. */
  zoomIn(): void {
    this.navigator.zoomIn();
  }

  /** Zooms out by one step around the view centre. */
  zoomOut(): void {
    this.navigator.zoomOut();
  }

  /**
   * Swap mode on/off: no element can be moved, the selected photo keeps its selection frame
   * without handles, double-click does nothing and only a click on another photo reports
   * `onSwapTarget` (all other clicks are ignored). Starting it ends a running crop mode (pending
   * change committed).
   */
  setSwapMode(on: boolean): void {
    if (this.swapMode === on) {
      return;
    }
    this.swapMode = on;
    if (on) {
      this.cropMode.end(true);
    }
    this.applyInteractionState();
    this.updateToolbarAnchor();
    this.updateHelperLineAnchor();
  }

  /**
   * Pick mode on/off: no element can be moved, the selected element keeps its selection frame
   * without handles, texts and shapes do not listen (a photo below them gets the click), double-click does
   * nothing and only a click on a photo reports `onPickTarget`. Starting it ends a running crop
   * mode (pending change committed).
   */
  setPickMode(on: boolean): void {
    if (this.pickMode === on) {
      return;
    }
    this.pickMode = on;
    if (on) {
      this.cropMode.end(true);
    }
    this.applyInteractionState();
    this.updateToolbarAnchor();
    this.updateHelperLineAnchor();
  }

  /**
   * Starts crop mode for a placed photo and selects it (same as a double-click on it). Nothing in
   * swap mode, pick mode or when the photo is already in crop mode.
   */
  startCropMode(photoId: number): void {
    const view = this.views.get(photoId);
    const photo = this.scenePhoto(photoId);
    if (this.editsLocked || !view || !photo || this.cropMode.photoId === photoId) {
      return;
    }
    this.cropMode.start(view, photo);
    this.select({ kind: 'photo', id: photoId });
    this.applyInteractionState();
  }

  /** Sets the crop zoom of the photo in crop mode while the slider moves (see `CropModeState`). */
  setCropZoom(zoom: number): void {
    this.cropMode.setZoom(zoom);
  }

  /** Commits the crop zoom of the slider (slider released). */
  commitCropZoom(): void {
    this.cropMode.commitZoom();
  }

  /** Sets the rotation of the photo in crop mode while the slider moves (see `CropModeState`). */
  setCropRotation(fineDeg: number): void {
    this.cropMode.setRotation(fineDeg);
  }

  /** Commits the rotation of the slider or the degree field. */
  commitCropRotation(): void {
    this.cropMode.commitRotation();
  }

  /** Turns the photo in crop mode by 90° (1 = clockwise, -1 = counterclockwise). */
  turnCropPhoto(quarterTurns: 1 | -1): void {
    this.cropMode.turn(quarterTurns);
  }

  /** Mirrors the photo in crop mode. */
  mirrorCropPhoto(axis: MirrorAxis): void {
    this.cropMode.mirror(axis);
  }

  /** Removes rotation and mirror of the photo in crop mode. */
  resetCropOrientation(): void {
    this.cropMode.resetOrientation();
  }

  /**
   * The source images that are loaded now (photo id → element; includes the bg photo and the
   * images of text fills, which use the same entry as their photo). A snapshot; the elements stay owned by the renderer, so only
   * read them (e.g. draw them), do not keep them after `destroy`.
   */
  loadedImages(): ReadonlyMap<number, HTMLImageElement> {
    return this.images.loaded();
  }

  /** True if no image of the current scene is loading (failed loads count as done). */
  allImagesLoaded(): boolean {
    return this.images.allSettled();
  }

  /** Destroys the stage and stops pending image/font loads, timers and listeners. */
  destroy(): void {
    this.elementMotion.destroy();
    this.cropMode.destroy();
    this.transformer.destroy();
    this.textTransformer.destroy();
    this.shapeTransformer.destroy();
    this.fonts.destroy();
    this.images.clear();
    this.views.clear();
    this.textViews.clear();
    this.shapeViews.clear();
    this.touchGestures.destroy();
    this.navigator.destroy();
    this.motion.destroy();
    this.stage.destroy();
  }

  /** Swap or pick mode: no element can be moved or edited on the canvas. */
  private get editsLocked(): boolean {
    return this.swapMode || this.pickMode;
  }

  /** Page, all placed photos, texts and shapes (world mm); `null` before the first scene. */
  private contentBounds(): Rect | null {
    const scene = this.scene;
    if (!scene) {
      return null;
    }
    return unionRects(
      { x: 0, y: 0, width: scene.page.widthMm, height: scene.page.heightMm },
      ...this.elementBounds(scene),
    );
  }

  /**
   * Bounding boxes (world mm) of all placed photos, texts and shapes. A photo gives the box of its
   * frame, or with `photoAreas` that of its area inside the effective border.
   */
  private elementBounds(scene: Scene, photoAreas = false): Rect[] {
    return [
      ...scene.photos.map(({ props }) =>
        photoAreas
          ? areaBounds(
              props,
              photoArea(effectiveBorder(props, scene.defaultBorder), props.widthMm, props.heightMm),
            )
          : frameBounds(props),
      ),
      ...[...this.textViews.values()].map((view) => frameBounds(view.frameBox())),
      ...scene.shapes.map((shape) => frameBounds(shape.props)),
    ];
  }

  /** The snap distance (mm) at the current zoom. */
  private snapToleranceMm(): number {
    return SNAP_DISTANCE_PX / this.stage.scaleX();
  }

  private scenePhoto(photoId: number): ScenePhoto | undefined {
    return this.scene?.photos.find((photo) => photo.id === photoId);
  }

  private sceneText(textId: string): SceneText | undefined {
    return this.scene?.texts.find((text) => text.id === textId);
  }

  private sceneShape(shapeId: string): SceneShape | undefined {
    return this.scene?.shapes.find((shape) => shape.id === shapeId);
  }

  private viewOf(target: Konva.Node): PhotoView | undefined {
    const group = photoGroupOf(target);
    return group ? this.viewsByGroup.get(group) : undefined;
  }

  private textViewOf(target: Konva.Node): TextView | undefined {
    const group = textGroupOf(target);
    return group ? this.textViewsByGroup.get(group) : undefined;
  }

  private shapeViewOf(target: Konva.Node): ShapeView | undefined {
    const group = shapeGroupOf(target);
    return group ? this.shapeViewsByGroup.get(group) : undefined;
  }

  /** The element under a click target: a photo, text, shape or helper line, or nothing (`null`). */
  private selectionOf(target: Konva.Node): EditorSelection {
    const photo = this.viewOf(target);
    if (photo) {
      return { kind: 'photo', id: photo.id };
    }
    const text = this.textViewOf(target);
    if (text) {
      return { kind: 'text', id: text.id };
    }
    const shape = this.shapeViewOf(target);
    if (shape) {
      return { kind: 'shape', id: shape.id };
    }
    const lineId = this.helperLines.lineIdOf(target);
    return lineId === null ? null : { kind: 'helperLine', id: lineId };
  }

  /** Reports a selection unless it is the current one. */
  private select(selection: EditorSelection): void {
    if (!sameSelection(this.scene?.selection ?? null, selection)) {
      this.callbacks.onSelect(selection);
    }
  }

  /**
   * Updates the background view and requests the image of the bg photo from the cache (the bg photo
   * may be not placed, so it has no photo view that would load it).
   */
  private syncBackground(scene: Scene): void {
    const file = scene.background.imageFile;
    const photoId = file ? scene.background.image.photoId : null;
    this.backgroundPhotoId = photoId;
    this.background.setImage(file && photoId !== null ? this.images.get(photoId, file.url) : null);
    this.background.update(scene.page, scene.background);
  }

  /** Removes views of photos that are gone and updates or creates the others. */
  private syncPhotos(scene: Scene): void {
    const ids = new Set(scene.photos.map((photo) => photo.id));
    for (const id of this.views.keys()) {
      if (!ids.has(id)) {
        this.removePhoto(id);
      }
    }
    for (const photo of scene.photos) {
      const view = this.views.get(photo.id) ?? this.createPhoto(photo);
      this.changeElement(view, photo.props, () =>
        view.update(photo.props, scene.defaultBorder, scene.defaultShadow, scene.page),
      );
    }
  }

  /**
   * Removes views of texts that are gone, updates or creates the others and requests their fonts
   * and the images of their image fills.
   */
  private syncTexts(scene: Scene): void {
    const ids = new Set(scene.texts.map((text) => text.id));
    for (const [id, view] of this.textViews) {
      if (!ids.has(id)) {
        view.destroy();
        this.textViews.delete(id);
      }
    }
    for (const text of scene.texts) {
      const view = this.textViews.get(text.id) ?? this.createText(text);
      const file = text.imageFile;
      view.setImage(file ? this.images.get(file.photoId, file.url) : null);
      this.changeElement(view, text.props, () => view.update(text.props, scene.page));
      this.fonts.request(view.fontFace);
    }
  }

  /**
   * Removes views of shapes that are gone, updates or creates the others and requests the images of
   * their image fills.
   */
  private syncShapes(scene: Scene): void {
    const ids = new Set(scene.shapes.map((shape) => shape.id));
    for (const [id, view] of this.shapeViews) {
      if (!ids.has(id)) {
        view.destroy();
        this.shapeViews.delete(id);
      }
    }
    for (const shape of scene.shapes) {
      const view = this.shapeViews.get(shape.id) ?? this.createShape(shape);
      const file = shape.imageFile;
      view.setImage(file ? this.images.get(file.photoId, file.url) : null);
      this.changeElement(view, shape.props, () => view.update(shape.props, scene.page));
    }
  }

  /**
   * Runs `change`, which shows `props` on an element, and reports the areas where the element was and
   * is. Nothing to report if it shows these props already, or in a gesture (see `ElementMotion`).
   */
  private changeElement(
    view: ElementView,
    props: PhotoProps | TextProps | ShapeProps,
    change: () => void,
  ): void {
    const report = !this.elementMotion.moves(view) && !sameData(view.shownProps, props);
    if (report) {
      this.layer.markChanged(view.group, view.visualBounds());
    }
    this.layer.withoutContentChange(change);
    if (report) {
      this.layer.markChanged(view.group, view.visualBounds());
    }
  }

  /**
   * Forgets the images that no photo view, background, text or shape uses any more (they share one
   * cache entry per photo).
   */
  private releaseUnusedImages(scene: Scene): void {
    const used = new Set(scene.photos.map((photo) => photo.id));
    if (this.backgroundPhotoId !== null) {
      used.add(this.backgroundPhotoId);
    }
    for (const { imageFile } of [...scene.texts, ...scene.shapes]) {
      if (imageFile) {
        used.add(imageFile.photoId);
      }
    }
    for (const photoId of this.imageIds) {
      if (!used.has(photoId)) {
        this.images.delete(photoId);
      }
    }
    this.imageIds = used;
  }

  /**
   * Stacks the views of all elements together in `props.z` order (they share one z scale; crop mode
   * raises its photo above them).
   */
  private orderByZ(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    for (const element of elementsByZ(scene)) {
      switch (element.kind) {
        case 'photo':
          this.views.get(element.photo.id)?.group.moveToTop();
          break;
        case 'text':
          this.textViews.get(element.text.id)?.group.moveToTop();
          break;
        case 'shape':
          this.shapeViews.get(element.shape.id)?.group.moveToTop();
          break;
      }
    }
  }

  /**
   * Keeps crop mode in line with the scene: another selected element ends it (pending change
   * committed); a removed or externally changed photo ends it inside `CropMode.sync`.
   */
  private syncCropMode(scene: Scene, previousPhotoId: number | null): void {
    const photoId = this.cropMode.photoId;
    if (photoId === null) {
      return;
    }
    const selectedPhotoId = selectedPhotoIdOf(scene.selection);
    const selectionMovedAway = selectedPhotoId !== previousPhotoId && selectedPhotoId !== photoId;
    if (selectionMovedAway) {
      this.cropMode.end(true);
    } else {
      this.cropMode.sync(this.views.get(photoId), this.scenePhoto(photoId));
    }
  }

  /**
   * Handles and dragging follow the mode: in crop mode no element can be moved and the handles are
   * hidden; in swap mode no element can be moved and the selected photo shows only its selection
   * frame; in pick mode no element can be moved, the selected element shows only its frame and
   * texts and shapes do not listen; otherwise the selected element has its handles. The helper lines
   * listen in none of these modes (the pointer goes through to what is below). Also restores the
   * order of the overlays (crop mode, above it the helper lines, on top the handles). Changes the page
   * only in crop mode.
   */
  private applyInteractionState(): void {
    if (this.cropMode.photoId !== null) {
      this.layer.markAllChanged();
    }
    this.layer.withoutContentChange(() => this.syncInteractionState());
  }

  private syncInteractionState(): void {
    const cropping = this.cropMode.photoId !== null;
    const overlays = [...this.textViews.values(), ...this.shapeViews.values()];
    for (const view of [...this.views.values(), ...overlays]) {
      view.setDraggable(!cropping && !this.editsLocked);
    }
    // In the pick mode the pointer goes through the texts and shapes to the photos below.
    for (const view of overlays) {
      view.group.listening(!this.pickMode);
    }
    this.helperLines.setListening(!cropping && !this.editsLocked);
    const selection = cropping ? null : (this.scene?.selection ?? null);
    const photo = selection?.kind === 'photo' ? this.views.get(selection.id) : undefined;
    const text = selection?.kind === 'text' ? this.textViews.get(selection.id) : undefined;
    const shape = selection?.kind === 'shape' ? this.shapeViews.get(selection.id) : undefined;
    this.transformer.setHandlesEnabled(!this.editsLocked);
    this.shapeTransformer.setHandlesEnabled(!this.editsLocked);
    this.textTransformer.setHandlesEnabled(!this.editsLocked);
    this.transformer.attach(photo ?? null);
    this.textTransformer.attach(this.swapMode ? null : (text ?? null));
    this.shapeTransformer.attach(this.swapMode ? null : (shape ?? null));
    this.cropMode.raise();
    this.helperLines.group.moveToTop();
    this.transformer.refresh();
    this.textTransformer.refresh();
    this.shapeTransformer.refresh();
    this.layer.batchDraw();
  }

  private createPhoto(photo: ScenePhoto): PhotoView {
    const view = new PhotoView(photo.id, {
      onDragStart: (dragged) => this.onPhotoDragStart(dragged),
      onDragMove: (dragged, event) => this.snapMove(dragged, event),
      onDragEnd: (dragged) => this.onPhotoDragEnd(dragged),
    });
    view.setImage(this.images.get(photo.id, photo.url));
    this.layer.add(view.group);
    this.views.set(photo.id, view);
    this.viewsByGroup.set(view.group, view);
    return view;
  }

  private removePhoto(id: number): void {
    this.views.get(id)?.destroy();
    this.views.delete(id);
  }

  private createText(text: SceneText): TextView {
    const view = new TextView(text.id, {
      onDragStart: (dragged) => this.onTextDragStart(dragged),
      onDragMove: (dragged, event) => this.snapMove(dragged, event),
      onDragEnd: (dragged) => this.onTextDragEnd(dragged),
    });
    this.layer.add(view.group);
    this.textViews.set(text.id, view);
    this.textViewsByGroup.set(view.group, view);
    return view;
  }

  private createShape(shape: SceneShape): ShapeView {
    const view = new ShapeView(shape.id, {
      onDragStart: (dragged) => this.onShapeDragStart(dragged),
      onDragMove: (dragged, event) => this.snapMove(dragged, event),
      onDragEnd: (dragged) => this.onShapeDragEnd(dragged),
    });
    this.layer.add(view.group);
    this.shapeViews.set(shape.id, view);
    this.shapeViewsByGroup.set(view.group, view);
    return view;
  }

  private onImageLoaded(photoId: number, image: HTMLImageElement): void {
    const view = this.views.get(photoId);
    if (view) {
      view.setImage(image);
      // The crop mode overlay shows the source image too.
      this.cropMode.redraw();
    }
    const isBackground = photoId === this.backgroundPhotoId;
    if (isBackground) {
      this.background.setImage(image);
    }
    let inText = false;
    for (const text of this.scene?.texts ?? []) {
      if (text.imageFile?.photoId === photoId) {
        this.textViews.get(text.id)?.setImage(image);
        inText = true;
      }
    }
    let inShape = false;
    for (const shape of this.scene?.shapes ?? []) {
      if (shape.imageFile?.photoId === photoId) {
        this.shapeViews.get(shape.id)?.setImage(image);
        inShape = true;
      }
    }
    if (view || isBackground || inText || inShape) {
      this.layer.markAllChanged();
      this.layer.batchDraw();
    }
  }

  /** A web font has loaded (`null`: any face may have changed): texts with that face wrap again. */
  private onFontLoaded(face: string | null): void {
    let changed = false;
    for (const view of this.textViews.values()) {
      if (face === null || view.fontFace === face) {
        view.relayout();
        changed = true;
      }
    }
    if (changed) {
      this.layer.markAllChanged();
      this.textTransformer.refresh();
      this.layer.batchDraw();
      // A new font can change the text box height.
      this.updateToolbarAnchor();
    }
  }

  private onClick(target: Konva.Node): void {
    if (
      this.gestures.wasGesture() ||
      this.transformer.owns(target) ||
      this.textTransformer.owns(target) ||
      this.shapeTransformer.owns(target)
    ) {
      return;
    }
    if (this.swapMode) {
      this.onSwapClick(target);
      return;
    }
    if (this.pickMode) {
      this.onPickClick(target);
      return;
    }
    if (this.cropMode.photoId !== null) {
      // In crop mode a click outside the frame only ends crop mode.
      if (!this.cropMode.contains(target)) {
        this.cropMode.end(true);
      }
      return;
    }
    this.callbacks.onSelect(this.selectionOf(target));
  }

  /** Swap mode: a click on a photo other than the selected one reports it; other clicks do nothing. */
  private onSwapClick(target: Konva.Node): void {
    const view = this.viewOf(target);
    if (view && view.id !== selectedPhotoIdOf(this.scene?.selection ?? null)) {
      this.callbacks.onSwapTarget(view.id);
    }
  }

  /** Pick mode: a click on a photo reports it; other clicks do nothing. */
  private onPickClick(target: Konva.Node): void {
    const view = this.viewOf(target);
    if (view) {
      this.callbacks.onPickTarget(view.id);
    }
  }

  /**
   * Double-click on a photo starts crop mode for it; on a text or shape it requests editing.
   * Nothing in swap and pick mode.
   */
  private onDoubleClick(target: Konva.Node): void {
    if (this.editsLocked) {
      return;
    }
    const textView = this.textViewOf(target);
    if (textView) {
      this.select({ kind: 'text', id: textView.id });
      this.callbacks.onTextEditRequest(textView.id);
      return;
    }
    const shapeView = this.shapeViewOf(target);
    if (shapeView) {
      this.select({ kind: 'shape', id: shapeView.id });
      this.callbacks.onShapeEditRequest(shapeView.id);
      return;
    }
    const view = this.viewOf(target);
    if (view) {
      this.startCropMode(view.id);
    }
  }

  private onCropModeChange(state: CropModeState | null): void {
    if (state === null) {
      this.orderByZ();
      this.applyInteractionState();
    }
    this.callbacks.onCropModeChange(state);
    this.updateToolbarAnchor();
    this.updateHelperLineAnchor();
  }

  /** A drag, rotate or resize of an element starts or goes on: hides the toolbar. */
  private startElementGesture(): void {
    if (!this.elementGesture) {
      this.elementGesture = true;
      this.updateToolbarAnchor();
    }
  }

  /**
   * The drag, rotate or resize has ended (the element shows its new geometry): draws all and shows
   * the toolbar again.
   */
  private endElementGesture(): void {
    this.elementMotion.end();
    this.elementGesture = false;
    this.updateToolbarAnchor();
  }

  /**
   * Ends the gesture of an element that was removed or is not selected any more: its handles are gone,
   * so the end is not always reported.
   */
  private endLostGesture(): void {
    const { view } = this.elementMotion;
    const selection = this.scene?.selection;
    if (view && (!selection || this.elementView(selection) !== view)) {
      this.endElementGesture();
    }
  }

  /**
   * A second finger cancels the press of the first one. Konva has already ended its drag or
   * transform, and the commit functions have restored and drawn the element with its handles. No draw
   * here: mostly there is nothing to restore, and a full draw would delay the start of the gesture.
   */
  private cancelPress(pointerIds: readonly number[]): void {
    this.navigator.cancelPress(pointerIds);
    this.cropMode.cancelPan(pointerIds);
  }

  /**
   * The rotation of the selected element with 2 fingers, or `null` if `centre` (container px) is not
   * on it or the mode allows no edits. The snap uses the free angle, so the user can turn out of it.
   */
  private twistAt(centre: Point): ElementGesture | null {
    const selection = this.scene?.selection ?? null;
    if (!selection || this.editsLocked || this.cropMode.photoId !== null) {
      return null;
    }
    const box = this.elementView(selection)?.frameBox();
    const scale = this.stage.scaleX();
    const point = {
      x: (centre.x - this.stage.x()) / scale,
      y: (centre.y - this.stage.y()) / scale,
    };
    if (!box || !boxContains(box, point)) {
      return null;
    }
    let freeDeg = box.rotationDeg;
    let started = false;
    return {
      step: ({ turnDeg }) => {
        started = true;
        freeDeg += turnDeg;
        // Not kept: a scene update can remove the element (or create its view again).
        const view = this.elementView(selection);
        if (view) {
          view.beginGesture();
          this.elementMotion.begin(view);
          this.startElementGesture();
          this.rotateElement(view, snapRotationDeg(freeDeg), false);
        }
      },
      end: (commit) => {
        if (started) {
          this.endTwist(selection, commit ? snapRotationDeg(freeDeg) : null);
        }
      },
    };
  }

  /** Commits the rotation of an element with 2 fingers, or restores the element (`null`). */
  private endTwist(selection: NonNullable<EditorSelection>, rotationDeg: number | null): void {
    const view = this.elementView(selection);
    view?.endGesture();
    if (view && rotationDeg !== null) {
      this.rotateElement(view, rotationDeg, true);
    } else if (this.scene) {
      this.render(this.scene);
    }
    this.endElementGesture();
  }

  /** Shows or commits an element of the scene with another rotation; all else stays as in the scene. */
  private rotateElement(view: ElementView, rotationDeg: number, commit: boolean): void {
    if (view instanceof PhotoView) {
      const photo = this.scenePhoto(view.id);
      if (photo) {
        const box = { ...photo.props, rotationDeg };
        if (commit) {
          this.commitFrame(view, box, true);
        } else {
          this.previewFrame(view, box, true);
        }
      }
    } else if (view instanceof TextView) {
      const text = this.sceneText(view.id);
      if (text) {
        const box = { ...text.props, rotationDeg };
        if (commit) {
          this.commitTextBox(view, box);
        } else {
          this.previewTextBox(view, box);
        }
      }
    } else {
      const shape = this.sceneShape(view.id);
      if (shape) {
        const box = { ...shape.props, rotationDeg };
        if (commit) {
          this.commitShapeBox(view, box);
        } else {
          this.previewShapeBox(view, box);
        }
      }
    }
  }

  /** Draws the helper lines of the scene across the visible part of the stage; reports the anchor. */
  private updateHelperLines(): void {
    const scale = this.stage.scaleX();
    const area = {
      x: -this.stage.x() / scale,
      y: -this.stage.y() / scale,
      width: this.stage.width() / scale,
      height: this.stage.height() / scale,
    };
    const selectedId = selectedHelperLineIdOf(this.scene?.selection ?? null);
    this.helperLines.update(this.scene?.helperLines ?? [], area, selectedId);
    this.updateHelperLineAnchor();
  }

  /** Reports the anchor of the selected helper line if it changed. */
  private updateHelperLineAnchor(): void {
    const anchor = this.computeHelperLineAnchor();
    if (!sameHelperLineAnchor(anchor, this.helperLineAnchor)) {
      this.helperLineAnchor = anchor;
      this.callbacks.onHelperLineAnchorChange(anchor);
    }
  }

  /** Like `computeToolbarAnchor` also called before the crop mode exists. */
  private computeHelperLineAnchor(): HelperLineAnchor | null {
    const id = selectedHelperLineIdOf(this.scene?.selection ?? null);
    if (id === null || !this.cropMode || this.cropMode.photoId !== null || this.editsLocked) {
      return null;
    }
    const line = this.helperLines.lineState(id);
    if (!line) {
      return null;
    }
    const originPx = line.orientation === 'vertical' ? this.stage.x() : this.stage.y();
    return { ...line, offsetPx: originPx + line.positionMm * this.stage.scaleX() };
  }

  /** A helper line drag starts: an unselected line is selected first. */
  private onHelperLineDragStart(id: string, cursor: string): void {
    this.navigator.setDragCursor(cursor);
    this.select({ kind: 'helperLine', id });
    this.updateHelperLineAnchor();
  }

  /**
   * One step of a helper line drag: the position for the pointer position `positionMm`, snapped to
   * the page and the elements within `SNAP_DISTANCE_PX` (at the current zoom); with
   * `Scene.snapToPhoto` a photo counts with its area inside the border. No snap with Alt/Option
   * held.
   */
  private dragHelperLine(line: HelperLine, positionMm: number, event: Event | undefined): number {
    const scene = this.scene;
    if (!scene) {
      return positionMm;
    }
    const targetsMm = isAltPressed(event)
      ? []
      : helperLineTargetsMm(
          line.orientation,
          scene.page,
          this.elementBounds(scene, scene.snapToPhoto),
        );
    return draggedHelperLinePositionMm(
      line,
      positionMm,
      scene.page,
      targetsMm,
      this.snapToleranceMm(),
    );
  }

  /**
   * Reports the new position of a dragged helper line if it differs from the scene. A cancelled drag
   * puts the line back.
   */
  private onHelperLineDragEnd(id: string, positionMm: number): void {
    if (this.touchGestures.cancelling) {
      this.updateHelperLines();
      return;
    }
    const line = this.scene?.helperLines.find((item) => item.id === id);
    if (line && line.positionMm !== positionMm) {
      this.callbacks.onHelperLineChange(id, positionMm);
    }
    this.updateHelperLineAnchor();
  }

  /**
   * Reports the toolbar anchor if it changed: bottom centre and bounds size of the selected
   * element, or `null` (see `RendererCallbacks.onToolbarAnchorChange`). Also called during
   * construction (zoom change of the navigator), before the crop mode exists.
   */
  private updateToolbarAnchor(): void {
    const anchor = this.computeToolbarAnchor();
    if (!sameAnchor(anchor, this.toolbarAnchor)) {
      this.toolbarAnchor = anchor;
      this.callbacks.onToolbarAnchorChange(anchor);
    }
  }

  private computeToolbarAnchor(): SelectionToolbarAnchor | null {
    const selection = this.scene?.selection ?? null;
    if (!selection || !this.cropMode || this.cropMode.photoId !== null || this.elementGesture) {
      return null;
    }
    const view = this.elementView(selection);
    return view ? selectionToolbarAnchorOf(view.group) : null;
  }

  /** The view of a selected photo, text or shape; none for a helper line (it has its own popup). */
  private elementView(selection: NonNullable<EditorSelection>): ElementView | undefined {
    switch (selection.kind) {
      case 'photo':
        return this.views.get(selection.id);
      case 'text':
        return this.textViews.get(selection.id);
      case 'shape':
        return this.shapeViews.get(selection.id);
      case 'helperLine':
        return undefined;
    }
  }

  /** A photo move starts: an unselected photo is selected first; scene updates keep the drag position. */
  private onPhotoDragStart(view: PhotoView): void {
    view.beginGesture();
    this.elementMotion.begin(view);
    this.startElementGesture();
    this.select({ kind: 'photo', id: view.id });
  }

  /**
   * One step of an element move: shifts the group so that per axis the nearest bounding-box
   * edge or centre lies on a helper line, or else the nearer edge on the snap grid, if that line is
   * within `SNAP_DISTANCE_PX` (at the current zoom). Free move on an axis without such a line, or
   * when Alt/Option is held. The grid takes the frame bounds; with `Scene.snapToPhoto` the helper
   * lines take the bounds of a photo's area inside the border.
   * Konva sets the drag position again from the pointer at the next step, so the shift does not add
   * up; the position of the last step is the one `dragend` commits.
   */
  private snapMove(view: ElementView, event: Event | undefined): void {
    const scene = this.scene;
    const targets = scene?.snapTargets ?? null;
    if (!scene || !targets || isAltPressed(event)) {
      return;
    }
    const box = view.frameBox();
    const gridRect = frameBounds(box);
    const lineRect =
      scene.snapToPhoto && view instanceof PhotoView
        ? areaBounds(box, view.photoArea(box.widthMm, box.heightMm))
        : gridRect;
    const { dx, dy } = snapRectDelta(lineRect, gridRect, targets, this.snapToleranceMm());
    if (dx !== 0 || dy !== 0) {
      view.group.move({ x: dx, y: dy });
    }
  }

  private onPhotoDragEnd(view: PhotoView): void {
    view.endGesture();
    this.commitFrame(view, view.frameBox(), true);
    this.endElementGesture();
  }

  /** A text move starts: an unselected text is selected first; scene updates keep the drag position. */
  private onTextDragStart(view: TextView): void {
    view.beginGesture();
    this.elementMotion.begin(view);
    this.startElementGesture();
    this.select({ kind: 'text', id: view.id });
  }

  private onTextDragEnd(view: TextView): void {
    view.endGesture();
    this.commitTextBox(view, view.textBox());
    this.endElementGesture();
  }

  /** A shape move starts: an unselected shape is selected first; scene updates keep the position. */
  private onShapeDragStart(view: ShapeView): void {
    view.beginGesture();
    this.elementMotion.begin(view);
    this.startElementGesture();
    this.select({ kind: 'shape', id: view.id });
  }

  private onShapeDragEnd(view: ShapeView): void {
    view.endGesture();
    this.commitShapeBox(view, view.frameBox());
    this.endElementGesture();
  }

  /** Live preview of a shape transform: redrawn with the box it would get (no scale). */
  private previewShapeBox(view: ShapeView, box: FrameBox): void {
    const shape = this.sceneShape(view.id);
    if (shape) {
      view.showProps(applyShapeBox(shape.props, box));
    }
  }

  /** Commits (or restores) a moved/transformed shape box, as `commitTextBox`. */
  private commitShapeBox(view: ShapeView, box: FrameBox): void {
    const shape = this.sceneShape(view.id);
    if (!shape) {
      return;
    }
    const props = this.touchGestures.cancelling ? shape.props : applyShapeBox(shape.props, box);
    this.showGestureResult(view, () => {
      view.showProps(props);
      this.shapeTransformer.refresh();
    });
    if (!sameShapeBox(props, shape.props)) {
      this.callbacks.onShapeChange(view.id, props);
    }
  }

  /** Shows the result of a gesture and lays the handles out again (`show`), then draws. */
  private showGestureResult(view: ElementView, show: () => void): void {
    if (!this.elementMotion.moves(view)) {
      // The motion was ended before (see `endLostGesture`), so the steps are not known.
      this.layer.markAllChanged();
    }
    this.layer.withoutContentChange(show);
    this.layer.requestDraw();
  }

  /** True if a resize handle of the selected photo or shape is at the point (container px). */
  private isResizeHandleAt(point: Point): boolean {
    const node = this.stage.getIntersection(point);
    return (
      node !== null &&
      (this.transformer.isResizeHandle(node) || this.shapeTransformer.isResizeHandle(node))
    );
  }

  /** Live preview of a transform: the photo is redrawn with the props it would get (no scale). */
  private previewFrame(view: PhotoView, box: FrameBox, keepAspect: boolean): void {
    const photo = this.scenePhoto(view.id);
    if (photo) {
      view.showProps(applyFrameBox(photo.props, box, photo.image, keepAspect));
    }
  }

  /**
   * Commits a moved/transformed frame (new props from the scene props, i.e. the state before the
   * gesture): draws the new props at once (no flicker until the owner sends
   * the next scene) and reports them if they differ from the scene. A cancelled gesture draws the
   * scene props again.
   */
  private commitFrame(view: PhotoView, box: FrameBox, keepAspect: boolean): void {
    const photo = this.scenePhoto(view.id);
    if (!photo) {
      return;
    }
    const props = this.touchGestures.cancelling
      ? photo.props
      : applyFrameBox(photo.props, box, photo.image, keepAspect);
    this.showGestureResult(view, () => {
      view.showProps(props);
      this.transformer.refresh();
    });
    if (!sameGeometry(props, photo.props)) {
      this.callbacks.onPhotoChange(view.id, props);
    }
  }

  /**
   * Live preview of a text transform: the text is redrawn with the box it would get. The side
   * handles' `scaleX` becomes the box width (scale reset to 1), so the text wraps again while the
   * handle moves and the font size stays.
   */
  private previewTextBox(view: TextView, box: TextBox): void {
    const text = this.sceneText(view.id);
    if (text) {
      view.showProps(applyTextBox(text.props, box));
    }
  }

  /**
   * Commits a moved/transformed text box (new props from the scene props): draws them at once and
   * reports them if the box differs from the scene. A cancelled gesture draws the scene props again.
   */
  private commitTextBox(view: TextView, box: TextBox): void {
    const text = this.sceneText(view.id);
    if (!text) {
      return;
    }
    const props = this.touchGestures.cancelling ? text.props : applyTextBox(text.props, box);
    this.showGestureResult(view, () => {
      view.showProps(props);
      this.textTransformer.refresh();
    });
    if (!sameTextBox(props, text.props)) {
      this.callbacks.onTextChange(view.id, props);
    }
  }
}

/** True if the native event of a drag step has the Alt (Option) key held. */
function isAltPressed(event: Event | undefined): boolean {
  return event !== undefined && 'altKey' in event && event.altKey === true;
}
