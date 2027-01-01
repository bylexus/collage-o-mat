// Konva rendering of a collage. Plain class without Angular; owned by `EditorCanvas`.
// Core + the used shapes only (smaller bundle than the full 'konva' entry).
import Konva from 'konva/lib/Core';
import type { HelperLine, PageSize } from '../../../core/models/collage';
import type { PhotoProps } from '../../../core/models/photo';
import type { ShapeProps } from '../../../core/models/shape';
import type { TextProps } from '../../../core/models/text';
import { photoArea } from '../border-geometry';
import { boxSnapLines, joinSnapLines, rectSnapLines } from '../geometry/object-edges';
import type { ObjectSnapLines } from '../geometry/object-edges';
import { snapRectDelta, withObjects } from '../geometry/snap-grid';
import type { SnapTargets } from '../geometry/snap-grid';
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
  SelectionToolbarAnchor,
  selectionToolbarAnchorOf,
} from './element-anchor';
import { ElementMotion } from './element-motion';
import { ElementSet } from './element-set';
import { elementGroupOf } from './element-view';
import type { ElementSelection, ElementView, ElementViewEvents } from './element-view';
import { FontLoader } from './font-loader';
import { HelperLinesView } from './helper-lines-view';
import { ImageCache } from './image-cache';
import { PageBackgroundView } from './page-background-view';
import { PhotoTransformer } from './photo-transformer';
import { PhotoView } from './photo-view';
import { PressGestureTracker } from './press-gesture';
import {
  applyShapeBox,
  applyTextBox,
  elementsByZ,
  sameSceneStructure,
  Scene,
  ScenePhoto,
  SceneShape,
  SceneElement,
  SceneText,
} from './scene';
import { snapRotationDeg } from './selection-transformer';
import type { TransformCallbacks } from './selection-transformer';
import { ShapeTransformer } from './shape-transformer';
import { ShapeView } from './shape-view';
import { StageNavigator } from './stage-navigator';
import { TextTransformer } from './text-transformer';
import { TextView } from './text-view';
import { ElementGesture, TouchGestures } from './touch-gestures';
import { ViewLayer } from './view-layer';
import { ViewMotion } from './view-motion';
import { pageRect } from '../geometry/rect';
import type { Point, Rect } from '../geometry/rect';
import { areaBounds, boxContains, frameBounds, unionRects } from './viewport';
import { sameData } from '../../../shared/helpers';

export type { Scene, ScenePhoto, SceneShape, SceneText } from './scene';
export type { CropModeState } from './crop-mode';
export type { HelperLineAnchor, SelectionToolbarAnchor } from './element-anchor';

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
 *   changes made here are reported to it (`updateElement`, `markAllChanged`).
 * - `ElementMotion`: draws the steps of a drag, rotation or resize of an element without the others.
 * - `TouchGestures`: two fingers move and zoom the view; the second finger cancels what the first
 *   one does (the element goes back, no commit). A turn of two fingers on the selected photo, text
 *   or shape rotates it around its centre (snaps as the rotation handle; not in crop, swap and pick
 *   mode).
 * - `PhotoTransformer`: handles on the selected photo (rotate, resize; a resize snaps to the
 *   scene's snap grid and helper lines and, with `snapToObjects`, to the edges of the other elements
 *   and the page near them; with `snapToPhoto` the helper lines and with `objectsSnapToPhoto` the
 *   object edges take the edges of the photo area).
 * - `TextTransformer`: handles on the selected text (rotate, box width).
 * - `ShapeTransformer`: handles on the selected shape (rotate, resize; as for photos).
 * - `PhotoView` / `TextView` / `ShapeView` drag events: move (an unselected element is selected first); a
 *   bounding-box edge or centre near a helper line or (with `Scene.snapToObjects`) an edge near an
 *   edge or the centre near an edge or the centre of another element or the page, or else an edge near a line of
 *   the snap grid, snaps to it at each step (Alt/Option held: free move). With `Scene.snapToPhoto` the helper lines and
 *   with `Scene.objectsSnapToPhoto` the object edges and centres take a photo's area inside the
 *   border; the grid takes the frame.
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
  private readonly viewsByGroup = new WeakMap<Konva.Node, ElementView>();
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
  private readonly shapeTransformer: ShapeTransformer;
  private readonly photos: ElementSet<PhotoView, ScenePhoto>;
  private readonly texts: ElementSet<TextView, SceneText>;
  private readonly shapes: ElementSet<ShapeView, SceneShape>;
  /** The elements by kind, for all that is the same for each kind. */
  private readonly sets: Record<ElementSelection['kind'], ElementSet<ElementView, SceneElement>>;
  /** Moves of the elements (the same for all kinds). */
  private readonly dragEvents: ElementViewEvents = {
    onDragStart: (view) => this.onDragStart(view),
    onDragMove: (view, event) => this.snapMove(view, event),
    onDragEnd: (view) => this.onDragEnd(view),
  };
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
  /**
   * Edges and centres of the page and of all elements but the active one, from the start of a drag or
   * transform to its end; `null` without a gesture or if the scene does not snap to objects.
   */
  private snapObjects: ObjectSnapLines | null = null;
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
    // Rotation and resize with the handles (the same for all kinds).
    const transforms: TransformCallbacks = {
      onTransformStart: (view) => {
        this.elementMotion.begin(view);
        this.setSnapObjects(this.snapObjectsFor(view));
      },
      onTransform: (view, box, keepAspect) => {
        this.startElementGesture();
        this.previewBox(view, box, keepAspect);
      },
      onTransformEnd: (view, box, keepAspect) => {
        this.commitBox(view, box, keepAspect);
        this.endElementGesture();
      },
    };
    this.transformer = new PhotoTransformer(this.layer, this.gestures, transforms);
    this.photos = new ElementSet(this.transformer, {
      applyBox: ({ props, image }, box, keepAspect) => applyFrameBox(props, box, image, keepAspect),
      onChange: callbacks.onPhotoChange,
    });
    this.texts = new ElementSet(new TextTransformer(this.layer, this.gestures, transforms), {
      applyBox: ({ props }, box) => applyTextBox(props, box),
      onChange: callbacks.onTextChange,
    });
    this.shapeTransformer = new ShapeTransformer(this.layer, this.gestures, transforms);
    this.shapes = new ElementSet(this.shapeTransformer, {
      applyBox: ({ props }, box) => applyShapeBox(props, box),
      onChange: callbacks.onShapeChange,
    });
    this.sets = { photo: this.photos, text: this.texts, shape: this.shapes };
    this.cropMode = new CropMode(this.layer, this.gestures, {
      onCommit: callbacks.onPhotoChange,
      onStateChange: (state) => this.onCropModeChange(state),
    });
    this.elementMotion = new ElementMotion(
      this.layer,
      new Set([this.helperLines.group, ...this.allSets.map((set) => set.transformer.node)]),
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
    this.updateSnapTargets();
    this.transformer.setSnapToPhoto(scene.snapToPhoto, scene.objectsSnapToPhoto);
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

  /** Page position (mm) of the view centre; `null` while the stage has no size. */
  viewCentre(): Point | null {
    return this.navigator.viewCentre();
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
   * Pick mode on/off: no element can be moved, a selected element keeps its selection frame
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
    const view = this.photos.view(photoId);
    const photo = this.photos.element(photoId);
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
    this.allSets.forEach((set) => set.destroy());
    this.fonts.destroy();
    this.images.clear();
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
      ...this.texts.views.map((view) => frameBounds(view.frameBox())),
      ...scene.shapes.map((shape) => frameBounds(shape.props)),
    ];
  }

  /** What a moved or resized element snaps to now; `null`: nothing. */
  private get snapTargets(): SnapTargets | null {
    const targets = this.scene?.snapTargets ?? null;
    return this.snapObjects ? withObjects(targets, this.snapObjects) : targets;
  }

  /** Gives the current snap targets to the resize handles (also in a gesture). */
  private updateSnapTargets(): void {
    const targets = this.snapTargets;
    this.transformer.setSnapTargets(targets);
    this.shapeTransformer.setSnapTargets(targets);
  }

  private setSnapObjects(objects: ObjectSnapLines | null): void {
    this.snapObjects = objects;
    this.updateSnapTargets();
  }

  /**
   * The edges and centres the active element can snap to: of the page and of all other elements, or
   * `null` if the scene does not snap to objects.
   */
  private snapObjectsFor(active: ElementView): ObjectSnapLines | null {
    const scene = this.scene;
    if (!scene?.snapToObjects) {
      return null;
    }
    const others = this.allSets.flatMap((set) => set.views).filter((view) => view !== active);
    return joinSnapLines([
      rectSnapLines(pageRect(scene.page)),
      ...others.map((view) => this.snapLinesOf(view, scene)),
    ]);
  }

  /**
   * The edges and the centre of an element as it is drawn; with `Scene.objectsSnapToPhoto` those of a
   * photo's area.
   */
  private snapLinesOf(view: ElementView, scene: Scene): ObjectSnapLines {
    const box = view.frameBox();
    return scene.objectsSnapToPhoto && view instanceof PhotoView
      ? boxSnapLines(box, view.photoArea(box.widthMm, box.heightMm))
      : boxSnapLines(box);
  }

  /** The snap distance (mm) at the current zoom. */
  private snapToleranceMm(): number {
    return SNAP_DISTANCE_PX / this.stage.scaleX();
  }

  private get allSets(): ElementSet<ElementView, SceneElement>[] {
    return Object.values(this.sets);
  }

  /** The elements of the same kind as the view. */
  private setOf(view: ElementView): ElementSet<ElementView, SceneElement> {
    return this.sets[view.selection.kind];
  }

  /** The view of the photo, text or shape that contains the node. */
  private viewAt(target: Konva.Node): ElementView | undefined {
    const group = elementGroupOf(target);
    return group ? this.viewsByGroup.get(group) : undefined;
  }

  /** The element under a click target: a photo, text, shape or helper line, or nothing (`null`). */
  private selectionOf(target: Konva.Node): EditorSelection {
    const view = this.viewAt(target);
    if (view) {
      return view.selection;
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
    this.photos.setElements(scene.photos);
    for (const photo of scene.photos) {
      const view = this.photos.view(photo.id) ?? this.createPhoto(photo);
      view.setDefaults(scene.defaultBorder, scene.defaultShadow);
      this.updateElement(view, photo.props, scene.page);
    }
  }

  /** As `syncPhotos` for texts; also requests their fonts and the images of their image fills. */
  private syncTexts(scene: Scene): void {
    this.texts.setElements(scene.texts);
    for (const text of scene.texts) {
      const view =
        this.texts.view(text.id) ??
        this.addView(this.texts, new TextView(text.id, this.dragEvents));
      this.syncFillImage(view, text.imageFile);
      this.updateElement(view, text.props, scene.page);
      this.fonts.request(view.fontFace);
    }
  }

  /** As `syncPhotos` for shapes; also requests the images of their image fills. */
  private syncShapes(scene: Scene): void {
    this.shapes.setElements(scene.shapes);
    for (const shape of scene.shapes) {
      const view =
        this.shapes.view(shape.id) ??
        this.addView(this.shapes, new ShapeView(shape.id, this.dragEvents));
      this.syncFillImage(view, shape.imageFile);
      this.updateElement(view, shape.props, scene.page);
    }
  }

  private syncFillImage(view: TextView | ShapeView, file: SceneText['imageFile']): void {
    view.setImage(file ? this.images.get(file.photoId, file.url) : null);
  }

  /**
   * Shows the scene props on an element and reports the areas where the element was and is. Nothing
   * to report if it shows these props already, or in a gesture (see `ElementMotion`).
   */
  private updateElement<P>(view: ElementView<P>, props: P, page: PageSize): void {
    const report = !this.elementMotion.moves(view) && !sameData(view.shownProps, props);
    if (report) {
      this.layer.markChanged(view.group, view.visualBounds());
    }
    this.layer.withoutContentChange(() => view.update(props, page));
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
    for (const { kind, element } of elementsByZ(scene)) {
      this.sets[kind].view(element.id)?.group.moveToTop();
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
      this.cropMode.sync(this.photos.view(photoId), this.photos.element(photoId));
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
    for (const view of this.allSets.flatMap((set) => set.views)) {
      view.setDraggable(!cropping && !this.editsLocked);
    }
    // In the pick mode the pointer goes through the texts and shapes to the photos below.
    for (const view of [...this.texts.views, ...this.shapes.views]) {
      view.group.listening(!this.pickMode);
    }
    this.helperLines.setListening(!cropping && !this.editsLocked);
    const selection = cropping ? null : (this.scene?.selection ?? null);
    const selected = selection ? this.elementView(selection) : undefined;
    for (const set of this.allSets) {
      // The swap mode shows only the frame of the source photo.
      const shown = set === this.sets.photo || !this.swapMode;
      set.transformer.setHandlesEnabled(!this.editsLocked);
      set.transformer.attach(selected && shown && this.setOf(selected) === set ? selected : null);
    }
    this.cropMode.raise();
    this.helperLines.group.moveToTop();
    this.allSets.forEach((set) => set.transformer.refresh());
    this.layer.batchDraw();
  }

  private createPhoto(photo: ScenePhoto): PhotoView {
    const view = this.addView(this.photos, new PhotoView(photo.id, this.dragEvents));
    view.setImage(this.images.get(photo.id, photo.url));
    return view;
  }

  /** Puts a new view on the layer. */
  private addView<V extends ElementView>(set: ElementSet<V, SceneElement>, view: V): V {
    this.layer.add(view.group);
    set.addView(view);
    this.viewsByGroup.set(view.group, view);
    return view;
  }

  private onImageLoaded(photoId: number, image: HTMLImageElement): void {
    const view = this.photos.view(photoId);
    if (view) {
      view.setImage(image);
      // The crop mode overlay shows the source image too.
      this.cropMode.redraw();
    }
    const isBackground = photoId === this.backgroundPhotoId;
    if (isBackground) {
      this.background.setImage(image);
    }
    let isFill = false;
    for (const set of [this.texts, this.shapes]) {
      for (const { id, imageFile } of set.elements) {
        if (imageFile?.photoId === photoId) {
          set.view(id)?.setImage(image);
          isFill = true;
        }
      }
    }
    if (view || isBackground || isFill) {
      this.layer.markAllChanged();
      this.layer.batchDraw();
    }
  }

  /** A web font has loaded (`null`: any face may have changed): texts with that face wrap again. */
  private onFontLoaded(face: string | null): void {
    let changed = false;
    for (const view of this.texts.views) {
      if (face === null || view.fontFace === face) {
        view.relayout();
        changed = true;
      }
    }
    if (changed) {
      this.layer.markAllChanged();
      this.texts.transformer.refresh();
      this.layer.batchDraw();
      // A new font can change the text box height.
      this.updateToolbarAnchor();
    }
  }

  private onClick(target: Konva.Node): void {
    if (this.gestures.wasGesture() || this.allSets.some((set) => set.transformer.owns(target))) {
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
    const view = this.viewAt(target);
    if (view instanceof PhotoView && view.id !== selectedPhotoIdOf(this.scene?.selection ?? null)) {
      this.callbacks.onSwapTarget(view.id);
    }
  }

  /** Pick mode: a click on a photo reports it; other clicks do nothing. */
  private onPickClick(target: Konva.Node): void {
    const view = this.viewAt(target);
    if (view instanceof PhotoView) {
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
    const view = this.viewAt(target);
    if (view instanceof PhotoView) {
      this.startCropMode(view.id);
    } else if (view instanceof TextView) {
      this.select(view.selection);
      this.callbacks.onTextEditRequest(view.id);
    } else if (view instanceof ShapeView) {
      this.select(view.selection);
      this.callbacks.onShapeEditRequest(view.id);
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
   * the toolbar again. The other objects are no snap targets any more.
   */
  private endElementGesture(): void {
    this.elementMotion.end();
    this.setSnapObjects(null);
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
    const element = this.setOf(view).element(view.selection.id);
    if (!element) {
      return;
    }
    // The scene has no height for a text.
    const box = { ...view.frameBox(), ...element.props, rotationDeg };
    if (commit) {
      this.commitBox(view, box, true);
    } else {
      this.previewBox(view, box, true);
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
    if (!sameData(anchor, this.helperLineAnchor)) {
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
    if (!sameData(anchor, this.toolbarAnchor)) {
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
    return selection.kind === 'helperLine'
      ? undefined
      : this.sets[selection.kind].view(selection.id);
  }

  /** A move starts: an unselected element is selected first; scene updates keep the drag position. */
  private onDragStart(view: ElementView): void {
    view.beginGesture();
    this.elementMotion.begin(view);
    this.setSnapObjects(this.snapObjectsFor(view));
    this.startElementGesture();
    this.select(view.selection);
  }

  /**
   * One step of an element move: shifts the group so that per axis the nearest bounding-box
   * edge or centre lies on a helper line, the nearest edge (rotated: corner) on an object edge or the
   * centre on an object edge or centre, or else the nearer edge on the snap grid, if that target is within
   * `SNAP_DISTANCE_PX` (at the current zoom). Free move on an axis without such a target, or when
   * Alt/Option is held. The grid takes the frame bounds; with `Scene.snapToPhoto` the helper lines and with
   * `Scene.objectsSnapToPhoto` the object edges and centres take a photo's area inside the border.
   * Konva sets the drag position again from the pointer at the next step, so the shift does not add
   * up; the position of the last step is the one `dragend` commits.
   */
  private snapMove(view: ElementView, event: Event | undefined): void {
    const scene = this.scene;
    const targets = this.snapTargets;
    if (!scene || !targets || isAltPressed(event)) {
      return;
    }
    const box = view.frameBox();
    const gridRect = frameBounds(box);
    const lineRect =
      scene.snapToPhoto && view instanceof PhotoView
        ? areaBounds(box, view.photoArea(box.widthMm, box.heightMm))
        : gridRect;
    const { dx, dy } = snapRectDelta(
      lineRect,
      gridRect,
      this.snapLinesOf(view, scene),
      targets,
      this.snapToleranceMm(),
    );
    if (dx !== 0 || dy !== 0) {
      view.group.move({ x: dx, y: dy });
    }
  }

  private onDragEnd(view: ElementView): void {
    view.endGesture();
    this.commitBox(view, view.frameBox(), true);
    this.endElementGesture();
  }

  /**
   * Live preview of a transform: the element is redrawn with the props it would get (scale reset to
   * 1), so a text wraps again and the crop of a photo follows while a handle moves.
   */
  private previewBox(view: ElementView, box: FrameBox, keepAspect: boolean): void {
    const set = this.setOf(view);
    const element = set.element(view.selection.id);
    if (element) {
      view.showProps(set.rules.applyBox(element, box, keepAspect));
    }
  }

  /**
   * Commits a moved/transformed box (new props from the scene props, i.e. the state before the
   * gesture): draws the new props at once (no flicker until the owner sends the next scene) and
   * reports them if they differ from the scene. A cancelled gesture draws the scene props again.
   */
  private commitBox(view: ElementView, box: FrameBox, keepAspect: boolean): void {
    const { rules, transformer } = this.setOf(view);
    const element = this.setOf(view).element(view.selection.id);
    if (!element) {
      return;
    }
    const props = this.touchGestures.cancelling
      ? element.props
      : rules.applyBox(element, box, keepAspect);
    this.showGestureResult(view, () => {
      view.showProps(props);
      transformer.refresh();
    });
    if (!sameData(props, element.props)) {
      rules.onChange(element.id, props);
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
}

/** True if the native event of a drag step has the Alt (Option) key held. */
function isAltPressed(event: Event | undefined): boolean {
  return event !== undefined && 'altKey' in event && event.altKey === true;
}
