import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ComponentType,
  ConnectedPosition,
} from '@angular/cdk/overlay';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, Subscription } from 'rxjs';
import { ConnectorApi } from '../../core/api/connector.api';
import { DesktopApi } from '../../core/api/desktop.api';
import { PhotoApi } from '../../core/api/photo.api';
import { AuthService } from '../../core/auth.service';
import {
  ArrangementMode,
  DEFAULT_DPI,
  HelperLineOrientation,
  pageLabel,
  SnapGridSettings,
} from '../../core/models/collage';
import {
  ConnectorSummary,
  connectorTypeAvailable,
  connectorTypeLabel,
} from '../../core/models/connector';
import { ImportResult, isPlaced, photoFileUrl } from '../../core/models/photo';
import { ToolbarContent } from '../../layout/toolbar-slots';
import { CollagePackageExport } from '../../shared/collage-package-export.service';
import { errorMessage } from '../../shared/error-message';
import { NotificationService } from '../../shared/notification.service';
import { resolveCentrePhotoId } from './arrange/arrange';
import { EditorCanvas } from './canvas/editor-canvas';
import type { HelperLineAnchor, SelectionToolbarAnchor } from './canvas/element-anchor';
import { PreloadedImages, renderPageImage } from './canvas/page-image-renderer';
import { EditorStore } from './editor.store';
import { LengthUnit } from './geometry/length-unit';
import { downloadBlob, exportFileName } from '../../shared/download';
import { ExportDialog, ExportDialogData } from './export/export-dialog';
import { ExportError } from './export/page-export';
import { ImportDialog, ImportDialogData } from './import/import-dialog';
import { GooglePhotosImportDialog } from './import/google-photos-import-dialog';
import { SynologyImportDialog } from './import/synology-import-dialog';
import { importResultMessage, uploadFailureMessage } from './messages';
import { PhotoStash, StashDrop } from './photo-stash/photo-stash';
import { SaveStatusIndicator } from './save-status-indicator';
import { openArrangementSettingsDialog } from './settings-panel/arrangement-settings-dialog';
import { CollageSettingsPanel } from './settings-panel/collage-settings-panel';
import {
  injectSidebarOverlay,
  readStoredSidebarWidth,
  storeSidebarWidth,
} from './sidebar/sidebar-layout';
import { SidebarResizeHandle } from './sidebar/sidebar-resize-handle';
import { HelperLinePopup } from './helper-lines/helper-line-popup';
import { SnapGridPopover } from './snap-grid/snap-grid-popover';
import { SelectionToolbar, TextEditRequest } from './toolbar/selection-toolbar';
import {
  isDeleteShortcut,
  isInControlArea,
  isDuplicateShortcut,
  undoRedoCommand,
  undoRedoShortcutLabels,
} from './shortcuts';
import { UPLOAD_MIME_TYPES, uploadBatch, UploadBatchState } from './upload/upload-batch';

/** Maximum time the leave guard waits for the save and the thumbnail update. */
const LEAVE_TIMEOUT_MS = 5000;

/** A duplicate is moved by this many screen px right and down. */
const DUPLICATE_OFFSET_PX = 20;

/** What the pick mode selects a photo for. */
type PickTarget = { kind: 'text' | 'shape'; id: string } | { kind: 'background' };

/** Tab of the side panel. */
type SidebarTab = 'settings' | 'photos';

/**
 * Editor of one collage (container): toolbar, Konva canvas with the selection toolbar below the
 * selected element (photo and text properties in its popovers) or the popup of the selected helper
 * line, and resizable side panel with the
 * tabs "Settings" (collage settings) and "Photos" (photo stash). The state lives in the page-scoped
 * `EditorStore`.
 */
@Component({
  selector: 'app-editor-page',
  imports: [
    RouterLink,
    MatButtonModule,
    MatDividerModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    MatTabsModule,
    MatTooltipModule,
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    CdkTrapFocus,
    EditorCanvas,
    HelperLinePopup,
    CollageSettingsPanel,
    PhotoStash,
    SaveStatusIndicator,
    SidebarResizeHandle,
    SnapGridPopover,
    SelectionToolbar,
    ToolbarContent,
  ],
  providers: [EditorStore],
  templateUrl: './editor.page.html',
  styleUrl: './editor.page.scss',
  host: {
    '(window:beforeunload)': 'warnIfUnsaved($event)',
    '(window:keydown)': 'handleKey($event)',
    '(window:keydown.escape)': 'endModeOnEscape($event)',
    '(document:visibilitychange)': 'updateThumbnailIfHidden()',
  },
})
export class EditorPage {
  protected readonly store = inject(EditorStore);
  private readonly photoApi = inject(PhotoApi);
  private readonly connectorApi = inject(ConnectorApi);
  private readonly desktopApi = inject(DesktopApi);
  private readonly packageExport = inject(CollagePackageExport);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly notification = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly canvas = viewChild(EditorCanvas);
  private readonly stash = viewChild(PhotoStash);

  /** The leave guard saves and updates the thumbnail (loader overlay is shown). */
  protected readonly leaving = signal(false);
  /** The thumbnail check of the editor open has not run yet. */
  private thumbnailOpenCheckPending = true;

  /** Active tab of the side panel (not remembered). */
  protected readonly sidebarTab = signal<SidebarTab>('settings');
  /** The side panel lies over the canvas (small touch devices). */
  protected readonly sidebarOverlay = injectSidebarOverlay();
  /**
   * The side panel is shown (not remembered). Start state: closed over the canvas, else open; a
   * change of the layout sets it again.
   */
  protected readonly sidebarOpen = linkedSignal(() => !this.sidebarOverlay());
  /** The side panel was closed and a photo selection has opened it (see `openStashForSelection`). */
  private sidebarOpenedForSelection = false;
  /** A photo is dragged from the stash (the canvas is marked as the drop target). */
  protected readonly stashDragging = signal(false);
  /**
   * The open panel over the canvas is invisible during a drag from the stash, so that the photo can
   * be dropped at any place. It stays in the DOM, so that the drag goes on.
   */
  protected readonly sidebarDragHidden = computed(
    () => this.sidebarOverlay() && this.stashDragging(),
  );
  /** Width of the side panel in px; saved in the browser at the end of a change. */
  protected readonly sidebarWidth = signal(readStoredSidebarWidth());
  protected readonly storeSidebarWidth = storeSidebarWidth;

  /** Selection toolbar position and element bounds size in canvas area px; `null`: hidden. */
  protected readonly toolbarAnchor = signal<SelectionToolbarAnchor | null>(null);
  /** The selected helper line for its popup; `null`: hidden (see `EditorCanvas`). */
  protected readonly helperLineAnchor = signal<HelperLineAnchor | null>(null);

  /**
   * Text whose "Edit text" popover the selection toolbar opens as soon as it shows the text ("Add
   * text", double-click, end of the pick mode); `null` if none. Cleared when the popover is open or
   * another element is selected.
   */
  protected readonly pendingTextEdit = signal<TextEditRequest | null>(null);

  /**
   * Shape whose "Edit shape" popover the selection toolbar opens as soon as it shows the shape
   * (double-click, end of the pick mode), as `pendingTextEdit`.
   */
  protected readonly pendingShapeEdit = signal<string | null>(null);

  protected readonly pageLabel = computed(() => {
    const settings = this.store.settings();
    return settings ? pageLabel(settings.page, settings.displayUnit) : '';
  });

  /** Display unit of the editor lengths with the collage DPI (input of the panels and dialogs). */
  protected readonly lengthUnit = computed<LengthUnit>(
    () => {
      const settings = this.store.settings();
      return { unit: settings?.displayUnit ?? 'mm', dpi: settings?.page.dpi ?? DEFAULT_DPI };
    },
    { equal: (a, b) => a.unit === b.unit && a.dpi === b.dpi },
  );

  /**
   * File URL of the bg photo for the Background thumbnail; `null` if no photo is set or the photo
   * is not in the collage (any more).
   */
  protected readonly backgroundImageUrl = computed(() => {
    const collage = this.store.collage();
    const photoId = this.store.settings()?.background.image.photoId ?? null;
    const exists = photoId !== null && this.store.photos().some((photo) => photo.id === photoId);
    return collage && exists ? photoFileUrl(collage.id, photoId) : null;
  });

  private readonly hideSidebarLabel = $localize`:@@editor.sidebar.hide:Hide side panel`;
  private readonly showSidebarLabel = $localize`:@@editor.sidebar.show:Show side panel`;
  protected readonly sidebarToggleLabel = computed(() =>
    this.sidebarOpen() ? this.hideSidebarLabel : this.showSidebarLabel,
  );

  private readonly shortcuts = undoRedoShortcutLabels();
  protected readonly undoLabel = $localize`:@@editor.undo:Undo (${this.shortcuts.undo}:shortcut:)`;
  protected readonly redoLabel = $localize`:@@editor.redo:Redo (${this.shortcuts.redo}:shortcut:)`;
  protected readonly exportLabel = $localize`:@@editor.export.button:Export`;
  protected readonly addTextLabel = $localize`:@@editor.text.addButton:Add text`;
  protected readonly addShapeLabel = $localize`:@@editor.shape.addButton:Add shape`;
  protected readonly importLabel = $localize`:@@editor.importMenu.button:Import`;
  protected readonly snapGridLabel = $localize`:@@editor.snapGrid.button:Snapping`;
  protected readonly helperLinesLabel = $localize`:@@editor.helperLines.button:Helper lines`;
  protected readonly uploadLabel = $localize`:@@editor.uploadButton:Upload from computer`;
  /** `accept` of the hidden file input. */
  protected readonly uploadAccept = UPLOAD_MIME_TYPES.join(',');

  /** Connectors of the user in the "Import" menu (reloaded on each open); `null` while loading. */
  protected readonly importConnectors = signal<readonly ConnectorSummary[] | null>(null);
  /** Error of the last connector load of the "Import" menu; `null` if none. */
  protected readonly importConnectorsError = signal<string | null>(null);
  protected readonly connectorTypeLabel = connectorTypeLabel;
  private importConnectorsLoad: Subscription | null = null;

  /** Progress of the running upload batch; `null` when no upload runs. */
  protected readonly uploadProgress = signal<Pick<UploadBatchState, 'done' | 'total'> | null>(null);
  protected readonly uploadProgressLabel = computed(() => {
    const progress = this.uploadProgress();
    if (!progress) {
      return '';
    }
    const { done, total } = progress;
    return $localize`:@@editor.upload.progress:Uploading ${done}:done: / ${total}:total:`;
  });

  /** The snapping popover is open. */
  protected readonly snapGridOpen = signal(false);
  /** The committed snap grid is on (icon of the snapping button). */
  protected readonly snapGridEnabled = computed(
    () => this.store.settings()?.snapGrid.enabled ?? false,
  );
  /** The snap grid or object snapping is on (the snapping button is highlighted). */
  protected readonly snappingEnabled = computed(
    () => this.snapGridEnabled() || (this.store.settings()?.snapGrid.snapToObjects ?? false),
  );
  /** Below the button, left-aligned to it; right-aligned or above it if there is no space. */
  protected readonly snapGridPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top' },
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top' },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom' },
  ];

  /** The committed helper lines are on (the toolbar button is highlighted). */
  protected readonly helperLinesEnabled = computed(
    () => this.store.settings()?.helperLines.enabled ?? false,
  );

  /** Photos snap to the helper lines with the visible photo, not with the border. */
  protected readonly helperLinesSnapToPhoto = computed(
    () => this.store.settings()?.helperLines.snapToPhoto ?? false,
  );

  protected readonly isCenterMode = computed(() => this.store.settings()?.mode === 'center');

  /**
   * Photo the center arrangement puts in the middle (same rule as the arrangement): the configured
   * photo if it is on the canvas, else the first photo on the canvas; `null` if there is none.
   */
  private readonly centrePhotoId = computed(() =>
    resolveCentrePhotoId(
      this.store.placedPhotos(),
      this.store.settings()?.center.centerPhotoId ?? null,
    ),
  );

  protected readonly selectedIsCentrePhoto = computed(() => {
    const id = this.store.selectedPhotoId();
    return id !== null && id === this.centrePhotoId();
  });

  /** Tooltip of the "Set as centre" button: explains the disabled states. */
  protected readonly setCentreHint = computed(() => {
    if (this.store.selectedPhotoId() === null) {
      return $localize`:@@editor.setCentreSelectFirst:Select a photo on the page first`;
    }
    return this.selectedIsCentrePhoto()
      ? $localize`:@@editor.setCentreCurrent:This is the centre photo`
      : $localize`:@@editor.setCentreHint:Swap the selected photo with the centre photo`;
  });

  /**
   * Id of the source photo A of the swap mode (the selected photo when the mode started), or
   * `null`. Reset by the auto-end effect (see constructor), so the mode cannot come back.
   */
  private readonly swapSourceId = signal<number | null>(null);

  /** Swap mode is on: the source photo is still the selected, placed photo. */
  protected readonly swapping = computed(() => {
    const sourceId = this.swapSourceId();
    const photo = this.store.selectedPhoto();
    return sourceId !== null && photo?.id === sourceId && isPlaced(photo.props);
  });

  private readonly selectedPhotoPlaced = computed(() => {
    const photo = this.store.selectedPhoto();
    return photo !== null && isPlaced(photo.props);
  });

  /**
   * The Swap button can start the mode: a placed photo is selected and the collage has a second
   * photo (on the canvas or only in the stash).
   */
  protected readonly canSwap = computed(
    () => this.selectedPhotoPlaced() && this.store.photos().length >= 2,
  );

  /** Tooltip of the Swap button: explains the disabled states and the active mode. */
  protected readonly swapHint = computed(() => {
    if (this.swapping()) {
      return $localize`:@@editor.swapActiveHint:Click the photo to swap with (Esc to cancel)`;
    }
    if (!this.selectedPhotoPlaced()) {
      return $localize`:@@editor.swapSelectFirst:Select a photo on the page first`;
    }
    if (this.store.photos().length < 2) {
      return $localize`:@@editor.swapTooFewPhotos:At least two photos are needed`;
    }
    return $localize`:@@editor.swapHint:Swap the selected photo with another photo`;
  });

  /**
   * Target of the pick mode: the text or shape that was selected when the mode started, or the page
   * background; `null`: no pick mode. Reset by the auto-end effect (see constructor), so the mode
   * cannot come back. The start of swap or pick mode ends the other one.
   */
  private readonly pickElement = signal<PickTarget | null>(null);

  /**
   * Pick mode (click on a photo sets the fill or background photo) is on: its element is still
   * selected; for the background, the type is still "Image" and nothing is selected.
   */
  protected readonly picking = computed(() => {
    const element = this.pickElement();
    if (element === null) {
      return false;
    }
    if (element.kind === 'background') {
      return this.store.selection() === null && this.imageBackground();
    }
    const selected =
      element.kind === 'text' ? this.store.selectedText() : this.store.selectedShape();
    return selected?.id === element.id;
  });

  /** The committed background type is "Image". */
  private readonly imageBackground = computed(
    () => this.store.settings()?.background.type === 'image',
  );

  /** The pick mode of the page background is on. */
  protected readonly pickingBackground = computed(
    () => this.picking() && this.pickElement()?.kind === 'background',
  );

  /**
   * Hint of the stash while a mode accepts a photo of the stash as its target; `null`: no such mode.
   */
  protected readonly stashSelectionHint = computed(() => {
    if (this.swapping()) {
      return $localize`:@@editor.stash.swapHint:Click the photo to swap with`;
    }
    if (!this.picking()) {
      return null;
    }
    switch (this.pickElement()?.kind) {
      case 'background':
        return $localize`:@@editor.stash.pickBackgroundHint:Click the photo for the page background`;
      case 'shape':
        return $localize`:@@editor.stash.pickShapeHint:Click the photo for the shape`;
      default:
        return $localize`:@@editor.stash.pickTextHint:Click the photo for the letters`;
    }
  });

  constructor() {
    // A pending "Edit text" request ends when its text is no longer selected.
    effect(() => {
      const pending = this.pendingTextEdit();
      if (pending !== null && this.store.selectedText()?.id !== pending.id) {
        this.pendingTextEdit.set(null);
      }
    });
    // A pending "Edit shape" request ends when its shape is no longer selected.
    effect(() => {
      const pending = this.pendingShapeEdit();
      if (pending !== null && this.store.selectedShape()?.id !== pending) {
        this.pendingShapeEdit.set(null);
      }
    });
    // Auto-end of the swap mode: the selection is no longer the placed source photo (e.g. "Add
    // text", delete, undo/redo).
    effect(() => {
      if (this.swapSourceId() !== null && !this.swapping()) {
        this.swapSourceId.set(null);
      }
    });
    // Auto-end of the pick mode: the element is no longer selected (e.g. "Add text", undo/redo);
    // background: an element is selected or the type is no longer "Image".
    effect(() => {
      if (this.pickElement() !== null && !this.picking()) {
        this.pickElement.set(null);
      }
    });
    // End of the photo selection, however the mode ended: the side panel is restored.
    effect(() => {
      if (this.stashSelectionHint() === null) {
        untracked(() => this.restoreSidebarAfterSelection());
      }
    });
    // The thumbnail job draws the images that the canvas has loaded already.
    this.store.setThumbnailImages(() => this.loadedImages());
    // Editor open: thumbnail check as soon as the canvas has rendered the scene (its image loads
    // have started); if images still load, `imagesSettled` runs it later.
    effect(() => {
      if (this.canvas()?.sceneRendered()) {
        this.runThumbnailOpenCheck();
      }
    });
    // The route has no child routes or links to other collages, so the id does not change while
    // the page is shown.
    void this.load(Number(this.route.snapshot.paramMap.get('id')));
  }

  /**
   * Loads the connectors of the "Import" menu each time it opens, so that changes in the connector
   * settings show without reload. A load that still runs is cancelled.
   */
  protected loadImportConnectors(): void {
    this.importConnectorsLoad?.unsubscribe();
    this.importConnectors.set(null);
    this.importConnectorsError.set(null);
    const subscription = this.connectorApi.list().subscribe({
      next: (connectors) => {
        // Hides connectors whose type is not available in this mode (Google Photos in desktop mode).
        const desktop = this.auth.isDesktop();
        this.importConnectors.set(
          connectors.filter((connector) => connectorTypeAvailable(connector.type, desktop)),
        );
      },
      error: (err: unknown) => {
        const message = errorMessage(err);
        this.importConnectorsError.set(
          $localize`:@@editor.importMenu.loadError:Connectors could not be loaded: ${message}:error:`,
        );
      },
    });
    const removeDestroyHook = this.destroyRef.onDestroy(() => subscription.unsubscribe());
    subscription.add(removeDestroyHook);
    this.importConnectorsLoad = subscription;
  }

  /** Opens the import dialog of the connector's type for this connector. */
  protected openImport(connector: ConnectorSummary): void {
    switch (connector.type) {
      case 'immich':
        this.openImportDialog(ImportDialog, connector);
        break;
      case 'synology':
        this.openImportDialog(SynologyImportDialog, connector);
        break;
      case 'googlephotos':
        this.openImportDialog(GooglePhotosImportDialog, connector);
        break;
    }
  }

  protected openConnectorSettings(): void {
    void this.router.navigate(['/settings/connectors']);
  }

  /**
   * Opens an import dialog for `connector` (all take `ImportDialogData` and close with the
   * `ImportResult`); on success shows the result message and the new photos in the stash.
   */
  private openImportDialog(
    component: ComponentType<ImportDialog | SynologyImportDialog | GooglePhotosImportDialog>,
    connector: ConnectorSummary,
  ): void {
    const collage = this.store.collage();
    if (!collage) {
      return;
    }
    const data: ImportDialogData = {
      connector,
      photos: this.store.photos(),
      importPhotos: (request) => firstValueFrom(this.photoApi.import(collage.id, request)),
    };
    const ref = this.dialog.open<
      ImportDialog | SynologyImportDialog | GooglePhotosImportDialog,
      ImportDialogData,
      ImportResult
    >(component, {
      data,
      width: '960px',
      maxWidth: 'calc(100vw - 32px)',
    });
    ref.afterClosed().subscribe((result) => {
      if (result) {
        this.notification.success(importResultMessage(result));
        this.showInStash(result);
      }
    });
  }

  /**
   * Uploads the files chosen in the file input (at most 3 at the same time). At the end: one
   * success snackbar and all new photos in the stash, one error snackbar for the failed
   * files. Leaving the page cancels open requests; then nothing is applied or shown.
   */
  protected uploadFiles(input: HTMLInputElement): void {
    const files = Array.from(input.files ?? []);
    // Reset, so that the same files can be chosen again.
    input.value = '';
    const collage = this.store.collage();
    if (!collage || files.length === 0 || this.uploadProgress() !== null) {
      return;
    }
    let last: UploadBatchState | null = null;
    // Unsubscribe (not complete) on destroy: cancels the requests, `complete` does not run.
    const subscription = new Subscription();
    const removeDestroyHook = this.destroyRef.onDestroy(() => subscription.unsubscribe());
    subscription.add(
      uploadBatch(files, (file) => this.photoApi.upload(collage.id, file)).subscribe({
        next: (state) => {
          last = state;
          this.uploadProgress.set({ done: state.done, total: state.total });
        },
        complete: () => {
          removeDestroyHook();
          this.uploadProgress.set(null);
          if (last) {
            this.finishUpload(last);
          }
        },
      }),
    );
  }

  /**
   * Shows the result and the new photos in the stash. Only one snackbar is visible at a time, so with
   * failed files the error snackbar also holds the success text.
   */
  private finishUpload({ result, failures }: UploadBatchState): void {
    const hasResult = result.photos.length > 0 || result.skipped > 0;
    if (failures.length > 0) {
      const failed = uploadFailureMessage(failures);
      const imported = importResultMessage(result);
      this.notification.error(
        hasResult
          ? $localize`:@@editor.upload.partial:${imported}:imported:. ${failed}:failed:`
          : failed,
      );
    } else if (hasResult) {
      this.notification.success(importResultMessage(result));
    }
    this.showInStash(result);
  }

  /**
   * Adds the new photos to the stash and opens its tab; the user places them. Does nothing without new
   * photos (e.g. only skipped files).
   */
  private showInStash({ photos }: ImportResult): void {
    if (photos.length > 0) {
      this.store.addToStash(photos);
      this.sidebarTab.set('photos');
    }
  }

  /** The photo images that the canvas has loaded already (empty without a canvas). */
  private loadedImages(): PreloadedImages {
    return this.canvas()?.loadedImages() ?? new Map();
  }

  /**
   * Opens the export dialog; it downloads an image of the committed layout or the collage package.
   */
  protected openExport(): void {
    const collage = this.store.collage();
    const content = this.store.exportContent();
    if (!collage || !content) {
      return;
    }
    const data: ExportDialogData = {
      page: content.settings.page,
      runExport: async (options) => {
        const blob = await renderPageImage(content, options, this.loadedImages());
        const fileName = exportFileName(collage.name, options.format);
        if (this.auth.isDesktop()) {
          // No `<a download>` in the desktop webview: the backend shows the native save dialog and
          // writes the file. A cancel in the dialog is no error (dialog closes, no message).
          await firstValueFrom(this.desktopApi.saveFile(blob, fileName));
        } else {
          downloadBlob(blob, fileName);
        }
      },
      runPackageExport: async () => {
        // The server makes the package, so it must have the current state.
        if (!(await this.store.saveChanges())) {
          throw new ExportError('unsaved');
        }
        await this.packageExport.export(collage);
      },
    };
    this.dialog.open<ExportDialog, ExportDialogData, boolean>(ExportDialog, {
      data,
      width: '400px',
      maxWidth: 'calc(100vw - 32px)',
    });
  }

  /**
   * Opens the arrangement settings dialog for `mode`; on "Re-arrange" saves the settings and
   * arranges the photos (one undo step). The stash option of the dialog is not saved.
   */
  protected async openArrangement(mode: ArrangementMode): Promise<void> {
    const settings = this.store.settings();
    if (!settings) {
      return;
    }
    const result = await openArrangementSettingsDialog(this.dialog, {
      mode,
      grid: settings.grid,
      center: settings.center,
      heap: settings.heap,
      masonry: settings.masonry,
      blocks: settings.blocks,
      lengthUnit: this.lengthUnit(),
      hasPlacedPhotos: this.store.hasPlacedPhotos(),
      hasUnplacedPhotos: this.store.placedPhotos().length < this.store.photos().length,
    });
    const current = this.store.settings();
    if (result && current) {
      this.store.rearrangeWith({ ...current, ...result.settings }, result.includeStash);
    }
  }

  /** End of a drag from the stash: puts the photo on the canvas; nothing if it is not above it. */
  protected dropStashPhoto({ id, point }: StashDrop): void {
    const centre = this.canvas()?.clientToPage(point);
    if (centre) {
      this.store.placeOnCanvas(id, centre);
    }
  }

  /** Copies the photo in the stash and scrolls to the copy. */
  protected async copyStashPhoto(id: number): Promise<void> {
    const copy = await this.store.copyPhoto(id);
    if (copy) {
      this.stash()?.scrollToPhoto(copy.id);
    }
  }

  protected toggleSnapGrid(): void {
    this.snapGridOpen.update((open) => !open);
  }

  protected closeSnapGrid(): void {
    this.snapGridOpen.set(false);
  }

  /** Saves a change of the snapping popover (one undo step). */
  protected updateSnapGrid(snapGrid: SnapGridSettings): void {
    const settings = this.store.settings();
    if (settings) {
      this.store.updateSettings({ ...settings, snapGrid });
    }
  }

  /** Adds a helper line at the centre of the visible canvas area. */
  protected addHelperLine(orientation: HelperLineOrientation): void {
    this.store.addHelperLine(orientation, this.canvas()?.viewCentre() ?? null);
  }

  protected setSelectedAsCentre(): void {
    const id = this.store.selectedPhotoId();
    if (id !== null && !this.selectedIsCentrePhoto()) {
      this.store.setCenterPhoto(id);
    }
  }

  /** Starts the swap mode for the selected photo (and ends the pick mode), or ends it. */
  protected toggleSwap(): void {
    if (this.swapping()) {
      this.swapSourceId.set(null);
    } else if (this.canSwap()) {
      this.pickElement.set(null);
      this.swapSourceId.set(this.store.selectedPhotoId());
      this.openStashForSelection();
    }
  }

  /** Swap mode: the target photo was clicked; swaps it with the source photo and ends the mode. */
  protected swapWith(targetId: number): void {
    const sourceId = this.swapSourceId();
    if (sourceId !== null && this.swapping()) {
      this.store.swapPhotos(sourceId, targetId);
    }
    this.swapSourceId.set(null);
  }

  /** A photo of the stash was clicked: it goes to the active mode. */
  protected pickStashPhoto(photoId: number): void {
    if (this.swapping()) {
      this.swapWith(photoId);
    } else {
      this.pickFillPhoto(photoId);
    }
  }

  /**
   * Starts the pick mode for the selected text or shape, or ends it. A text can be gone already:
   * the commit before the start deletes a text without visible characters.
   */
  protected togglePickPhoto(): void {
    if (this.picking()) {
      this.endPick();
      return;
    }
    const text = this.store.selectedText();
    const shape = this.store.selectedShape();
    if (text || shape) {
      this.swapSourceId.set(null);
    }
    if (text) {
      this.pendingTextEdit.set(null);
      this.pickElement.set({ kind: 'text', id: text.id });
      this.openStashForSelection();
    } else if (shape) {
      this.pendingShapeEdit.set(null);
      this.pickElement.set({ kind: 'shape', id: shape.id });
      this.openStashForSelection();
    }
  }

  /**
   * Starts the pick mode for the page background (the canvas selection is cleared), or ends it.
   * Nothing if the committed type is not "Image" (the form can differ while it is invalid).
   */
  protected togglePickBackground(): void {
    if (this.pickingBackground()) {
      this.endPick();
      return;
    }
    if (!this.imageBackground()) {
      return;
    }
    this.store.select(null);
    this.swapSourceId.set(null);
    this.pickElement.set({ kind: 'background' });
    this.openStashForSelection();
  }

  /**
   * Pick mode: a photo was clicked; it becomes the background photo or the fill photo of the
   * element and the mode ends.
   */
  protected pickFillPhoto(photoId: number): void {
    const element = this.pickElement();
    if (element === null || !this.picking()) {
      return;
    }
    if (element.kind === 'background') {
      this.store.useAsBackground(photoId);
    } else if (element.kind === 'text') {
      this.store.setTextFillPhoto(element.id, photoId);
    } else {
      this.store.setShapeFillPhoto(element.id, photoId);
    }
    this.endPick();
  }

  /**
   * Esc ends the swap or pick mode; not while a dialog is open or when another element has already
   * used the key (e.g. the snap grid popover closes).
   */
  protected endModeOnEscape(event: Event): void {
    const active = this.swapping() || this.picking();
    if (!active || event.defaultPrevented || this.dialog.openDialogs.length > 0) {
      return;
    }
    event.preventDefault();
    this.cancelMode();
  }

  /** Ends the swap or pick mode without a change. */
  protected cancelMode(): void {
    if (this.picking()) {
      this.endPick();
    } else {
      this.swapSourceId.set(null);
    }
  }

  /** Crop button of the selection toolbar: same as a double-click on the photo. */
  protected startCropMode(photoId: number): void {
    this.canvas()?.startCropMode(photoId);
  }

  /** Adds a text and opens its "Edit text" popover with the focus in the text area. */
  protected addText(): void {
    this.pendingTextEdit.set({ id: this.store.addText(), focus: true });
  }

  /** Double-click on a text: selects it and opens its "Edit text" popover (focus in the text). */
  protected editText(id: string): void {
    this.store.select({ kind: 'text', id });
    this.pendingTextEdit.set({ id, focus: true });
  }

  /** Double-click on a shape: selects it and opens its "Edit shape" popover. */
  protected editShape(id: string): void {
    this.store.select({ kind: 'shape', id });
    this.pendingShapeEdit.set(id);
  }

  /** Keyboard shortcuts of the editor. */
  protected handleKey(event: KeyboardEvent): void {
    this.handleUndoRedoKey(event);
    this.handleDeleteKey(event);
    this.handleDuplicateKey(event);
  }

  /** Undo/redo shortcuts; not while a dialog is open or a form field has the focus. */
  private handleUndoRedoKey(event: KeyboardEvent): void {
    const command = undoRedoCommand(event);
    if (command === null || this.dialog.openDialogs.length > 0) {
      return;
    }
    event.preventDefault();
    if (command === 'undo') {
      this.store.undo();
    } else {
      this.store.redo();
    }
  }

  /**
   * Delete / Backspace: deletes the selected element; not while a dialog is open, the focus is in a
   * form field, an overlay or the side panel, or the swap or pick mode is on.
   */
  private handleDeleteKey(event: KeyboardEvent): void {
    if (
      isDeleteShortcut(event) &&
      this.dialog.openDialogs.length === 0 &&
      !this.swapping() &&
      !this.picking() &&
      this.deleteSelectedElement()
    ) {
      event.preventDefault();
    }
  }

  /**
   * Ctrl/Cmd+D: duplicates the selected element. The browser default (add bookmark) is blocked,
   * except while a dialog is open or a form field has the focus. No duplicate for a held key, in an
   * overlay or the side panel, in the swap or pick mode, or without the selection toolbar (nothing
   * selected, drag, rotation, resize, crop mode).
   */
  private handleDuplicateKey(event: KeyboardEvent): void {
    if (!isDuplicateShortcut(event) || this.dialog.openDialogs.length > 0) {
      return;
    }
    event.preventDefault();
    if (
      !event.repeat &&
      !isInControlArea(event.target) &&
      !this.swapping() &&
      !this.picking() &&
      this.toolbarAnchor() !== null
    ) {
      this.duplicateSelected();
    }
  }

  /** Duplicates the selected text, shape or photo (shortcut and button of the selection toolbar). */
  protected duplicateSelected(): void {
    const offsetMm = this.canvas()?.screenToPageLength(DUPLICATE_OFFSET_PX) ?? null;
    if (offsetMm === null) {
      return;
    }
    const text = this.store.selectedText();
    const shape = this.store.selectedShape();
    const photo = this.store.selectedPhoto();
    if (text) {
      this.store.duplicateText(text.id, offsetMm);
    } else if (shape) {
      this.store.duplicateShape(shape.id, offsetMm);
    } else if (photo) {
      void this.store.duplicatePhoto(photo.id, offsetMm);
    }
  }

  /**
   * Deletes the selected element (one undo step): a helper line, text or shape is removed, a photo goes
   * to the stash (the photo itself is never deleted). Returns false if there is nothing to delete
   * (also for a photo that is only in the stash), while the element is dragged, rotated or resized,
   * or while the crop mode is on (no anchor).
   */
  private deleteSelectedElement(): boolean {
    const line = this.store.selectedHelperLine();
    if (line) {
      const anchor = this.helperLineAnchor();
      if (anchor?.id !== line.id || anchor.dragging) {
        return false;
      }
      this.store.deleteHelperLine(line.id);
      return true;
    }
    if (this.toolbarAnchor() === null) {
      return false;
    }
    const text = this.store.selectedText();
    if (text) {
      this.store.deleteText(text.id);
      return true;
    }
    const shape = this.store.selectedShape();
    if (shape) {
      this.store.deleteShape(shape.id);
      return true;
    }
    const photo = this.store.selectedPhoto();
    if (photo && isPlaced(photo.props)) {
      this.store.removeFromCanvas(photo.id);
      return true;
    }
    return false;
  }

  /**
   * Called by the leave guard before the editor closes: if the layout is not saved or the
   * thumbnail is not up to date, shows the loader, saves and updates the thumbnail (max.
   * `LEAVE_TIMEOUT_MS`). Always resolves `true`: the navigation is never blocked.
   */
  async prepareLeave(): Promise<boolean> {
    if (!this.store.hasPendingLeaveWork()) {
      return true;
    }
    this.leaving.set(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        this.store.saveAndUpdateThumbnail().then(() => 'done' as const),
        new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), LEAVE_TIMEOUT_MS);
        }),
      ]);
      if (result === 'timeout') {
        console.warn(
          `Editor leave: save and thumbnail update not done after ${LEAVE_TIMEOUT_MS} ms`,
        );
      }
    } catch (err) {
      console.warn('Editor leave: save and thumbnail update failed', err);
    } finally {
      clearTimeout(timer);
      this.leaving.set(false);
    }
    return true;
  }

  /** Images of the canvas have finished loading: the thumbnail check of the open can run. */
  protected onImagesSettled(): void {
    this.runThumbnailOpenCheck();
  }

  /** Tab or window hidden: updates the thumbnail if it is not up to date. */
  protected updateThumbnailIfHidden(): void {
    if (document.visibilityState === 'hidden') {
      this.store.updateThumbnailOnHide();
    }
  }

  /**
   * Start of a mode that accepts a photo of the stash: opens the side panel with the tab "Photos".
   * The end of the mode is handled in the constructor (see `restoreSidebarAfterSelection`).
   */
  private openStashForSelection(): void {
    if (!this.sidebarOpen()) {
      this.sidebarOpen.set(true);
      this.sidebarOpenedForSelection = true;
    }
    this.sidebarTab.set('photos');
  }

  /**
   * End of a photo selection: closes the side panel again if it lies over the canvas and the start
   * of the selection has opened it. The tab stays.
   */
  private restoreSidebarAfterSelection(): void {
    if (this.sidebarOpenedForSelection && this.sidebarOverlay()) {
      this.sidebarOpen.set(false);
    }
    this.sidebarOpenedForSelection = false;
  }

  /**
   * Ends the pick mode; for a text or shape it opens the edit popover again (text: without the
   * focus in the text).
   */
  private endPick(): void {
    const element = this.pickElement();
    this.pickElement.set(null);
    if (element?.kind === 'text') {
      this.pendingTextEdit.set({ id: element.id, focus: false });
    } else if (element?.kind === 'shape') {
      this.pendingShapeEdit.set(element.id);
    }
  }

  /** Runs the stale/missing thumbnail check once, when the canvas has loaded all images. */
  private runThumbnailOpenCheck(): void {
    const canvas = this.canvas();
    if (!this.thumbnailOpenCheckPending || !canvas?.sceneRendered() || !canvas.allImagesLoaded()) {
      return;
    }
    this.thumbnailOpenCheckPending = false;
    this.store.updateThumbnailIfStale();
  }

  protected warnIfUnsaved(event: BeforeUnloadEvent): void {
    if (this.store.hasUnsavedChanges()) {
      event.preventDefault();
    }
  }

  private async load(id: number): Promise<void> {
    if ((await this.store.load(id)) === 'notFound') {
      this.notification.error($localize`:@@editor.notFound:Collage not found`);
      await this.router.navigate(['/collages']);
    }
  }
}
