import { HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, inject, Injectable, signal, WritableSignal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CollageApi } from '../../core/api/collage.api';
import { PhotoApi } from '../../core/api/photo.api';
import {
  BorderSettings,
  CollageSettings,
  DisplayUnit,
  HelperLineOrientation,
  normalizeSettings,
  defaultImageFill,
  ElementFillSettings,
  SaveLayoutRequest,
} from '../../core/models/collage';
import {
  imageOrientation,
  isPlaced,
  Photo,
  PhotoAdjust,
  PhotoProps,
} from '../../core/models/photo';
import type { Shadow } from '../../core/models/shadow';
import type { CollageShape, ShapeKind, ShapeProps } from '../../core/models/shape';
import { CollageText, TextProps } from '../../core/models/text';
import { ConfirmService } from '../../shared/confirm-dialog/confirm.service';
import { errorMessage } from '../../shared/error-message';
import { NotificationService } from '../../shared/notification.service';
import { newUuid, sameData } from '../../shared/helpers';
import {
  ArrangePhoto,
  arrangePhotos,
  FrameMap,
  nextBesidePageIndex,
  placeAt,
  placeBesidePage,
  resolveCentrePhotoId,
} from './arrange/arrange';
import { AutoSaver } from './auto-saver';
import { ExportContent } from './export/page-export';
import { coverCrop, imageAspect } from './geometry/crop';
import { FrameRatio, withFrameRatio } from './geometry/frame-ratio';
import { turnedImageSize } from './geometry/image-orientation';
import { newHelperLinePositionMm } from './helper-lines/helper-lines';
import { PreloadedImages, renderThumbnail } from './canvas/page-image-renderer';
import type { Point } from './geometry/rect';
import { ThumbnailUpdater } from './thumbnail-updater';
import {
  LayoutSnapshot,
  restoreSnapshot,
  takeSnapshot,
  withoutMissingFillPhotos,
} from './layout-snapshot';
import { isNeutralAdjust } from './canvas/adjusted-image';
import { hasBorderOverride, normalizePhotoBorder } from './photo-border';
import { hasShadowOverride, sameElementProps, sameShadow } from './shadow';
import {
  EditorSelection,
  sameSelection,
  selectedHelperLineIdOf,
  selectedPhotoIdOf,
  selectedShapeIdOf,
  selectedTextIdOf,
} from './selection';
import { swapFrames, takeOverFrame } from './swap-frames';
import { newShapeProps, normalizeShape } from './shape-props';
import { isBlankText, newTextProps, normalizeText } from './text-props';
import { UndoHistory } from './history';
import { backZ, frontZ, nextFrontZ, shiftToFront } from './z-order';

/** Identity of the edited collage. */
interface EditorCollage {
  id: number;
  name: string;
}

/** Result of `EditorStore.load`. */
type EditorLoadResult = 'loaded' | 'notFound' | 'failed';

/** An own border (or `null` = the collage default) shown on the canvas before it is committed. */
interface BorderPreview {
  photoId: number;
  border: BorderSettings | null;
}

/** An own shadow (or `null` = the collage default) shown on the canvas before it is committed. */
interface ShadowPreview {
  photoId: number;
  shadow: Shadow | null;
}

/** An adjustment (or `null` = none) shown on the canvas before it is committed (slider moving). */
interface AdjustPreview {
  photoId: number;
  adjust: PhotoAdjust | null;
}

/** The texts or the shapes of the collage. */
interface ElementList<P> {
  kind: 'text' | 'shape';
  elements: WritableSignal<readonly { id: string; props: P }[]>;
}

/** Centre and z of an element. */
interface ElementPlace {
  cxMm: number;
  cyMm: number;
  z: number;
}

/** Default text of a new overlay text. */
const NEW_TEXT = $localize`:@@editor.text.defaultText:Text`;

/** New z of an element from its z and the z of all other elements; `null` = no change. */
type RestackRule = (z: number, others: readonly number[]) => number | null;

/**
 * State of the editor of one collage (provided by the editor page, lives as long as the page).
 * Holds settings, photos, overlay texts, shapes and the selection in signals. Every committed change goes
 * through `commit()`: it is recorded for undo/redo and saved by the auto-save (full layout).
 * A photo is on the canvas (placed) or only in the photo stash (`props` is `{}`). Arrangements
 * overwrite the frames of all placed photos (texts and shapes stay); they ask first if the current layout may
 * contain work of the user (see `layoutIsArrangement`). Deleting a photo is not undoable (the file
 * is deleted at once); removing it from the canvas, adding and deleting texts and shapes, and
 * duplicating an element is (the file of a duplicated photo stays in the stash).
 */
@Injectable()
export class EditorStore {
  private readonly collageApi = inject(CollageApi);
  private readonly photoApi = inject(PhotoApi);
  private readonly confirm = inject(ConfirmService);
  private readonly notification = inject(NotificationService);

  private readonly collageSignal = signal<EditorCollage | null>(null);
  private readonly settingsSignal = signal<CollageSettings | null>(null);
  private readonly photosSignal = signal<readonly Photo[]>([]);
  private readonly textsSignal = signal<readonly CollageText[]>([]);
  private readonly shapesSignal = signal<readonly CollageShape[]>([]);
  private readonly selectionSignal = signal<EditorSelection>(null);
  private readonly loadErrorSignal = signal<string | null>(null);
  private readonly copyingPhotoSignal = signal(false);
  private readonly borderPreviewSignal = signal<BorderPreview | null>(null);
  private readonly shadowPreviewSignal = signal<ShadowPreview | null>(null);
  private readonly adjustPreviewSignal = signal<AdjustPreview | null>(null);
  /** Text shown on the canvas before it is committed (panel edit in progress). */
  private readonly textPreviewSignal = signal<CollageText | null>(null);
  /** Shape shown on the canvas before it is committed (edit in progress). */
  private readonly shapePreviewSignal = signal<CollageShape | null>(null);
  /** Settings shown on the canvas before they are committed (colour picker open). */
  private readonly settingsPreviewSignal = signal<CollageSettings | null>(null);

  /** The texts and the shapes for the operations that are the same for both. */
  private readonly textList: ElementList<TextProps> = {
    kind: 'text',
    elements: this.textsSignal,
  };
  private readonly shapeList: ElementList<ShapeProps> = {
    kind: 'shape',
    elements: this.shapesSignal,
  };

  /** `null` until loaded. */
  readonly collage = this.collageSignal.asReadonly();
  /** `null` until loaded. */
  readonly settings = this.settingsSignal.asReadonly();
  /**
   * Settings as the canvas draws them: the settings preview if there is one, else `settings`. Not
   * saved and not part of the undo history.
   */
  readonly displayedSettings = computed(
    () => this.settingsPreviewSignal() ?? this.settingsSignal(),
  );
  /** Photos in import order (id ascending). */
  readonly photos = this.photosSignal.asReadonly();
  /** The selected element (photo, text, shape, helper line or nothing). */
  readonly selection = this.selectionSignal.asReadonly();
  /** Id of the selected photo; `null` if no photo is selected. */
  readonly selectedPhotoId = computed(() => selectedPhotoIdOf(this.selectionSignal()));
  /**
   * Photos as the canvas draws them: `photos` with the border, shadow and adjustment previews
   * applied. Not saved and not part of the undo history.
   */
  readonly displayedPhotos = computed(() =>
    withAdjustPreview(
      withShadowPreview(
        withBorderPreview(this.photosSignal(), this.borderPreviewSignal()),
        this.shadowPreviewSignal(),
      ),
      this.adjustPreviewSignal(),
    ),
  );
  /**
   * Texts as the canvas draws them: the overlay texts with the text preview applied. Not saved and not
   * part of the undo history.
   */
  readonly displayedTexts = computed(() =>
    withPreview(this.textsSignal(), this.textPreviewSignal()),
  );
  /** Shapes as the canvas draws them, as `displayedTexts`. */
  readonly displayedShapes = computed(() =>
    withPreview(this.shapesSignal(), this.shapePreviewSignal()),
  );
  /** The selected shape with its committed props; `null` if no shape is selected. */
  readonly selectedShape = computed(() => {
    const id = selectedShapeIdOf(this.selectionSignal());
    return id === null ? null : (this.shapesSignal().find((shape) => shape.id === id) ?? null);
  });
  /** The selected photo; `null` if no photo is selected. */
  readonly selectedPhoto = computed(
    () => this.photosSignal().find((photo) => photo.id === this.selectedPhotoId()) ?? null,
  );
  /** The selected text with its committed props; `null` if no text is selected. */
  readonly selectedText = computed(() => {
    const id = selectedTextIdOf(this.selectionSignal());
    return id === null ? null : (this.textsSignal().find((text) => text.id === id) ?? null);
  });
  /** The selected helper line; `null` if none is selected, it is gone or the lines are off. */
  readonly selectedHelperLine = computed(() => {
    const id = selectedHelperLineIdOf(this.selectionSignal());
    const helperLines = this.settingsSignal()?.helperLines;
    if (id === null || !helperLines?.enabled) {
      return null;
    }
    return helperLines.lines.find((line) => line.id === id) ?? null;
  });
  /** True if at least one placed photo has an own border (not the collage default). */
  readonly hasBorderOverrides = computed(() =>
    this.photosSignal().some((photo) => isPlaced(photo.props) && hasBorderOverride(photo.props)),
  );
  /** True if at least one placed photo has an own shadow (not the collage default). */
  readonly hasShadowOverrides = computed(() =>
    this.photosSignal().some((photo) => isPlaced(photo.props) && hasShadowOverride(photo.props)),
  );
  /** The photos on the canvas (on or beside the page) in import order. */
  readonly placedPhotos = computed(() =>
    this.photosSignal().filter((photo) => isPlaced(photo.props)),
  );
  /** True if at least one photo is on the canvas. */
  readonly hasPlacedPhotos = computed(() => this.placedPhotos().length > 0);
  /** Error text if loading failed for another reason than "not found". */
  readonly loadError = this.loadErrorSignal.asReadonly();
  /** A photo copy is running (see `copyPhoto` and `duplicatePhoto`). */
  readonly copyingPhoto = this.copyingPhotoSignal.asReadonly();
  /**
   * What an export renders: the committed layout (no previews, no selection); `null` until the
   * collage is loaded.
   */
  readonly exportContent = computed<ExportContent | null>(() => {
    const collage = this.collageSignal();
    const settings = this.settingsSignal();
    if (!collage || !settings) {
      return null;
    }
    return {
      collageId: collage.id,
      settings,
      photos: this.photosSignal(),
      texts: this.textsSignal(),
      shapes: this.shapesSignal(),
    };
  });

  private readonly autoSaver = new AutoSaver(
    () => this.saveLayout(),
    (err) =>
      this.notification.error(
        errorMessage(err, $localize`:@@editor.save.error:The changes could not be saved.`),
      ),
  );
  readonly saveStatus = this.autoSaver.status;
  /** True while changes are not saved yet (pending, saving or failed). */
  readonly hasUnsavedChanges = computed(() => this.saveStatus() !== 'saved');

  private readonly history = new UndoHistory<LayoutSnapshot>();
  readonly canUndo = this.history.canUndo;
  readonly canRedo = this.history.canRedo;

  /** Source images that the editor canvas has loaded (set by the page; see `setThumbnailImages`). */
  private thumbnailImages: () => PreloadedImages = () => new Map();
  /** The stored thumbnail is missing or older than the last change (from `load`). */
  private thumbnailStale = false;
  /**
   * Background thumbnail job: renders the committed layout (`exportContent`) and uploads it. Not
   * part of the undo history and of the save status; errors are only logged.
   */
  private readonly thumbnails = new ThumbnailUpdater({
    render: async () => {
      const content = this.exportContent();
      return content ? renderThumbnail(content, this.thumbnailImages()) : null;
    },
    upload: (blob, keepalive) => {
      const id = this.requireCollage().id;
      return keepalive
        ? this.collageApi.uploadThumbnailKeepalive(id, blob)
        : firstValueFrom(this.collageApi.uploadThumbnail(id, blob));
    },
  });

  /**
   * True if the frames are the result of an arrangement in this editor session, so a new
   * arrangement loses no work of the user. False after loading (the stored layout may contain
   * manual changes), after a manual change and after undo/redo.
   */
  private layoutIsArrangement = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      // After the dispose, the save of the flush does not start a thumbnail update any more (the
      // leave guard has done it; else the next editor open finds the thumbnail stale).
      this.thumbnails.dispose();
      void this.autoSaver.flush();
    });
  }

  /** Loads the collage. Must be called once, before any other method. */
  async load(id: number): Promise<EditorLoadResult> {
    if (!Number.isInteger(id) || id <= 0) {
      return 'notFound';
    }
    try {
      const detail = await firstValueFrom(this.collageApi.get(id));
      this.collageSignal.set({ id: detail.id, name: detail.name });
      this.settingsSignal.set(normalizeSettings(detail.settings));
      this.photosSignal.set(detail.photos.map(normalizePhotoBorder));
      this.textsSignal.set((detail.texts ?? []).map(normalizeText));
      this.shapesSignal.set((detail.shapes ?? []).map(normalizeShape));
      this.history.reset(this.snapshot());
      this.thumbnailStale =
        detail.thumbnailUpdatedAt === null ||
        Date.parse(detail.thumbnailUpdatedAt) < Date.parse(detail.updatedAt);
      return 'loaded';
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 404) {
        return 'notFound';
      }
      this.loadErrorSignal.set(
        errorMessage(err, $localize`:@@editor.loadError:Could not load the collage.`),
      );
      return 'failed';
    }
  }

  /**
   * Sets where the thumbnail job gets the source images that are loaded already (the editor
   * canvas), so they are not loaded again.
   */
  setThumbnailImages(images: () => PreloadedImages): void {
    this.thumbnailImages = images;
  }

  /**
   * Editor open, once all canvas images are loaded: updates the thumbnail if it was missing or
   * older than the last change when the collage was loaded. Only the first call does something.
   */
  updateThumbnailIfStale(): void {
    if (!this.thumbnailStale) {
      return;
    }
    this.thumbnailStale = false;
    this.thumbnails.markChanged();
    void this.thumbnails.updateNow();
  }

  /** Page hidden: updates the thumbnail now if it is not up to date (keepalive upload). */
  updateThumbnailOnHide(): void {
    void this.thumbnails.updateNow({ keepalive: true });
  }

  /** True if the layout is not saved or the thumbnail does not show the last saved change. */
  hasPendingLeaveWork(): boolean {
    return this.hasUnsavedChanges() || this.thumbnails.hasChanges();
  }

  /**
   * Before a package export: saves the unsaved changes and updates the thumbnail now. Resolves
   * `false` if the changes are still not saved (a failed thumbnail is only logged).
   */
  async saveChanges(): Promise<boolean> {
    await this.saveAndUpdateThumbnail();
    return !this.hasUnsavedChanges();
  }

  /**
   * Editor leave: saves the unsaved changes, then updates the thumbnail if needed. Resolves when
   * done; save errors are shown by the auto-save, thumbnail errors are only logged.
   */
  async saveAndUpdateThumbnail(): Promise<void> {
    await this.autoSaver.flush();
    await this.thumbnails.updateNow();
  }

  /**
   * Shows settings on the canvas without committing them (colour picker open). The next commit,
   * undo/redo or selection change removes the preview.
   */
  previewSettings(settings: CollageSettings): void {
    this.settingsPreviewSignal.set(settings);
  }

  /** Replaces the collage settings (does not re-arrange). */
  updateSettings(settings: CollageSettings): void {
    this.settingsSignal.set(settings);
    this.commit();
  }

  /**
   * Adds a helper line (see `newHelperLinePositionMm`), switches the helper lines on and selects
   * the line. One undo step. `viewCentre` is the centre of the visible canvas area in page mm (`null`:
   * no view yet). Returns the id of the line.
   */
  addHelperLine(orientation: HelperLineOrientation, viewCentre: Point | null): string {
    const settings = this.requireSettings();
    const { lines } = settings.helperLines;
    const id = newUuid();
    const positionMm = newHelperLinePositionMm(lines, orientation, settings.page, viewCentre);
    this.settingsSignal.set({
      ...settings,
      helperLines: {
        ...settings.helperLines,
        enabled: true,
        lines: [...lines, { id, orientation, positionMm }],
      },
    });
    this.select({ kind: 'helperLine', id });
    this.commit();
    return id;
  }

  /**
   * Moves a helper line (one undo step). Does nothing if the line is gone or the position is
   * unchanged or not finite.
   */
  updateHelperLine(id: string, positionMm: number): void {
    const settings = this.requireSettings();
    const { helperLines } = settings;
    const line = helperLines.lines.find((item) => item.id === id);
    if (!line || line.positionMm === positionMm || !Number.isFinite(positionMm)) {
      return;
    }
    const lines = helperLines.lines.map((item) => (item === line ? { ...item, positionMm } : item));
    this.updateSettings({ ...settings, helperLines: { ...helperLines, lines } });
  }

  /** Deletes a helper line (no confirm; one undo step). */
  deleteHelperLine(id: string): void {
    const settings = this.requireSettings();
    const { helperLines } = settings;
    if (!helperLines.lines.some((line) => line.id === id)) {
      return;
    }
    const lines = helperLines.lines.filter((line) => line.id !== id);
    this.settingsSignal.set({ ...settings, helperLines: { ...helperLines, lines } });
    this.deselectGoneHelperLine();
    this.commit();
  }

  /**
   * Switches the helper lines on or off (one undo step); the lines are kept. Off: a selected line
   * is deselected.
   */
  setHelperLinesEnabled(enabled: boolean): void {
    const settings = this.requireSettings();
    if (settings.helperLines.enabled !== enabled) {
      this.settingsSignal.set({ ...settings, helperLines: { ...settings.helperLines, enabled } });
      this.deselectGoneHelperLine();
      this.commit();
    }
  }

  /**
   * Sets the edge of a photo that snaps to the helper lines (one undo step): the visible photo
   * inside the border (on) or the outer border (off). Does not switch the lines on.
   */
  setHelperLinesSnapToPhoto(on: boolean): void {
    const settings = this.requireSettings();
    if (settings.helperLines.snapToPhoto !== on) {
      this.settingsSignal.set({
        ...settings,
        helperLines: { ...settings.helperLines, snapToPhoto: on },
      });
      this.commit();
    }
  }

  /**
   * Sets the display unit of the editor lengths. Saved, but not an undo step (undo/redo keep the
   * current unit).
   */
  setDisplayUnit(displayUnit: DisplayUnit): void {
    const settings = this.requireSettings();
    if (settings.displayUnit === displayUnit) {
      return;
    }
    this.settingsSignal.set({ ...settings, displayUnit });
    this.autoSaver.schedule();
  }

  /** Selects an element (or nothing); a changed selection removes the previews. */
  select(selection: EditorSelection): void {
    if (sameSelection(selection, this.selectionSignal())) {
      return;
    }
    this.clearPreviews();
    this.selectionSignal.set(selection);
  }

  /**
   * Marks a manual edit of the frames: after it, the next arrangement asks before it overwrites
   * the layout.
   */
  markManualChange(): void {
    this.layoutIsArrangement = false;
  }

  /** Replaces the props of a placed photo (a committed move, rotation, resize or crop). */
  updatePhotoProps(id: number, props: PhotoProps): void {
    this.editPlacedPhoto(id, () => props);
  }

  /**
   * Shows a border on the canvas without committing it (colour picker open). The next commit,
   * undo/redo or selection change removes the preview.
   */
  previewPhotoBorder(id: number, border: BorderSettings | null): void {
    this.borderPreviewSignal.set({ photoId: id, border });
  }

  /** Sets the own border of a placed photo; `null` uses the collage default border. */
  setPhotoBorder(id: number, border: BorderSettings | null): void {
    this.borderPreviewSignal.set(null);
    this.editPlacedPhoto(id, (props) =>
      sameData(props.border ?? null, border) ? null : { ...props, border },
    );
  }

  /** "Apply to all photos": all placed photos use the collage default border again. */
  applyDefaultBorderToAll(): void {
    if (!this.hasBorderOverrides()) {
      return;
    }
    this.photosSignal.update((photos) =>
      photos.map((photo) =>
        isPlaced(photo.props) && hasBorderOverride(photo.props)
          ? { ...photo, props: { ...photo.props, border: null } }
          : photo,
      ),
    );
    this.commit();
  }

  /**
   * Shows a shadow on the canvas without committing it (colour picker open); `null` = the collage
   * default shadow. The next commit, undo/redo or selection change removes the preview.
   */
  previewPhotoShadow(id: number, shadow: Shadow | null): void {
    this.shadowPreviewSignal.set({ photoId: id, shadow });
  }

  /** Sets the own shadow of a placed photo; `null` uses the collage default shadow. */
  setPhotoShadow(id: number, shadow: Shadow | null): void {
    this.shadowPreviewSignal.set(null);
    this.editPlacedPhoto(id, (props) => {
      const current = props.shadow ?? null;
      const same = current && shadow ? sameShadow(current, shadow) : current === shadow;
      return same ? null : { ...props, shadow };
    });
  }

  /** "Apply to all photos" of the shadow: all placed photos use the collage default shadow again. */
  applyDefaultShadowToAll(): void {
    if (!this.hasShadowOverrides()) {
      return;
    }
    this.photosSignal.update((photos) =>
      photos.map((photo) =>
        isPlaced(photo.props) && hasShadowOverride(photo.props)
          ? { ...photo, props: { ...photo.props, shadow: null } }
          : photo,
      ),
    );
    this.commit();
  }

  /**
   * Shows an adjustment on the canvas without committing it (slider moving, colour picker open);
   * `null` = no adjustment. The next commit, undo/redo or selection change removes the preview.
   */
  previewPhotoAdjust(id: number, adjust: PhotoAdjust | null): void {
    this.adjustPreviewSignal.set({ photoId: id, adjust });
  }

  /**
   * Sets the adjustment of a placed photo; neutral values (see `isNeutralAdjust`) are stored as
   * `null` (no adjustment). No change (and no undo step) if it equals the current adjustment.
   */
  setPhotoAdjust(id: number, adjust: PhotoAdjust | null): void {
    this.adjustPreviewSignal.set(null);
    const next = isNeutralAdjust(adjust) ? null : adjust;
    this.editPlacedPhoto(id, (props) =>
      sameData(props.adjust ?? null, next) ? null : { ...props, adjust: next },
    );
  }

  /**
   * Gives the frame of a placed photo the ratio (see `withFrameRatio`). No change (and no undo
   * step) if it has the ratio already.
   */
  setPhotoFrameRatio(id: number, ratio: FrameRatio): void {
    const photo = this.photosSignal().find((p) => p.id === id);
    if (!photo) {
      return;
    }
    this.editPlacedPhoto(id, (props) => {
      const next = withFrameRatio(props, photo, ratio);
      return next === props ? null : next;
    });
  }

  /**
   * "Apply to all photos" of the frame ratio: all placed photos get the ratio, as one manual change
   * and one undo step. Nothing is stored: a new arrangement sets the ratios again.
   */
  applyFrameRatioToAll(ratio: FrameRatio): void {
    const frames: FrameMap = new Map();
    for (const photo of this.photosSignal()) {
      if (isPlaced(photo.props)) {
        const props = withFrameRatio(photo.props, photo, ratio);
        if (props !== photo.props) {
          frames.set(photo.id, props);
        }
      }
    }
    if (frames.size === 0) {
      return;
    }
    this.applyFrames(frames);
    this.markManualChange();
    this.commit();
  }

  /** Puts a placed photo in front of all other elements. */
  bringToFront(id: number): void {
    this.restackPhoto(id, frontZ);
  }

  /** Puts a placed photo behind all other elements. */
  sendToBack(id: number): void {
    this.restackPhoto(id, backZ);
  }

  /**
   * Adds a text with the default props (see `newTextProps`) in front of all elements and selects
   * it. One undo step. Returns the id of the new text.
   */
  addText(): string {
    const page = this.requireSettings().page;
    return this.addElement(this.textList, newTextProps(NEW_TEXT, page, nextFrontZ(this.zValues())));
  }

  /**
   * Adds a copy of a text with the same props, moved by `offsetMm` right and down, in front of all
   * elements and selects it. Unknown texts change nothing. One undo step.
   */
  duplicateText(id: string, offsetMm: number): void {
    this.duplicateElement(this.textList, id, offsetMm);
  }

  /**
   * Shows text props on the canvas without committing them (panel edit in progress). The next
   * commit, undo/redo or selection change removes the preview.
   */
  previewText(id: string, props: TextProps): void {
    this.textPreviewSignal.set({ id, props });
  }

  /**
   * Replaces the props of a text (committed panel edit, move, rotation or width change). A text
   * without visible characters is deleted instead. Not a manual change of the frames (an
   * arrangement changes only the `z` of texts).
   */
  updateTextProps(id: string, props: TextProps): void {
    this.textPreviewSignal.set(null);
    if (isBlankText(props)) {
      this.deleteText(id);
      return;
    }
    this.editElement(this.textList, id, (current) =>
      sameElementProps(current, props) ? null : props,
    );
  }

  /**
   * Fills the letters of a text with a photo (fill type `image`). Another photo starts with the
   * default zoom and position; the opacity stays. One undo step.
   */
  setTextFillPhoto(id: string, photoId: number): void {
    this.editElement(this.textList, id, (props) => withFillPhoto(props, photoId));
  }

  /** Deletes a text (no confirm; one undo step). */
  deleteText(id: string): void {
    this.deleteElement(this.textList, id);
  }

  /** Puts a text in front of all other elements. */
  bringTextToFront(id: string): void {
    this.restackElement(this.textList, id, frontZ);
  }

  /** Puts a text behind all other elements. */
  sendTextToBack(id: string): void {
    this.restackElement(this.textList, id, backZ);
  }

  /**
   * Adds a shape with the default props (see `newShapeProps`) in front of all elements and selects
   * it. One undo step. Returns the id of the new shape.
   */
  addShape(kind: ShapeKind): string {
    const page = this.requireSettings().page;
    return this.addElement(this.shapeList, newShapeProps(kind, page, nextFrontZ(this.zValues())));
  }

  /** Duplicates a shape, as `duplicateText`. */
  duplicateShape(id: string, offsetMm: number): void {
    this.duplicateElement(this.shapeList, id, offsetMm);
  }

  /**
   * Shows shape props on the canvas without committing them (edit in progress). The next commit,
   * undo/redo or selection change removes the preview.
   */
  previewShape(id: string, props: ShapeProps): void {
    this.shapePreviewSignal.set({ id, props });
  }

  /** Replaces the props of a shape (committed edit, move or rotation). */
  updateShapeProps(id: string, props: ShapeProps): void {
    this.shapePreviewSignal.set(null);
    this.editElement(this.shapeList, id, (current) =>
      sameElementProps(current, props) ? null : props,
    );
  }

  /** Fills a shape with a photo, as `setTextFillPhoto`. */
  setShapeFillPhoto(id: string, photoId: number): void {
    this.editElement(this.shapeList, id, (props) => withFillPhoto(props, photoId));
  }

  /** Deletes a shape (no confirm; one undo step). */
  deleteShape(id: string): void {
    this.deleteElement(this.shapeList, id);
  }

  /** Puts a shape in front of all other elements. */
  bringShapeToFront(id: string): void {
    this.restackElement(this.shapeList, id, frontZ);
  }

  /** Puts a shape behind all other elements. */
  sendShapeToBack(id: string): void {
    this.restackElement(this.shapeList, id, backZ);
  }

  /** Shows the layout before the last committed change (deleted photos stay deleted). */
  undo(): void {
    if (this.canUndo()) {
      this.restore(this.history.undo());
    }
  }

  /** Shows the layout again that the last undo removed. */
  redo(): void {
    if (this.canRedo()) {
      this.restore(this.history.redo());
    }
  }

  /**
   * Arranges the photos on the canvas (all photos if the canvas is empty) with the current settings;
   * asks first if work could be lost.
   */
  async rearrange(): Promise<void> {
    if (this.photosSignal().length === 0 || !(await this.confirmRearrange())) {
      return;
    }
    this.arrange(this.photosToRearrange());
    this.commit();
  }

  /**
   * Replaces the collage settings and arranges the photos on the canvas with them, as one undo step.
   * With `includeStash`, or if the canvas is empty, it arranges all photos of the collage. Does not
   * ask (the user chose the settings in the arrangement dialog).
   */
  rearrangeWith(settings: CollageSettings, includeStash: boolean): void {
    this.settingsSignal.set(settings);
    this.arrange(includeStash ? this.photosSignal() : this.photosToRearrange());
    this.commit();
  }

  /**
   * Adds imported or uploaded photos to the stash only: the canvas does not change, the user places
   * them. No undo step and no save (the server has the photos already).
   */
  addToStash(newPhotos: readonly Photo[]): void {
    this.photosSignal.update((photos) => [...photos, ...newPhotos]);
  }

  /**
   * Puts a photo that is only in the stash beside the page (see `placeBesidePage`) and selects it.
   * Unknown and placed photos change nothing. One undo step.
   */
  addToCanvas(id: number): void {
    const photo = this.unplacedPhoto(id);
    if (!photo) {
      return;
    }
    this.placeBesidePage([photo]);
    this.select({ kind: 'photo', id });
    this.commit();
  }

  /**
   * Puts a photo that is only in the stash on the canvas, centred on `centre` (page mm) and in front
   * of all elements (see `placeAt`), and selects it. A manual change of the layout. Unknown and
   * placed photos change nothing. One undo step.
   */
  placeOnCanvas(id: number, centre: Point): void {
    const photo = this.unplacedPhoto(id);
    if (!photo) {
      return;
    }
    const { page } = this.requireSettings();
    this.applyFrames(new Map([[id, placeAt(photo, page, centre, nextFrontZ(this.zValues()))]]));
    this.select({ kind: 'photo', id });
    this.markManualChange();
    this.commit();
  }

  /**
   * Takes a placed photo off the canvas; it stays in the stash without its look (border, shadow,
   * adjustment, crop, ...). The page background and text fills with this photo, and the centre photo
   * setting stay. No confirm (undo brings it back). No manual change: the next arrangement does not
   * ask because of it. One undo step.
   */
  removeFromCanvas(id: number): void {
    if (!this.placedPhotos().some((photo) => photo.id === id)) {
      return;
    }
    this.photosSignal.update((photos) =>
      photos.map((photo) => (photo.id === id ? { ...photo, props: {} } : photo)),
    );
    if (this.selectedPhotoId() === id) {
      this.selectionSignal.set(null);
    }
    this.commit();
  }

  /**
   * Makes the photo the centre photo of the `center` mode: it swaps its frame with the current
   * centre photo (see `swapFrames`; only photos on the canvas count); all other photos stay. If the
   * photo is not placed, only the setting changes. No re-arrange, no confirm. One undo step.
   */
  setCenterPhoto(id: number): void {
    const settings = this.requireSettings();
    const currentId = resolveCentrePhotoId(this.placedPhotos(), settings.center.centerPhotoId);
    if (currentId === id) {
      return;
    }
    if (currentId !== null) {
      this.swapPlacedFrames(id, currentId);
    }
    this.settingsSignal.set({ ...settings, center: { ...settings.center, centerPhotoId: id } });
    this.commit();
  }

  /**
   * Makes the photo the bg photo: background type `image` with this photo (the photo stays on the
   * page). No change if it already is. One undo step.
   */
  useAsBackground(photoId: number): void {
    const settings = this.requireSettings();
    const { background } = settings;
    if (background.type === 'image' && background.image.photoId === photoId) {
      return;
    }
    this.updateSettings({
      ...settings,
      background: { ...background, type: 'image', image: { ...background.image, photoId } },
    });
  }

  /**
   * Swaps the places of two photos. Both placed: they exchange their frames (see `swapFrames`) and
   * the selection stays. `a` placed and `b` only in the stash: `b` takes over the frame of `a` (see
   * `takeOverFrame`) and is selected, `a` is then only in the stash. All other photos stay. If one
   * of them is the centre photo (only photos on the canvas count), the other one becomes the centre
   * photo. All other cases (unknown or equal photos, `a` not placed) change nothing. One undo step.
   */
  swapPhotos(aId: number, bId: number): void {
    const settings = this.requireSettings();
    const centreId = resolveCentrePhotoId(this.placedPhotos(), settings.center.centerPhotoId);
    if (aId === bId) {
      return;
    }
    if (!this.swapPlacedFrames(aId, bId)) {
      if (!this.replaceWithStashPhoto(aId, bId)) {
        return;
      }
      this.selectionSignal.set({ kind: 'photo', id: bId });
    }
    if (centreId === aId || centreId === bId) {
      const centerPhotoId = centreId === aId ? bId : aId;
      this.settingsSignal.set({ ...settings, center: { ...settings.center, centerPhotoId } });
    }
    this.markManualChange();
    this.commit();
  }

  /**
   * Makes an independent copy of the photo (own file) and adds it to the stash only, without the
   * placement and look of the original. No undo step and no save, as in `addToStash`. Returns the
   * copy, or `null` on an error (shown as a notification) or while another copy runs.
   */
  async copyPhoto(id: number): Promise<Photo | null> {
    const copy = await this.requestPhotoCopy(id);
    if (copy) {
      this.addToStash([copy]);
      this.notification.success($localize`:@@editor.copyPhoto.done:Photo copied`);
    }
    return copy;
  }

  /**
   * Puts an independent copy of a placed photo (own file, as `copyPhoto`) on the canvas with the
   * same props, moved by `offsetMm` right and down, in front of all elements, and selects it. The
   * props are those at the time of the call. A manual change of the layout; one undo step (the copy
   * then stays in the stash). Unknown and not placed photos, an error (shown as a notification) and
   * a call while another copy runs change nothing.
   */
  async duplicatePhoto(id: number, offsetMm: number): Promise<void> {
    const props = this.photosSignal().find((photo) => photo.id === id)?.props;
    if (!props || !isPlaced(props)) {
      return;
    }
    const copy = await this.requestPhotoCopy(id);
    if (!copy) {
      return;
    }
    this.addToStash([copy]);
    this.applyFrames(new Map([[copy.id, movedToFront(props, offsetMm, this.zValues())]]));
    this.select({ kind: 'photo', id: copy.id });
    this.markManualChange();
    this.commit();
  }

  /**
   * Deletes the photo and its file after a confirm dialog. The layout of the others stays. Not
   * undoable, and the undo history stays (undo/redo skip deleted photos).
   */
  async deletePhoto(id: number): Promise<void> {
    const photo = this.photosSignal().find((p) => p.id === id);
    const onCanvas = photo !== undefined && isPlaced(photo.props);
    const confirmed = await this.confirm.confirm({
      title: $localize`:@@editor.deletePhoto.title:Delete photo?`,
      message: onCanvas
        ? $localize`:@@editor.deletePhoto.messageOnCanvas:The photo is on the canvas. It will be removed from the canvas and from the collage, and its file deleted. This cannot be undone.`
        : $localize`:@@editor.deletePhoto.message:The photo will be removed from the collage and its file deleted. This cannot be undone.`,
      confirmLabel: $localize`:@@editor.deletePhoto.confirm:Delete`,
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    // A running or pending save still lists the photo; the server rejects it after the delete.
    await this.autoSaver.flush();
    try {
      await firstValueFrom(this.photoApi.deletePhoto(this.requireCollage().id, id));
    } catch (err) {
      this.notification.error(errorMessage(err));
      return;
    }
    this.photosSignal.update((photos) => photos.filter((p) => p.id !== id));
    // The page changed without a layout save (unless the settings change below).
    this.thumbnails.markChanged();
    if (this.selectedPhotoId() === id) {
      this.selectionSignal.set(null);
    }
    const settings = this.requireSettings();
    const resetSettings = withoutDeletedPhoto(settings, id);
    if (resetSettings !== settings) {
      // Part of the delete, so no undo step: only saved.
      this.settingsSignal.set(resetSettings);
      this.autoSaver.schedule();
    }
    this.resetMissingFillPhotos(this.textList);
    this.resetMissingFillPhotos(this.shapeList);
    this.notification.success($localize`:@@editor.deletePhoto.done:Photo deleted`);
  }

  /** After a photo delete: removes the photo from the fills that used it. Saved, but no undo step. */
  private resetMissingFillPhotos<P extends ElementFillSettings>({
    elements,
  }: ElementList<P>): void {
    const reset = withoutMissingFillPhotos(elements(), this.photosSignal());
    if (reset !== elements()) {
      elements.set(reset);
      this.autoSaver.schedule();
    }
  }

  /**
   * Replaces the props of a placed photo with `edit(props)` and commits it as a manual change
   * (an arrangement would overwrite it). Unknown and not placed photos, and `edit` returning
   * `null`, change nothing.
   */
  private editPlacedPhoto(id: number, edit: (props: PhotoProps) => PhotoProps | null): void {
    const photo = this.photosSignal().find((p) => p.id === id);
    const props = photo && isPlaced(photo.props) ? edit(photo.props) : null;
    if (!props) {
      return;
    }
    this.photosSignal.update((photos) => photos.map((p) => (p.id === id ? { ...p, props } : p)));
    this.markManualChange();
    this.commit();
  }

  /** Adds a text or shape, selects it and commits it. Returns its id. */
  private addElement<P>({ kind, elements }: ElementList<P>, props: P): string {
    const id = newUuid();
    elements.update((items) => [...items, { id, props }]);
    this.select({ kind, id });
    this.commit();
    return id;
  }

  /** Adds a moved copy of a text or shape in front of all elements; unknown ids change nothing. */
  private duplicateElement<P extends ElementPlace>(
    list: ElementList<P>,
    id: string,
    offsetMm: number,
  ): void {
    const element = list.elements().find((item) => item.id === id);
    if (element) {
      this.addElement(list, movedToFront(element.props, offsetMm, this.zValues()));
    }
  }

  /**
   * Replaces the props of a text or shape with `edit(props)` and commits it. Unknown ids and `edit`
   * returning `null` change nothing.
   */
  private editElement<P>(
    { elements }: ElementList<P>,
    id: string,
    edit: (props: P) => P | null,
  ): void {
    const element = elements().find((item) => item.id === id);
    const props = element ? edit(element.props) : null;
    if (!props) {
      return;
    }
    elements.update((items) => items.map((item) => (item.id === id ? { ...item, props } : item)));
    this.commit();
  }

  /** Deletes a text or shape and commits it; unknown ids change nothing. */
  private deleteElement<P>(list: ElementList<P>, id: string): void {
    const { elements } = list;
    if (!elements().some((item) => item.id === id)) {
      return;
    }
    elements.update((items) => items.filter((item) => item.id !== id));
    this.deselectGoneElement(list);
    this.commit();
  }

  /** Gives a placed photo the z computed by `rule` from its z and the z of all other elements. */
  private restackPhoto(id: number, rule: RestackRule): void {
    this.editPlacedPhoto(id, (props) => {
      const z = rule(props.z, this.zValues({ kind: 'photo', id }));
      return z === null ? null : { ...props, z };
    });
  }

  /** Gives a text or shape the z computed by `rule` from its z and the z of all other elements. */
  private restackElement<P extends ElementPlace>(
    list: ElementList<P>,
    id: string,
    rule: RestackRule,
  ): void {
    this.editElement(list, id, (props) => {
      const z = rule(props.z, this.zValues({ kind: list.kind, id }));
      return z === null ? null : { ...props, z };
    });
  }

  /**
   * z values of all elements on the page (placed photos, texts and shapes share one z scale),
   * optionally without one element. The one place that collects z values.
   */
  private zValues(except: EditorSelection = null): number[] {
    const photoZs = this.photosSignal().flatMap((photo) =>
      isPlaced(photo.props) && !sameSelection(except, { kind: 'photo', id: photo.id })
        ? [photo.props.z]
        : [],
    );
    const textZs = this.textsSignal().flatMap((text) =>
      sameSelection(except, { kind: 'text', id: text.id }) ? [] : [text.props.z],
    );
    const shapeZs = this.shapesSignal().flatMap((shape) =>
      sameSelection(except, { kind: 'shape', id: shape.id }) ? [] : [shape.props.z],
    );
    return [...photoZs, ...textZs, ...shapeZs];
  }

  /**
   * Lets the server copy the photo (new row and file) and returns the copy; it is not added to the
   * photos. `null` on an error (shown as a notification) or while another copy runs.
   */
  private async requestPhotoCopy(id: number): Promise<Photo | null> {
    if (this.copyingPhotoSignal()) {
      return null;
    }
    this.copyingPhotoSignal.set(true);
    try {
      return await firstValueFrom(this.photoApi.copyPhoto(this.requireCollage().id, id));
    } catch (err) {
      this.notification.error(errorMessage(err));
      return null;
    } finally {
      this.copyingPhotoSignal.set(false);
    }
  }

  /** The photo if it is in the collage but not on the canvas, else `undefined`. */
  private unplacedPhoto(id: number): Photo | undefined {
    return this.photosSignal().find((photo) => photo.id === id && !isPlaced(photo.props));
  }

  /** The photos of a re-arrangement: those on the canvas, or all photos if the canvas is empty. */
  private photosToRearrange(): readonly Photo[] {
    return this.hasPlacedPhotos() ? this.placedPhotos() : this.photosSignal();
  }

  /**
   * Arranges `photos` with the current settings (not committed); all other photos stay. Placed
   * photos keep their own border, shadow, adjustment, image rotation and mirror (look, not layout);
   * not placed photos get the collage defaults. A turned photo is arranged with its turned image size
   * (see `asTurned`). All texts come in front of the photos, so the new layout hides no text.
   */
  private arrange(photos: readonly Photo[]): void {
    const frames = arrangePhotos(photos.map(asTurned), this.requireSettings());
    this.applyFrames(keepLook(frames, photos));
    this.raiseTextsAbovePhotos();
    this.layoutIsArrangement = true;
  }

  /** Puts all texts in front of all placed photos; the order of the texts stays (not committed). */
  private raiseTextsAbovePhotos(): void {
    const texts = this.textsSignal();
    const photoZs = this.photosSignal().flatMap(({ props }) => (isPlaced(props) ? [props.z] : []));
    const shift = shiftToFront(
      texts.map((text) => text.props.z),
      photoZs,
    );
    if (shift > 0) {
      this.textsSignal.set(
        texts.map((text) => ({ ...text, props: { ...text.props, z: text.props.z + shift } })),
      );
    }
  }

  /**
   * Places not placed photos beside the page, below the last photo that is still there (not
   * committed).
   */
  private placeBesidePage(photos: readonly Photo[]): void {
    const page = this.requireSettings().page;
    const placedFrames = this.photosSignal().flatMap(({ props }) =>
      isPlaced(props) ? [props] : [],
    );
    const startIndex = nextBesidePageIndex(placedFrames, page);
    this.applyFrames(placeBesidePage(photos, page, nextFrontZ(this.zValues()), startIndex));
    this.layoutIsArrangement = false;
  }

  /**
   * Swaps the frames of two placed photos (see `swapFrames`, not committed). Returns `false` and
   * changes nothing if one of them is unknown or not placed.
   */
  private swapPlacedFrames(aId: number, bId: number): boolean {
    const photos = this.photosSignal();
    const a = photos.find((p) => p.id === aId);
    const b = photos.find((p) => p.id === bId);
    if (!a || !b || !isPlaced(a.props) || !isPlaced(b.props)) {
      return false;
    }
    const [aProps, bProps] = swapFrames({ props: a.props, image: a }, { props: b.props, image: b });
    this.applyFrames(
      new Map([
        [a.id, aProps],
        [b.id, bProps],
      ]),
    );
    return true;
  }

  /**
   * Puts the stash photo `bId` in the place of the placed photo `aId`, which goes to the stash (not
   * committed). Returns `false` and changes nothing if `aId` is not placed or `bId` is not a photo
   * of the stash.
   */
  private replaceWithStashPhoto(aId: number, bId: number): boolean {
    const photos = this.photosSignal();
    const a = photos.find((p) => p.id === aId);
    const b = photos.find((p) => p.id === bId);
    if (!a || !b || !isPlaced(a.props) || isPlaced(b.props)) {
      return false;
    }
    const bProps = takeOverFrame(a.props, b);
    this.photosSignal.set(
      photos.map((photo) => {
        if (photo.id === aId) {
          return { ...photo, props: {} };
        }
        return photo.id === bId ? { ...photo, props: bProps } : photo;
      }),
    );
    return true;
  }

  /** Sets the props of the photos in `frames` (not committed). */
  private applyFrames(frames: FrameMap): void {
    this.photosSignal.update((photos) =>
      photos.map((photo) => {
        const props = frames.get(photo.id);
        return props ? { ...photo, props } : photo;
      }),
    );
  }

  private mustConfirmRearrange(): boolean {
    return !this.layoutIsArrangement && this.hasPlacedPhotos();
  }

  private async confirmRearrange(): Promise<boolean> {
    return (
      !this.mustConfirmRearrange() ||
      this.confirm.confirm({
        title: $localize`:@@editor.rearrange.title:Re-arrange photos?`,
        message: $localize`:@@editor.rearrange.message:The photos on the canvas get new positions and sizes. Changes to the current layout are lost.`,
        confirmLabel: $localize`:@@editor.rearrange.confirm:Re-arrange`,
      })
    );
  }

  /**
   * The single path of a committed change: records the new layout for undo/redo and saves it
   * with the auto-save.
   */
  private commit(): void {
    this.clearPreviews();
    this.history.push(this.snapshot());
    this.autoSaver.schedule();
  }

  /**
   * Shows a layout from the history and saves it (no new undo step). The current display unit
   * stays (it is not part of the undo history).
   */
  private restore(snapshot: LayoutSnapshot | null): void {
    if (!snapshot) {
      return;
    }
    this.clearPreviews();
    const { settings, photos, texts, shapes } = restoreSnapshot(snapshot, this.photosSignal());
    const { displayUnit } = this.requireSettings();
    this.settingsSignal.set({ ...settings, displayUnit });
    this.photosSignal.set(photos);
    this.textsSignal.set(texts);
    this.shapesSignal.set(shapes);
    this.deselectGoneElement(this.textList);
    this.deselectGoneElement(this.shapeList);
    const selectedPhoto = this.selectedPhoto();
    if (selectedPhoto && !isPlaced(selectedPhoto.props)) {
      this.selectionSignal.set(null);
    }
    this.deselectGoneHelperLine();
    // The restored layout can contain manual changes.
    this.layoutIsArrangement = false;
    this.autoSaver.schedule();
  }

  /** Clears the selection of a text or shape that is gone. */
  private deselectGoneElement<P>({ kind, elements }: ElementList<P>): void {
    const selection = this.selectionSignal();
    if (selection?.kind === kind && !elements().some((item) => item.id === selection.id)) {
      this.selectionSignal.set(null);
    }
  }

  /** Clears the selection of a helper line that is gone or hidden (switch off). */
  private deselectGoneHelperLine(): void {
    if (
      selectedHelperLineIdOf(this.selectionSignal()) !== null &&
      this.selectedHelperLine() === null
    ) {
      this.selectionSignal.set(null);
    }
  }

  private snapshot(): LayoutSnapshot {
    return takeSnapshot(
      this.requireSettings(),
      this.photosSignal(),
      this.textsSignal(),
      this.shapesSignal(),
    );
  }

  /**
   * Removes the settings, border, shadow, adjustment, text and shape previews (the canvas shows the
   * committed state again).
   */
  private clearPreviews(): void {
    this.settingsPreviewSignal.set(null);
    this.borderPreviewSignal.set(null);
    this.shadowPreviewSignal.set(null);
    this.adjustPreviewSignal.set(null);
    this.textPreviewSignal.set(null);
    this.shapePreviewSignal.set(null);
  }

  private async saveLayout(): Promise<void> {
    const request: SaveLayoutRequest = {
      settings: this.requireSettings(),
      photos: this.photosSignal().map(({ id, props }) => ({ id, props })),
      texts: this.textsSignal().map(({ id, props }) => ({ id, props })),
      shapes: this.shapesSignal().map(({ id, props }) => ({ id, props })),
    };
    await firstValueFrom(this.collageApi.saveLayout(this.requireCollage().id, request));
    this.thumbnails.markChanged();
  }

  private requireCollage(): EditorCollage {
    const collage = this.collageSignal();
    if (!collage) {
      throw new Error('EditorStore: collage not loaded');
    }
    return collage;
  }

  private requireSettings(): CollageSettings {
    const settings = this.settingsSignal();
    if (!settings) {
      throw new Error('EditorStore: collage not loaded');
    }
    return settings;
  }
}

/** The props of a duplicate: centre moved by `offsetMm` right and down, in front of `zValues`. */
function movedToFront<T extends ElementPlace>(
  props: T,
  offsetMm: number,
  zValues: readonly number[],
): T {
  return {
    ...props,
    cxMm: props.cxMm + offsetMm,
    cyMm: props.cyMm + offsetMm,
    z: nextFrontZ(zValues),
  };
}

/** The photos with the border of the preview photo replaced (same array without a preview). */
function withBorderPreview(
  photos: readonly Photo[],
  preview: BorderPreview | null,
): readonly Photo[] {
  if (!preview) {
    return photos;
  }
  return photos.map((photo) =>
    photo.id === preview.photoId && isPlaced(photo.props)
      ? { ...photo, props: { ...photo.props, border: preview.border } }
      : photo,
  );
}

/** The photos with the shadow of the preview photo replaced (same array without a preview). */
function withShadowPreview(
  photos: readonly Photo[],
  preview: ShadowPreview | null,
): readonly Photo[] {
  if (!preview) {
    return photos;
  }
  return photos.map((photo) =>
    photo.id === preview.photoId && isPlaced(photo.props)
      ? { ...photo, props: { ...photo.props, shadow: preview.shadow } }
      : photo,
  );
}

/** The photos with the adjustment of the preview photo replaced (same array without a preview). */
function withAdjustPreview(
  photos: readonly Photo[],
  preview: AdjustPreview | null,
): readonly Photo[] {
  if (!preview) {
    return photos;
  }
  return photos.map((photo) =>
    photo.id === preview.photoId && isPlaced(photo.props)
      ? { ...photo, props: { ...photo.props, adjust: preview.adjust } }
      : photo,
  );
}

/**
 * The fill with the photo as image (type `image`): another photo starts with the default zoom and
 * position, opacity and blur stay. `null` if the photo is the fill already.
 */
function withFillPhoto<T extends ElementFillSettings>(props: T, photoId: number): T | null {
  const { imageFill, fillType } = props;
  const samePhoto = imageFill.photoId === photoId;
  if (samePhoto && fillType === 'image') {
    return null;
  }
  const { opacityPercent, blurMm } = imageFill;
  return {
    ...props,
    fillType: 'image',
    imageFill: samePhoto ? imageFill : { ...defaultImageFill(), photoId, opacityPercent, blurMm },
  };
}

/**
 * The photo as the arrangement sees it: a placed photo that is turned by a quarter turn of 90° or
 * 270° (nearest to its image rotation) has its width and height exchanged.
 */
function asTurned(photo: Photo): ArrangePhoto {
  const { id, props } = photo;
  return isPlaced(props)
    ? { id, ...turnedImageSize(photo, imageOrientation(props).rotationDeg) }
    : photo;
}

/**
 * The arrangement frames with the `border`, `shadow`, `adjust`, `imageRotationDeg` and `mirrored` of
 * the photos that are placed already. A missing field stays missing (`border`, `shadow`: collage
 * default; else no adjustment, no rotation, not mirrored). A rotated photo gets a new centred cover
 * crop for its frame, made with the real image size and the rotation; all other crops stay as
 * arranged. Frames of not placed photos are unchanged.
 */
function keepLook(frames: FrameMap, photos: readonly Photo[]): FrameMap {
  const photosById = new Map(photos.map((photo) => [photo.id, photo]));
  const kept: FrameMap = new Map();
  for (const [id, frame] of frames) {
    const photo = photosById.get(id);
    if (!photo || !isPlaced(photo.props)) {
      kept.set(id, frame);
      continue;
    }
    const { border, shadow, adjust, imageRotationDeg, mirrored } = photo.props;
    const look: PhotoProps = { ...frame };
    if (border !== undefined) {
      look.border = border;
    }
    if (shadow !== undefined) {
      look.shadow = shadow;
    }
    if (adjust !== undefined) {
      look.adjust = adjust;
    }
    if (imageRotationDeg !== undefined) {
      look.imageRotationDeg = imageRotationDeg;
    }
    if (mirrored !== undefined) {
      look.mirrored = mirrored;
    }
    const { rotationDeg } = imageOrientation(photo.props);
    if (rotationDeg !== 0) {
      look.crop = coverCrop(
        imageAspect(photo.widthPx, photo.heightPx),
        frame.widthMm / frame.heightMm,
        undefined,
        rotationDeg,
      );
    }
    kept.set(id, look);
  }
  return kept;
}

/** The elements (texts or shapes) with the preview one replaced (same array without a preview). */
function withPreview<T extends { id: string }>(
  elements: readonly T[],
  preview: T | null,
): readonly T[] {
  if (!preview) {
    return elements;
  }
  return elements.map((element) => (element.id === preview.id ? preview : element));
}

/**
 * The settings without references to a deleted photo: the centre photo and the bg photo become
 * `null` if they are that photo. Returns `settings` itself if nothing refers to it.
 */
function withoutDeletedPhoto(settings: CollageSettings, photoId: number): CollageSettings {
  const { center, background } = settings;
  const isCentre = center.centerPhotoId === photoId;
  const isBackground = background.image.photoId === photoId;
  if (!isCentre && !isBackground) {
    return settings;
  }
  return {
    ...settings,
    center: isCentre ? { ...center, centerPhotoId: null } : center,
    background: isBackground
      ? { ...background, image: { ...background.image, photoId: null } }
      : background,
  };
}
