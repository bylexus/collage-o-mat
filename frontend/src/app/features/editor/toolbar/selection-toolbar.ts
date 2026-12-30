import { CdkDrag, CdkDragHandle, DragRef, Point } from '@angular/cdk/drag-drop';
import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ConnectedPosition,
  FlexibleConnectedPositionStrategy,
  OverlayModule,
} from '@angular/cdk/overlay';
import {
  afterEveryRender,
  afterNextRender,
  Component,
  computed,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { BorderSettings } from '../../../core/models/collage';
import { Photo, PhotoAdjust } from '../../../core/models/photo';
import type { Shadow } from '../../../core/models/shadow';
import type { CollageShape, ShapeProps } from '../../../core/models/shape';
import { CollageText, TextProps } from '../../../core/models/text';
import type { SelectionToolbarAnchor } from '../canvas/element-anchor';
import { duplicateShortcutLabel } from '../shortcuts';
import { FrameRatio } from '../geometry/frame-ratio';
import { LengthUnit } from '../geometry/length-unit';
import { PhotoAdjustSection } from '../photo-panel/photo-adjust-section';
import { PhotoBorderSection } from '../photo-panel/photo-border-section';
import { PhotoFrameRatioSection } from '../photo-panel/photo-frame-ratio-section';
import { PhotoShadowSection } from '../photo-panel/photo-shadow-section';
import { ShapeBorderSection } from '../shape-panel/shape-border-section';
import { ShapeEditSection } from '../shape-panel/shape-edit-section';
import { TextEditSection } from '../text-panel/text-edit-section';
import { TextOutlineSection } from '../text-panel/text-outline-section';
import {
  choosePopoverPlacement,
  PopoverPlacementInput,
  popoverPlacementAt,
  PopoverSide,
} from './popover-placement';
import { ElementShadowSection } from '../fields/element-shadow-section';

/** Kind of the selected element the toolbar is for. */
type SelectionToolbarKind = 'photo' | 'text' | 'shape';

/** Request to open the "Edit text" popover of a text. */
export interface TextEditRequest {
  id: string;
  /** The text area gets the focus and its text is selected ("Add text", double-click). */
  focus: boolean;
}

/** Popover of a toolbar button. */
type ToolbarPopoverId =
  | 'photoFrameRatio'
  | 'photoBorder'
  | 'photoShadow'
  | 'photoAdjust'
  | 'textEdit'
  | 'textOutline'
  | 'textShadow'
  | 'shapeEdit'
  | 'shapeBorder'
  | 'shapeShadow';

/** Toolbar button that opens a popover; `label` is also the accessible name of the popover. */
interface PopoverButton {
  id: ToolbarPopoverId;
  icon: string;
  label: string;
  /** Text below the icon on touch devices. */
  shortLabel: string;
}

const BORDER_LABELS = {
  label: $localize`:@@editor.toolbar.border:Border`,
  shortLabel: $localize`:@@editor.toolbar.short.border:Border`,
};
const SHADOW_LABELS = {
  label: $localize`:@@editor.toolbar.shadow:Shadow`,
  shortLabel: $localize`:@@editor.toolbar.short.shadow:Shadow`,
};
const EDIT_SHORT_LABEL = $localize`:@@editor.toolbar.short.edit:Edit`;

/** The popover buttons of each element kind, in display order. */
const POPOVER_BUTTONS: Readonly<Record<SelectionToolbarKind, readonly PopoverButton[]>> = {
  photo: [
    {
      id: 'photoFrameRatio',
      icon: 'aspect_ratio',
      label: $localize`:@@editor.frameRatio.heading:Frame ratio`,
      shortLabel: $localize`:@@editor.toolbar.short.ratio:Ratio`,
    },
    { id: 'photoBorder', icon: 'border_style', ...BORDER_LABELS },
    { id: 'photoShadow', icon: 'shadow', ...SHADOW_LABELS },
    {
      id: 'photoAdjust',
      icon: 'tune',
      label: $localize`:@@editor.toolbar.adjust:Adjustments`,
      shortLabel: $localize`:@@editor.toolbar.short.adjust:Adjust`,
    },
  ],
  text: [
    {
      id: 'textEdit',
      icon: 'edit',
      label: $localize`:@@editor.toolbar.editText:Edit text`,
      shortLabel: EDIT_SHORT_LABEL,
    },
    {
      id: 'textOutline',
      icon: 'format_color_text',
      label: $localize`:@@editor.toolbar.outline:Outline`,
      shortLabel: $localize`:@@editor.toolbar.short.outline:Outline`,
    },
    { id: 'textShadow', icon: 'shadow', ...SHADOW_LABELS },
  ],
  shape: [
    {
      id: 'shapeEdit',
      icon: 'edit',
      label: $localize`:@@editor.shape.edit:Edit shape`,
      shortLabel: EDIT_SHORT_LABEL,
    },
    { id: 'shapeBorder', icon: 'border_style', ...BORDER_LABELS },
    { id: 'shapeShadow', icon: 'shadow', ...SHADOW_LABELS },
  ],
};

/** The open popover and the toolbar button it is connected to. */
interface OpenPopover {
  id: ToolbarPopoverId;
  origin: CdkOverlayOrigin;
}

/** Existing gap between the selected element and its toolbar (also set in `editor.page.scss`). */
const ELEMENT_TOOLBAR_OFFSET = 8;

/**
 * Top left corner of the popover at the top left corner of its button: only the reference point for
 * the offsets that `SelectionToolbar.placePopover` calculates.
 */
const POPOVER_POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'top' },
];

/**
 * Floating icon row below the selected photo or text (presentational). The owner places it at the
 * anchor reported by the canvas. Direct actions are outputs; the popover buttons open the section
 * of the element in a CDK overlay connected to the button (one popover at a time) and forward its
 * outputs. The owner can request the "Edit text" popover for a text (`openTextEditFor`): it opens
 * as soon as the toolbar shows that text, if requested with the focus in its text area.
 *
 * The grip bar at the top of a popover moves it inside the window (`cdkDrag`); each open starts at
 * the default place.
 *
 * A popover closes on its button, Escape, a click outside it (the click itself works as usual), a
 * change of the selected element, when the swap or pick mode starts (the toolbar then shows only
 * the button of the mode), and when the toolbar is removed (the owner hides it during a gesture and in crop
 * mode).
 */
@Component({
  selector: 'app-selection-toolbar',
  imports: [
    OverlayModule,
    CdkDrag,
    CdkDragHandle,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    PhotoAdjustSection,
    PhotoBorderSection,
    PhotoFrameRatioSection,
    PhotoShadowSection,
    ShapeBorderSection,
    ShapeEditSection,
    TextEditSection,
    TextOutlineSection,
    ElementShadowSection,
  ],
  templateUrl: './selection-toolbar.html',
  styleUrl: './selection-toolbar.scss',
  host: {
    role: 'toolbar',
    '[attr.aria-label]': 'toolbarLabels[kind()]',
    '[style.visibility]': "elementBesideCanvas() ? 'hidden' : null",
    '(window:resize)': 'placePopover()',
  },
})
export class SelectionToolbar {
  readonly kind = input.required<SelectionToolbarKind>();
  /** Bottom centre and axis-aligned bounds size of the selected element in canvas container px. */
  readonly selectionAnchor = input.required<SelectionToolbarAnchor>();
  /** Photo only: the selected photo (input of the photo popovers). */
  readonly photo = input<Photo | null>(null);
  /** Photo only: default border of the collage (border popover). */
  readonly defaultBorder = input<BorderSettings | null>(null);
  /** Photo only: default shadow of the collage (shadow popover). */
  readonly defaultShadow = input<Shadow | null>(null);
  /** Text only: the selected text with its committed props (input of the text popovers). */
  readonly text = input<CollageText | null>(null);
  /** Shape only: the selected shape with its committed props. */
  readonly shape = input<CollageShape | null>(null);
  /**
   * Text only: request to open the "Edit text" popover of a text as soon as the toolbar shows that
   * text; `textEditOpened` reports that it is open.
   */
  readonly openTextEditFor = input<TextEditRequest | null>(null);
  /**
   * Shape only: id of a shape whose "Edit shape" popover is to be opened as soon as the toolbar
   * shows it; `shapeEditOpened` reports that it is open.
   */
  readonly openShapeEditFor = input<string | null>(null);
  /** Text and shape: id of the collage (fill photo in the edit popover). */
  readonly collageId = input(0);
  /** Text and shape: photos of the collage (image fill in the edit popover). */
  readonly collagePhotos = input<readonly Photo[]>([]);
  /**
   * Text and shape: pick mode (selection of the fill photo) is on. The toolbar then shows only the
   * active button of the mode (a click ends it); an open popover closes.
   */
  readonly picking = input(false);
  /** Display unit of the lengths with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** Photo only: the photo is the background image (the "Use as background" action is off). */
  readonly isBackground = input(false);
  /**
   * Photo only: swap mode is on for this photo. The toolbar then shows only the active Swap button
   * (a click ends the mode); an open popover closes.
   */
  readonly swapping = input(false);
  /** Photo only: the Swap button can start the swap mode (else disabled). */
  readonly canSwap = input(false);
  /** Photo only: tooltip of the Swap button (explains the disabled states and the active mode). */
  readonly swapHint = input('');
  /** Photo only: show the "Set as centre" button (center arrangement mode). */
  readonly showSetCentre = input(false);
  /** Photo only: the photo is the centre photo ("Set as centre" is disabled). */
  readonly isCentrePhoto = input(false);
  /** Photo only: tooltip of the "Set as centre" button (explains the disabled state). */
  readonly setCentreHint = input('');

  /** Photo only: a photo copy is running (the Duplicate button is disabled). */
  readonly duplicating = input(false);

  /** Photo only: start crop mode. */
  readonly crop = output<void>();
  readonly bringToFront = output<void>();
  readonly sendToBack = output<void>();
  /** Photo only: make the photo the background image. */
  readonly useAsBackground = output<void>();
  /** Photo only: start the swap mode, or end it in swap mode. */
  readonly swap = output<void>();
  /** Photo only: make the photo the centre photo of the center arrangement. */
  readonly setCentre = output<void>();
  /** Duplicate the element. */
  readonly duplicate = output<void>();
  /** Photo only: take the photo off the canvas (it stays in the photo stash). */
  readonly removeFromCanvas = output<void>();
  /** Text and shape only: delete the element. */
  readonly delete = output<void>();
  /** Photo only: see `PhotoFrameRatioSection`. */
  readonly frameRatioChange = output<FrameRatio>();
  /** Photo only: see `PhotoBorderSection`. */
  readonly borderChange = output<BorderSettings | null>();
  readonly borderPreview = output<BorderSettings>();
  /** Photo only: see `PhotoShadowSection`. */
  readonly shadowChange = output<Shadow | null>();
  readonly shadowPreview = output<Shadow>();
  /** Photo only: see `PhotoAdjustSection`. */
  readonly adjustChange = output<PhotoAdjust | null>();
  readonly adjustPreview = output<PhotoAdjust>();
  /** Text only: full props of a committed edit in a text popover (see `TextEditSection`). */
  readonly textChange = output<TextProps>();
  /** Text only: full props while a text popover field is edited (not committed). */
  readonly textPreview = output<TextProps>();
  /** Text and shape: start the pick mode for the fill photo, or end it in pick mode. */
  readonly pickPhoto = output<void>();
  /** Text only: the popover requested with `openTextEditFor` is open. */
  readonly textEditOpened = output<void>();
  /** Shape only: full props of a committed edit in a shape popover (see `ShapeEditSection`). */
  readonly shapeChange = output<ShapeProps>();
  /** Shape only: full props while a shape popover field is edited (not committed). */
  readonly shapePreview = output<ShapeProps>();
  /** Shape only: the popover requested with `openShapeEditFor` is open. */
  readonly shapeEditOpened = output<void>();

  protected readonly popoverPositions = POPOVER_POSITIONS;
  protected readonly popoverButtons = POPOVER_BUTTONS;

  /** Kind and id of the selected element; changes only when another element is selected. */
  private readonly elementKey = computed(
    () => `${this.kind()}:${this.photo()?.id ?? this.text()?.id ?? this.shape()?.id ?? ''}`,
  );

  /** The open popover; `null` if none. Closed when another element is selected. */
  protected readonly openPopover = linkedSignal<string, OpenPopover | null>({
    source: this.elementKey,
    computation: () => null,
  });

  /**
   * The element is completely left of the canvas (panned away). The toolbar can go over the side
   * panel, but must not stay there without a visible element.
   */
  protected readonly elementBesideCanvas = computed(() => {
    const { x, elementWidth } = this.selectionAnchor();
    return x + elementWidth / 2 <= 0;
  });

  /** Side of the open popover (see `placePopover`). */
  private popoverSide: { open: OpenPopover; side: PopoverSide } | null = null;
  private readonly popoverOverlay = viewChild(CdkConnectedOverlay);
  /** Drag of the popover surface (grip bar). */
  private readonly popoverDrag = viewChild(CdkDrag);
  /** The popover buttons that are shown (see `originOf`). */
  private readonly popoverOrigins = viewChildren(CdkOverlayOrigin);
  /** The section of the open "Edit text" popover. */
  private readonly textEditSection = viewChild(TextEditSection);
  /** The text area of the next "Edit text" section gets the focus (popover opened on request). */
  private readonly focusTextPending = signal(false);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly hostElement: ElementRef<HTMLElement> = inject(ElementRef);

  constructor() {
    // Opens the requested "Edit text" popover once the shown text and its button exist (the
    // request can come before the toolbar is shown, e.g. right after "Add text").
    effect(() => {
      const text = this.text();
      const origin = this.originOf('textEdit');
      const request = this.openTextEditFor();
      if (this.kind() !== 'text' || !text || !origin || request?.id !== text.id) {
        return;
      }
      untracked(() => {
        this.openPopover.set({ id: 'textEdit', origin });
        this.focusTextPending.set(request.focus);
        this.textEditOpened.emit();
      });
    });
    // Opens the requested "Edit shape" popover, as for texts.
    effect(() => {
      const shape = this.shape();
      const origin = this.originOf('shapeEdit');
      const requested = this.openShapeEditFor();
      if (this.kind() !== 'shape' || !shape || !origin || requested !== shape.id) {
        return;
      }
      untracked(() => {
        this.openPopover.set({ id: 'shapeEdit', origin });
        this.shapeEditOpened.emit();
      });
    });
    // Focuses the text area after the popover with the section is rendered.
    effect(() => {
      const section = this.textEditSection();
      if (!section || !this.focusTextPending()) {
        return;
      }
      this.focusTextPending.set(false);
      afterNextRender(() => section.focusText(), { injector: this.injector });
    });
    // Swap and pick mode show only their button: the open popover closes when the mode starts.
    effect(() => {
      if (this.swapping() || this.picking()) {
        untracked(() => this.closePopover());
      }
    });
    // A switch to another popover keeps the overlay (and the surface) attached: start the new
    // popover at the default place. A popover that opens is a new surface without a drag offset.
    effect(() => {
      this.openPopover();
      untracked(() => this.popoverDrag()?.reset());
    });
    // The toolbar follows the element (pan/zoom, size changes of a preview), but a connected
    // overlay is placed again only on window scroll/resize: place the open popover after each render.
    afterEveryRender({ write: () => this.placePopover() });
  }

  /** Accessible name of the open popover (its button label). */
  protected readonly popoverLabel = computed(
    () => POPOVER_BUTTONS[this.kind()].find((button) => this.isOpen(button.id))?.label ?? null,
  );

  /** The button of a popover; `undefined` while it is not rendered (e.g. for another element kind). */
  private originOf(id: ToolbarPopoverId): CdkOverlayOrigin | undefined {
    return this.popoverOrigins().find(
      ({ elementRef }) => (elementRef.nativeElement as HTMLElement).dataset['popover'] === id,
    );
  }

  protected isOpen(id: ToolbarPopoverId): boolean {
    return this.openPopover()?.id === id;
  }

  /** Opens the popover of a button, or closes it if it is open (one popover at a time). */
  protected togglePopover(id: ToolbarPopoverId, origin: CdkOverlayOrigin): void {
    this.openPopover.set(this.isOpen(id) ? null : { id, origin });
  }

  /**
   * Places the open popover below, right or left of the selected element (see
   * `choosePopoverPlacement`). The size of the popover does not depend on the place (see
   * `.toolbar-popover`). The side is selected when the popover opens; it changes later only if the
   * popover is no longer visible enough there. After a drag (CSS transform of the surface, not of
   * the pane) the popover only follows its button, so that it does not jump away from the place
   * that the user selected.
   */
  protected placePopover(): void {
    const open = this.openPopover();
    const overlayRef = this.popoverOverlay()?.overlayRef;
    const surface = overlayRef?.overlayElement.querySelector<HTMLElement>('.toolbar-popover');
    if (open === null || !overlayRef?.hasAttached() || !surface) {
      return;
    }
    const current = this.popoverSide?.open === open ? this.popoverSide.side : null;
    const drag = this.popoverDrag()?.getFreeDragPosition();
    if (current && drag && (drag.x !== 0 || drag.y !== 0)) {
      overlayRef.updatePosition();
      return;
    }
    const viewport = this.document.documentElement;
    const button = open.origin.elementRef.nativeElement.getBoundingClientRect();
    const toolbar = this.hostElement.nativeElement.getBoundingClientRect();
    const { elementWidth, elementHeight } = this.selectionAnchor();
    // The toolbar is centred below the element.
    const elementCentreX = toolbar.left + toolbar.width / 2;
    const elementBottom = toolbar.top - ELEMENT_TOOLBAR_OFFSET;
    const input: PopoverPlacementInput = {
      // Without the CSS transform of a drag.
      popover: { width: surface.offsetWidth, height: surface.offsetHeight },
      window: { width: viewport.clientWidth, height: viewport.clientHeight },
      button,
      toolbar,
      element: {
        left: elementCentreX - elementWidth / 2,
        right: elementCentreX + elementWidth / 2,
        top: elementBottom - elementHeight,
        bottom: elementBottom,
      },
    };
    const placement =
      (current && popoverPlacementAt(current, input)) ?? choosePopoverPlacement(input);
    this.popoverSide = { open, side: placement.side };

    const strategy = overlayRef.getConfig().positionStrategy as FlexibleConnectedPositionStrategy;
    strategy.withDefaultOffsetX(Math.round(placement.left - button.left));
    strategy.withDefaultOffsetY(Math.round(placement.top - button.top));
    overlayRef.updatePosition();
  }

  /**
   * Drag limit of the popover surface: inside the window, but a side where the surface already
   * goes out of the window at drag start (e.g. no side has enough space) is limited only to that
   * start position. Like this the surface does not jump at drag start (the CDK boundary clamps the
   * whole surface into the window at the first move), it follows the pointer and can be dragged
   * back into the window. Returns the top-left corner of the surface (window coordinates).
   */
  protected readonly constrainPopoverDrag = (
    pointer: Point,
    _ref: DragRef,
    start: DOMRect,
    pickup: Point,
  ): Point => {
    const viewport = this.document.documentElement;
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
    return {
      x: clamp(
        pointer.x - pickup.x,
        Math.min(0, start.left),
        Math.max(viewport.clientWidth - start.width, start.left),
      ),
      y: clamp(
        pointer.y - pickup.y,
        Math.min(0, start.top),
        Math.max(viewport.clientHeight - start.height, start.top),
      ),
    };
  };

  protected closePopover(): void {
    this.openPopover.set(null);
  }

  /**
   * Click outside the popover: closes it, except for a click on another overlay (e.g. the
   * backdrop of a select panel opened in the popover, if the panel is not a native popover).
   */
  protected closeOnOutsideClick(event: MouseEvent): void {
    const target = event.composedPath()[0];
    if (target instanceof Element && target.closest('.cdk-overlay-backdrop, .cdk-overlay-pane')) {
      return;
    }
    this.closePopover();
  }

  protected readonly toolbarLabels: Record<SelectionToolbarKind, string> = {
    photo: $localize`:@@editor.toolbar.photo:Selected photo`,
    text: $localize`:@@editor.toolbar.text:Selected text`,
    shape: $localize`:@@editor.shape.toolbar:Selected shape`,
  };
  protected readonly cropLabel = $localize`:@@editor.toolbar.crop:Crop`;
  protected readonly bringToFrontLabel = $localize`:@@editor.toolbar.bringToFront:Bring to front`;
  protected readonly sendToBackLabel = $localize`:@@editor.toolbar.sendToBack:Send to back`;
  protected readonly useAsBackgroundLabel = $localize`:@@editor.toolbar.useAsBackground:Use as background`;
  protected readonly swapLabel = $localize`:@@editor.swap:Swap photos`;
  protected readonly setCentreLabel = $localize`:@@editor.setCentre:Set as centre`;
  protected readonly isBackgroundLabel = $localize`:@@editor.toolbar.isBackground:Background image`;
  protected readonly duplicateLabel = $localize`:@@editor.toolbar.duplicate:Duplicate (${duplicateShortcutLabel()}:shortcut:)`;
  protected readonly removeFromCanvasLabel = $localize`:@@editor.toolbar.removeFromCanvas:Remove from canvas`;
  protected readonly movePopoverLabel = $localize`:@@editor.toolbar.movePopover:Move`;
  protected readonly pickPhotoLabel = $localize`:@@editor.imageFill.pickLabel:Select photo`;
  protected readonly pickPhotoHint = $localize`:@@editor.imageFill.pickActiveHint:Click the photo for the letters (Esc to cancel)`;
  protected readonly pickShapePhotoHint = $localize`:@@editor.shape.pickActiveHint:Click the photo for the shape (Esc to cancel)`;
  protected readonly deleteTextLabel = $localize`:@@editor.toolbar.deleteText:Delete text`;
  protected readonly deleteShapeLabel = $localize`:@@editor.shape.delete:Delete shape`;
}
