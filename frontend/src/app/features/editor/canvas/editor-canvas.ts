import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { PercentPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CollageSettings, PageSize } from '../../../core/models/collage';
import type { Photo, PhotoProps } from '../../../core/models/photo';
import type { CollageShape, ShapeProps } from '../../../core/models/shape';
import type { CollageText, TextProps } from '../../../core/models/text';
import { isApplePlatform } from '../shortcuts';
import type { EditorSelection } from '../selection';
import {
  CollageRenderer,
  CropModeState,
  HelperLineAnchor,
  Scene,
  SelectionToolbarAnchor,
} from './collage-renderer';
import type { MirrorAxis } from './crop-mode';
import { sceneBackground, scenePhotos, sceneShapes, sceneTexts } from './scene';
import { snapTargetsOf } from '../geometry/snap-grid';
import { CropModeControls } from './crop-mode-controls';
import type { Point } from '../geometry/rect';

/** A committed change of one photo made on the canvas. */
interface PhotoChange {
  id: number;
  /** The complete new props. */
  props: PhotoProps;
}

/** A committed change of one text made on the canvas (move, rotation, box width). */
interface TextChange {
  id: string;
  /** The complete new props. */
  props: TextProps;
}

/** A committed change of one shape made on the canvas (move, rotation). */
interface ShapeChange {
  id: string;
  /** The complete new props. */
  props: ShapeProps;
}

/** A committed drag of a helper line. */
interface HelperLineChange {
  id: string;
  positionMm: number;
}

/**
 * Konva canvas of the editor (presentational): draws the page, the placed photos, the overlay
 * texts and the shapes, reports the selection, committed photo edits (move, rotate, resize, crop), committed text
 * edits (move, rotate, box width), committed shape edits (move, rotate), committed drags of helper
 * lines, text and shape edit requests (double-click) and the target photo of the
 * swap mode and the photo of the pick mode, reports the anchors of the selection toolbar and of the helper line popup, and shows the zoom controls with a pan hint and the crop
 * mode panel (zoom, rotation, mirror). Fills its container. The view is zoomed to fit on the first render and when the
 * page size or orientation changes. All canvas input is handled by the renderer (see
 * `CollageRenderer`).
 */
@Component({
  selector: 'app-editor-canvas',
  imports: [PercentPipe, MatButtonModule, MatIconModule, MatTooltipModule, CropModeControls],
  template: `
    <div #host class="canvas-host"></div>
    @if (cropMode(); as crop) {
      <app-crop-mode-controls
        class="crop-controls"
        [style.--anchor-x.px]="crop.anchor.x"
        [style.--anchor-y.px]="crop.anchor.y"
        [zoom]="crop.zoom"
        [rotationDeg]="crop.rotationDeg"
        (zoomInput)="setCropZoom($event)"
        (zoomCommit)="commitCropZoom()"
        (rotationInput)="setCropRotation($event)"
        (rotationCommit)="commitCropRotation()"
        (turn)="turnCropPhoto($event)"
        (mirror)="mirrorCropPhoto($event)"
        (resetOrientation)="resetCropOrientation()"
      />
    }
    <div class="canvas-footer">
      <span class="pan-hint">{{ panHint }}</span>
      <div
        class="zoom-controls"
        role="toolbar"
        i18n-aria-label="@@editor.zoom.controls"
        aria-label="Zoom"
      >
        <button
          matIconButton
          type="button"
          (click)="zoomOut()"
          i18n-aria-label="@@editor.zoom.out"
          aria-label="Zoom out"
          i18n-matTooltip="@@editor.zoom.out"
          matTooltip="Zoom out"
          matTooltipPosition="above"
        >
          <mat-icon>remove</mat-icon>
        </button>
        <span class="zoom-level">{{ zoom() | percent: '1.0-0' }}</span>
        <button
          matIconButton
          type="button"
          (click)="zoomIn()"
          i18n-aria-label="@@editor.zoom.in"
          aria-label="Zoom in"
          i18n-matTooltip="@@editor.zoom.in"
          matTooltip="Zoom in"
          matTooltipPosition="above"
        >
          <mat-icon>add</mat-icon>
        </button>
        <button
          matIconButton
          type="button"
          (click)="zoomToFit()"
          i18n-aria-label="@@editor.zoom.fit"
          aria-label="Zoom to fit"
          i18n-matTooltip="@@editor.zoom.fit"
          matTooltip="Zoom to fit"
          matTooltipPosition="above"
        >
          <mat-icon>fit_screen</mat-icon>
        </button>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      overflow: hidden;
      background-color: #e3e3e3;
      user-select: none;
    }

    .canvas-host {
      position: absolute;
      inset: 0;
      /* Touch drags pan the canvas, not the page. */
      touch-action: none;
    }

    /* Crop mode panel (204px x 108px + margin): below the frame, kept inside the canvas. */
    .crop-controls {
      position: absolute;
      top: clamp(0px, var(--anchor-y), calc(100% - 112px));
      left: clamp(102px, var(--anchor-x), calc(100% - 102px));
      transform: translateX(-50%);
    }

    .canvas-footer {
      position: absolute;
      right: 12px;
      bottom: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
      /* Presses beside the controls go to the canvas. */
      pointer-events: none;
    }

    /* Translucent background: readable over photos too. */
    .pan-hint {
      padding: 2px 8px;
      border-radius: var(--mat-sys-corner-full);
      background-color: color-mix(in srgb, var(--mat-sys-surface-container) 70%, transparent);
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-label-small);
      white-space: nowrap;
    }

    /* Touch devices have no modifier key. */
    @media (hover: none) {
      .pan-hint {
        display: none;
      }
    }

    .zoom-controls {
      pointer-events: auto;
      display: flex;
      align-items: center;
      padding: 0 4px;
      border-radius: var(--mat-sys-corner-full);
      background-color: var(--mat-sys-surface-container);
      box-shadow: var(--mat-sys-level2);
      color: var(--mat-sys-on-surface);
    }

    .zoom-level {
      min-width: 5ch;
      text-align: center;
      font: var(--mat-sys-label-large);
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class EditorCanvas {
  readonly settings = input.required<CollageSettings>();
  readonly photos = input.required<readonly Photo[]>();
  /** Collage of the photos (for the image URLs). */
  readonly collageId = input.required<number>();
  /** All texts of the collage, with a live preview of the panel already applied. */
  readonly texts = input.required<readonly CollageText[]>();
  /** All shapes of the collage, with a live preview already applied. */
  readonly shapes = input.required<readonly CollageShape[]>();
  readonly selection = input<EditorSelection>(null);
  /** Click on a photo, a text, a shape, a helper line, or the empty area (`null`). */
  readonly selectionChange = output<EditorSelection>();
  /** A committed move, rotation, resize or crop change (once per gesture, never during it). */
  readonly photoChange = output<PhotoChange>();
  /** A committed move, rotation or box width change of a text (once per gesture, never during it). */
  readonly textChange = output<TextChange>();
  /** A committed move or rotation of a shape (once per gesture, never during it). */
  readonly shapeChange = output<ShapeChange>();
  /** A committed drag of a helper line (once per drag, never during it). */
  readonly helperLineChange = output<HelperLineChange>();
  /** Double-click on a text (its id): the owner shows the text for editing. */
  readonly textEditRequest = output<string>();
  /** Double-click on a shape (its id): the owner shows the shape for editing. */
  readonly shapeEditRequest = output<string>();
  /**
   * Swap mode: no canvas edits, the selected photo shows only its selection frame and a click on
   * another photo emits `swapTarget`. Pan and zoom stay.
   */
  readonly swapMode = input(false);
  /** Swap mode: click on a photo other than the selected one (its id). */
  readonly swapTarget = output<number>();
  /**
   * Pick mode (select a photo, e.g. as image of a text): no canvas edits, texts do not block the
   * pointer and a click on a photo emits `pickTarget`. Pan and zoom stay.
   */
  readonly pickMode = input(false);
  /** Pick mode: click on a photo (its id). */
  readonly pickTarget = output<number>();
  /**
   * Position and selected-element bounds size of the selection toolbar anchor in px of this
   * component (bottom centre of the selected element), or `null` when it must be hidden (no photo,
   * text or shape selected, gesture, crop mode). In swap mode it is the anchor of the source photo.
   */
  readonly toolbarAnchorChange = output<SelectionToolbarAnchor | null>();
  /**
   * The selected helper line with its position in px of this component, or `null` when its popup
   * must be hidden (none selected, or crop, swap or pick mode). During a drag with the live values.
   */
  readonly helperLineAnchorChange = output<HelperLineAnchor | null>();
  /**
   * An image load has finished and no image is loading any more (e.g. "render the thumbnail once
   * all images are loaded"). Not emitted if nothing had to load; check `allImagesLoaded()`.
   */
  readonly imagesSettled = output<void>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private readonly renderer = signal<CollageRenderer | null>(null);
  private readonly panKey = isApplePlatform() ? 'Cmd' : 'Ctrl';
  /** Hint beside the zoom controls (see `StageNavigator`: pan with the pan key held). */
  protected readonly panHint = $localize`:@@editor.canvas.panHint:${this.panKey}:key:+drag to move canvas`;
  /** Current zoom (1 = real size), reported by the renderer. */
  protected readonly zoom = signal(1);
  /** Crop mode of the renderer (`null` when off). */
  protected readonly cropMode = signal<CropModeState | null>(null);
  private readonly sceneRenderedSignal = signal(false);
  /**
   * True after the first scene render: from then on the image loads of the scene have started, so
   * `allImagesLoaded()` is meaningful (before, it is false or true only because nothing loads yet).
   */
  readonly sceneRendered = this.sceneRenderedSignal.asReadonly();
  /** Page size of the last render; a change triggers "zoom to fit". */
  private renderedPageSize: PageSize | null = null;

  private readonly scene = computed<Scene>(() => {
    const settings = this.settings();
    const collageId = this.collageId();
    return {
      page: settings.page,
      background: sceneBackground(settings.background, this.photos(), collageId),
      defaultBorder: settings.defaultBorder,
      defaultShadow: settings.defaultShadow,
      photos: scenePhotos(this.photos(), collageId),
      texts: sceneTexts(this.texts(), this.photos(), collageId),
      shapes: sceneShapes(this.shapes(), this.photos(), collageId),
      selection: this.selection(),
      snapTargets: snapTargetsOf(settings),
      snapToObjects: settings.snapGrid.snapToObjects,
      objectsSnapToPhoto: settings.snapGrid.objectsSnapToPhoto,
      snapToPhoto: settings.helperLines.snapToPhoto,
      helperLines: settings.helperLines.enabled ? settings.helperLines.lines : [],
    };
  });

  constructor() {
    afterNextRender(() => this.createRenderer());
    effect(() => this.renderScene());
    effect(() => this.renderer()?.setSwapMode(this.swapMode()));
    effect(() => this.renderer()?.setPickMode(this.pickMode()));
  }

  /** Shows the page and all elements as large as possible. */
  zoomToFit(): void {
    this.renderer()?.zoomToFit();
  }

  /**
   * Page position (mm) of a point in client px (e.g. the end of a drag from outside); `null` if this
   * component is not the topmost element there (point outside the canvas or the window, or below an
   * overlay).
   */
  clientToPage(client: Point): Point | null {
    const target = document.elementFromPoint(client.x, client.y);
    return this.element.contains(target) ? (this.renderer()?.clientToPage(client) ?? null) : null;
  }

  /** Page position (mm) of the centre of the visible canvas area; `null` if there is no view yet. */
  viewCentre(): Point | null {
    return this.renderer()?.viewCentre() ?? null;
  }

  /**
   * Length in page mm of a length in screen px at the current zoom; `null` before the renderer
   * exists.
   */
  screenToPageLength(px: number): number | null {
    return this.renderer()?.screenToPageLength(px) ?? null;
  }

  /** Starts crop mode for a placed photo and selects it (same as a double-click on it). */
  startCropMode(photoId: number): void {
    this.renderer()?.startCropMode(photoId);
  }

  /**
   * The source images that are loaded now (photo id → element, incl. the bg photo); empty before
   * the renderer exists. Read-only snapshot for `renderPageImage` and `renderThumbnail`.
   */
  loadedImages(): ReadonlyMap<number, HTMLImageElement> {
    return this.renderer()?.loadedImages() ?? new Map();
  }

  /** True if no image is loading (failed loads count as done). False before the renderer exists. */
  allImagesLoaded(): boolean {
    return this.renderer()?.allImagesLoaded() ?? false;
  }

  protected zoomIn(): void {
    this.renderer()?.zoomIn();
  }

  protected zoomOut(): void {
    this.renderer()?.zoomOut();
  }

  protected setCropZoom(zoom: number): void {
    this.renderer()?.setCropZoom(zoom);
  }

  protected commitCropZoom(): void {
    this.renderer()?.commitCropZoom();
  }

  protected setCropRotation(fineDeg: number): void {
    this.renderer()?.setCropRotation(fineDeg);
  }

  protected commitCropRotation(): void {
    this.renderer()?.commitCropRotation();
  }

  protected turnCropPhoto(quarterTurns: 1 | -1): void {
    this.renderer()?.turnCropPhoto(quarterTurns);
  }

  protected mirrorCropPhoto(axis: MirrorAxis): void {
    this.renderer()?.mirrorCropPhoto(axis);
  }

  protected resetCropOrientation(): void {
    this.renderer()?.resetCropOrientation();
  }

  /** Draws the scene; fits the view after a page size or orientation change. */
  private renderScene(): void {
    const renderer = this.renderer();
    if (!renderer) {
      return;
    }
    const scene = this.scene();
    renderer.render(scene);
    if (this.pageSizeChanged(scene.page)) {
      renderer.zoomToFit();
    }
    this.sceneRenderedSignal.set(true);
  }

  /** Remembers the page size; true if it differs from the previous one (not on the first call). */
  private pageSizeChanged(page: PageSize): boolean {
    const previous = this.renderedPageSize;
    this.renderedPageSize = { widthMm: page.widthMm, heightMm: page.heightMm };
    return (
      previous !== null &&
      (previous.widthMm !== page.widthMm || previous.heightMm !== page.heightMm)
    );
  }

  private createRenderer(): void {
    const container = this.host().nativeElement;
    const renderer = new CollageRenderer(container, {
      onSelect: (selection) => this.selectionChange.emit(selection),
      onZoomChange: (zoom) => this.zoom.set(zoom),
      onPhotoChange: (id, props) => this.photoChange.emit({ id, props }),
      onTextChange: (id, props) => this.textChange.emit({ id, props }),
      onShapeChange: (id, props) => this.shapeChange.emit({ id, props }),
      onShapeEditRequest: (id) => this.shapeEditRequest.emit(id),
      onHelperLineChange: (id, positionMm) => this.helperLineChange.emit({ id, positionMm }),
      onTextEditRequest: (id) => this.textEditRequest.emit(id),
      onCropModeChange: (state) => this.cropMode.set(state),
      onSwapTarget: (id) => this.swapTarget.emit(id),
      onPickTarget: (id) => this.pickTarget.emit(id),
      onToolbarAnchorChange: (anchor) => this.toolbarAnchorChange.emit(anchor),
      onHelperLineAnchorChange: (anchor) => this.helperLineAnchorChange.emit(anchor),
      onImagesSettled: () => this.imagesSettled.emit(),
    });
    const resizeObserver = new ResizeObserver(() =>
      renderer.setSize(container.clientWidth, container.clientHeight),
    );
    resizeObserver.observe(container);
    this.destroyRef.onDestroy(() => {
      resizeObserver.disconnect();
      renderer.destroy();
    });
    this.renderer.set(renderer);
  }
}
