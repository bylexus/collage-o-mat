/**
 * Collage DTOs and the `settings` JSON document of a collage (owned by the frontend; the backend
 * only stores it). Contains pure helpers for page presets, defaults and labels.
 */

import type { ErrorParams } from './api-error';
import type { Photo, PhotoProps, UnplacedProps } from './photo';
import type { Shadow } from './shadow';
import type { CollageShape } from './shape';
import type { CollageText } from './text';
import { mmToPx } from './units';

/** Ids of the page presets with a fixed size. */
type FixedPagePresetId = 'A5' | 'A4' | 'A3' | 'Letter' | '30x30';

/** Ids of all page presets; `Custom` means a free width and height. */
export type PagePresetId = FixedPagePresetId | 'Custom';

export type PageOrientation = 'portrait' | 'landscape';

export type ArrangementMode = 'grid' | 'center' | 'heap' | 'masonry' | 'blocks';

/** All arrangement modes. */
const ARRANGEMENT_MODES: readonly ArrangementMode[] = [
  'grid',
  'center',
  'heap',
  'masonry',
  'blocks',
];

const PAGE_ORIENTATIONS: readonly PageOrientation[] = ['portrait', 'landscape'];

/** Unit of the lengths shown and entered in the editor; the stored values are always in mm. */
export type DisplayUnit = 'mm' | 'px';

/** All display units. */
export const DISPLAY_UNITS: readonly DisplayUnit[] = ['mm', 'px'];

/** Page size in millimetres. */
export interface PageSize {
  widthMm: number;
  heightMm: number;
}

export interface PageSettings extends PageSize {
  preset: PagePresetId;
  orientation: PageOrientation;
  dpi: number;
}

/**
 * Kind of the photo border: no border, a simple colour border, a Polaroid-style card or photo
 * corners (four triangles at the frame corners).
 */
export type BorderType = 'none' | 'color' | 'polaroid' | 'corners';

/** All border types. */
export const BORDER_TYPES: readonly BorderType[] = ['none', 'color', 'polaroid', 'corners'];

/** Pre-defined Polaroid card formats (sizes in `features/editor/border-geometry.ts`). */
export type PolaroidFormat = 'p600' | 'go' | 'spectra';

/** All Polaroid formats. */
export const POLAROID_FORMATS: readonly PolaroidFormat[] = ['p600', 'go', 'spectra'];

/**
 * How the size of the photo corners or the corner radius is given: in mm, or in % of the shorter
 * frame side.
 */
export type CornerSizeMode = 'fixed' | 'relative';

/** All corner size modes. */
export const CORNER_SIZE_MODES: readonly CornerSizeMode[] = ['fixed', 'relative'];

/**
 * Values of the `color` border type: a filled border of `widthMm` inside the frame, in a solid
 * colour or a gradient (`FillSettings`; missing in old data = solid colour and the default
 * gradient). With a transparent fill, `backdropBlurMm` (> 0) blurs what shows through the border
 * (frosted glass); 0 = no blur. Missing in old data = 0.
 */
export interface ColorBorderSettings extends FillSettings {
  widthMm: number;
  backdropBlurMm: number;
}

/**
 * Values of the `polaroid` border type: a card of the `format` (scaled to the frame, thick border
 * at the bottom) with the card fill (`FillSettings`). The fill and `backdropBlurMm` as in
 * `ColorBorderSettings`.
 */
export interface PolaroidBorderSettings extends FillSettings {
  format: PolaroidFormat;
  backdropBlurMm: number;
}

/**
 * Values of the `corners` border type: four triangles in `color` at the frame corners. The leg
 * length is `sizeMm` (mode `fixed`) or `sizePercent` % of the shorter frame side (mode `relative`);
 * both values are kept.
 */
export interface CornersBorderSettings {
  color: string;
  sizeMode: CornerSizeMode;
  sizeMm: number;
  sizePercent: number;
}

/**
 * Corner radius of a photo and its border: `sizeMm` (mode `fixed`) or `sizePercent` % of the shorter
 * frame side (mode `relative`; 50 % = circle or pill shape); both values are kept.
 */
export interface RadiusSettings {
  sizeMode: CornerSizeMode;
  sizeMm: number;
  sizePercent: number;
}

/**
 * Photo border: the selected `type` and the values of each type (kept when the type changes, so
 * switching back restores them). Type `none` has no values. `radius` is one value for all types
 * (also kept when the type changes); type `corners` does not use it.
 */
export interface BorderSettings {
  type: BorderType;
  color: ColorBorderSettings;
  polaroid: PolaroidBorderSettings;
  corners: CornersBorderSettings;
  radius: RadiusSettings;
}

export interface GridSettings {
  /** `null` = computed from the photo count. */
  rows: number | null;
  /** `null` = computed from the photo count. */
  cols: number | null;
  gapMm: number;
  marginMm: number;
  /** Photos in random order instead of import order. */
  randomOrder: boolean;
}

/**
 * How the center mode places the photos in the areas around the centre photo: `blocks` = areas cut
 * into blocks that follow the image aspects, `masonry` = justified lines with an automatic line count
 * and little crop, `grid` = a fixed number of lines per area.
 */
export type CenterLayout = 'blocks' | 'masonry' | 'grid';

/** All center layouts. */
export const CENTER_LAYOUTS: readonly CenterLayout[] = ['blocks', 'masonry', 'grid'];

/** Layout of collages saved before `center.layout` existed (independent of the default layout). */
const LEGACY_CENTER_LAYOUT: CenterLayout = 'grid';

export interface CenterSettings {
  /** `null` = the first photo. The backend remaps it on duplicate (backend/internal/collage). */
  centerPhotoId: number | null;
  sizePercent: number;
  gapMm: number;
  marginMm: number;
  /** Photos in the top lane; `null` = auto (distributed by lane area). */
  topCount: number | null;
  /** Photos beside the centre photo (split left/right, odd: one more left); `null` = auto. */
  middleCount: number | null;
  /** Photos in the bottom lane; `null` = auto. */
  bottomCount: number | null;
  layout: CenterLayout;
  /** Rows in the top area (only layout `grid`, as the other row and column counts). */
  topLines: number;
  /** Columns on each side of the centre photo. */
  middleLines: number;
  /**
   * Rows on each side of the centre photo; if set, the photo count beside the centre photo is
   * `middleRows` × `middleLines` × 2 instead of `middleCount`. `null` = auto (from the photo count).
   */
  middleRows: number | null;
  /** Rows in the bottom area. */
  bottomLines: number;
  /** Photos in random order instead of import order (the centre photo stays fixed). */
  randomOrder: boolean;
}

/**
 * Frame aspect of the heap mode: `full` = the image aspect (whole image), else a print aspect
 * `w:h` (landscape for a landscape or square image, portrait for a portrait image; cover crop).
 */
export type HeapAspect = 'full' | '3:2' | '4:3' | '1:1' | '5:4';

/** All heap frame aspects. */
export const HEAP_ASPECTS: readonly HeapAspect[] = ['full', '3:2', '4:3', '1:1', '5:4'];

/** Settings of the "random heap" mode: photos with random position, size and rotation. */
export interface HeapSettings {
  aspect: HeapAspect;
  /** Total photo area in % of the content area (more than 100 = the photos overlap). */
  coveragePercent: number;
  /** Random size change per photo, ± % of the side length. */
  sizeVariationPercent: number;
  /** Random rotation per photo, ± degrees; 0 = no rotation. */
  maxRotationDeg: number;
  marginMm: number;
}

/** Line direction of the masonry mode: `rows` = horizontal lines, `columns` = vertical lines. */
export type MasonryDirection = 'rows' | 'columns';

/** All masonry directions. */
export const MASONRY_DIRECTIONS: readonly MasonryDirection[] = ['rows', 'columns'];

/**
 * Settings of the "masonry" mode: justified lines (rows or columns) of equal thickness; the photos
 * are distributed to the lines with as little crop as possible.
 */
export interface MasonrySettings {
  direction: MasonryDirection;
  /** Number of lines (rows or columns); `null` = auto (the count with the least crop). */
  count: number | null;
  gapMm: number;
  marginMm: number;
  /** Random good split instead of the deterministic best fit. */
  randomOrder: boolean;
}

/**
 * Settings of the "blocks" mode: the page is cut into blocks that follow the image aspects (little
 * crop, similar photo sizes).
 */
export interface BlocksSettings {
  /** Number of photos on the page (the others are placed beside it); `null` = all. */
  count: number | null;
  gapMm: number;
  marginMm: number;
  /** Random photos (if `count` is set) and blocks instead of the first photos and a fixed result. */
  randomOrder: boolean;
}

/**
 * Snapping for moving and resizing elements by hand: an invisible snap grid (not related to the
 * "grid" arrangement mode; lines start at the margin of the active arrangement mode) and, on its
 * own, object snapping.
 */
export interface SnapGridSettings {
  /** The grid is on. */
  enabled: boolean;
  /** Side of a square grid cell. */
  sizeMm: number;
  /** Elements snap to the edges and, in a move, to the centres of the other elements and of the page. */
  snapToObjects: boolean;
  /**
   * Object snapping takes the edge of the visible photo inside the border (true) or the outer border
   * edge (false), for the moved photo and the target photos. Independent of
   * `HelperLinesSettings.snapToPhoto`.
   */
  objectsSnapToPhoto: boolean;
}

export type HelperLineOrientation = 'vertical' | 'horizontal';

/** All helper line orientations. */
const HELPER_LINE_ORIENTATIONS: readonly HelperLineOrientation[] = ['vertical', 'horizontal'];

/** A line set by the user across the page, as a target for snapping. */
export interface HelperLine {
  id: string;
  orientation: HelperLineOrientation;
  /** x of a vertical line, y of a horizontal line (page origin top-left). */
  positionMm: number;
}

/** The helper lines of a collage; `enabled` = shown and active. */
interface HelperLinesSettings {
  enabled: boolean;
  lines: HelperLine[];
  /**
   * true: photos snap to helper lines with the edge of the visible photo inside the border;
   * false: with the outer border edge.
   */
  snapToPhoto: boolean;
}

/** What the page background shows; `BackgroundSettings.type`. */
type BackgroundType = 'color' | 'gradient' | 'image';

/** All background types. */
const BACKGROUND_TYPES: readonly BackgroundType[] = ['color', 'gradient', 'image'];

/** What fills an area or a text: a solid colour or a gradient. */
export type FillType = 'color' | 'gradient';

/** All fill types. */
export const FILL_TYPES: readonly FillType[] = ['color', 'gradient'];

/** Shape of a gradient: along an angle, or from the centre outwards. */
export type GradientKind = 'linear' | 'radial';

/** All gradient kinds. */
export const GRADIENT_KINDS: readonly GradientKind[] = ['linear', 'radial'];

/** Two-colour gradient (page background, borders, texts, shapes). */
export interface GradientSettings {
  kind: GradientKind;
  /** Start colour (linear: start of the gradient line; radial: inner circle). See `GradientPosition`. */
  from: string;
  /** End colour (linear: end of the gradient line; radial: farthest corner of the filled area). See `GradientPosition`. */
  to: string;
  /** Direction of a linear gradient in degrees, CSS convention (0 = towards top, 90 = towards right). */
  angleDeg: number;
}

/** Position of a gradient in the filled area. */
interface GradientPosition {
  /**
   * Where the From colour ends, 0..100 % of the gradient line (linear) or of the radius to the
   * farthest corner (radial); at most `endPercent`.
   */
  startPercent: number;
  /** Where the To colour is reached, as `startPercent`. */
  endPercent: number;
  /** Radial: centre, 0..100 % of the area width (0 = left edge). */
  xPercent: number;
  /** Radial: centre, 0..100 % of the area height (0 = top edge). */
  yPercent: number;
}

/**
 * Gradient with a position: page background and element fills (texts, shapes). Borders have no
 * position.
 */
export interface PositionedGradientSettings extends GradientSettings, GradientPosition {}

/**
 * Fill of an area or a text: `fillType` selects the solid `color` or the `gradient`. Both values are
 * kept, so switching the type restores the earlier value.
 */
export interface FillSettings {
  fillType: FillType;
  color: string;
  gradient: GradientSettings;
}

/**
 * A fill as it is drawn: a `FillSettings` whose gradient can have a position. A gradient without
 * one (borders) covers the full area, a radial one from its middle.
 */
export interface PaintFill extends FillSettings {
  gradient: GradientSettings & Partial<GradientPosition>;
}

/** What fills an element (letters of a text, a shape): a `FillType`, or a photo of the collage. */
export type ElementFillType = FillType | 'image';

/** All fill types of an element. */
const ELEMENT_FILL_TYPES: readonly ElementFillType[] = [...FILL_TYPES, 'image'];

/**
 * Image fill: a collage photo (original image, without its adjustments) covers the filled area and
 * is visible only inside the shape (mask).
 */
export interface ImageFillSettings {
  /** Id of the photo (a photo of the collage); `null` = no image. The backend remaps it on duplicate (backend/internal/collage). */
  photoId: number | null;
  /** 1 = the image just covers the area; 2 = twice as large. */
  zoom: number;
  /** Visible part, 0..100 % of the free image space: 0 = left edge, 50 = centre, 100 = right edge. */
  xPercent: number;
  /** As `xPercent`, from the top edge to the bottom edge. */
  yPercent: number;
  /** Opacity of the image, 0..100. */
  opacityPercent: number;
  /** Blur radius of the image itself in mm; 0 = no blur. The edges of the letters stay sharp. */
  blurMm: number;
}

/**
 * Fill of an element (letters of a text, a shape): a `FillSettings` that can also be an image. The
 * values of all types are kept. Without an image (none selected, still loading) the solid `color` is drawn.
 */
export interface ElementFillSettings extends Omit<FillSettings, 'fillType' | 'gradient'> {
  fillType: ElementFillType;
  gradient: PositionedGradientSettings;
  imageFill: ImageFillSettings;
}

/** Image background: a collage photo covers the page, dimmed by an overlay colour. */
export interface ImageBackgroundSettings {
  /** Id of the background photo (a photo of the collage); `null` = no image. The backend remaps it on duplicate (backend/internal/collage). */
  photoId: number | null;
  overlayColor: string;
  /** Opacity of the overlay colour, 0..100. */
  overlayOpacityPercent: number;
  /** Blur radius of the background photo in mm; 0 = no blur. The overlay is not blurred. */
  blurMm: number;
}

/**
 * Page background. Keeps the values of all types, so switching the type restores earlier values;
 * `type` selects what is drawn.
 */
export interface BackgroundSettings {
  type: BackgroundType;
  /** Solid colour; also drawn under the image (visible while loading or without a photo). */
  color: string;
  gradient: PositionedGradientSettings;
  image: ImageBackgroundSettings;
}

/** The `settings` JSON document of a collage. */
export interface CollageSettings {
  page: PageSettings;
  background: BackgroundSettings;
  defaultBorder: BorderSettings;
  /** Drop shadow of all photos without an own shadow (`PhotoProps.shadow`). */
  defaultShadow: Shadow;
  mode: ArrangementMode;
  grid: GridSettings;
  center: CenterSettings;
  heap: HeapSettings;
  masonry: MasonrySettings;
  blocks: BlocksSettings;
  snapGrid: SnapGridSettings;
  helperLines: HelperLinesSettings;
  /**
   * Unit of the lengths in the editor fields and labels (`px` = whole pixels at `page.dpi`). Only
   * the display changes; all lengths stay stored in mm. Not part of the undo history.
   */
  displayUnit: DisplayUnit;
}

/** List entry of `GET /api/collages`; also returned by create and rename. */
export interface CollageSummary {
  id: number;
  name: string;
  photoCount: number;
  /** Sum of the stored photo file sizes in bytes. */
  sizeBytes: number;
  /** ISO 8601 timestamp. */
  updatedAt: string;
  /** ISO 8601 timestamp of the stored thumbnail, `null` if there is none. */
  thumbnailUpdatedAt: string | null;
}

/**
 * URL of the thumbnail of a collage (usable as `<img src>`). The version in `?v=` changes with
 * each new thumbnail, so the browser cache (immutable) is not stale.
 */
export function thumbnailUrl(collageId: number, thumbnailUpdatedAt: string): string {
  return `/api/collages/${collageId}/thumbnail?v=${Date.parse(thumbnailUpdatedAt)}`;
}

/** Full collage of `GET /api/collages/{id}`. */
export interface CollageDetail {
  id: number;
  name: string;
  settings: CollageSettings;
  /** Time of the last change (ISO). */
  updatedAt: string;
  /** Version of the thumbnail (ISO), or null if the collage has none. */
  thumbnailUpdatedAt: string | null;
  /** Photos in import order (id ascending). */
  photos: Photo[];
  /** Overlay texts (any order; drawn by `props.z`). */
  texts: CollageText[];
  /** Geometric shapes (any order; drawn by `props.z`). */
  shapes: CollageShape[];
}

/** Body of `POST /api/collages`. */
export interface CreateCollageRequest {
  name: string;
  settings: CollageSettings;
}

/** Body of `POST /api/collages/{id}/duplicate`. */
export interface DuplicateCollageRequest {
  name: string;
}

/**
 * Response of `POST /api/collages/{id}/duplicate`: the new collage plus the number of photos that
 * were not copied because their file is missing on the server.
 */
export interface DuplicateCollageResponse extends CollageSummary {
  skippedPhotos: number;
}

/** One part of a package that the import could not take over (error key and its params). */
export interface ImportWarning {
  /** E.g. `collagePackage.photoMissing`. */
  key: string;
  params?: ErrorParams;
}

/** Response of `POST /api/collage-imports`: an open upload of a package file. */
export interface CollageImportUpload {
  id: string;
  /** Size of each chunk in bytes; only the last one can be shorter. */
  chunkSize: number;
  chunkCount: number;
}

/**
 * Response of `POST /api/collage-imports/{id}/finish`: the new collage plus the problems of the
 * import.
 */
export interface ImportCollageResponse extends CollageSummary {
  warnings: ImportWarning[];
}

/** Largest package that the server accepts for an import (2 GiB). */
export const COLLAGE_PACKAGE_MAX_BYTES = 2 * 1024 ** 3;

/** Maximum length of a collage name (same limit as in the backend). */
export const COLLAGE_NAME_MAX_LENGTH = 200;

/** Allowed range for a custom page side in millimetres. */
export const CUSTOM_PAGE_SIZE_MIN_MM = 10;
export const CUSTOM_PAGE_SIZE_MAX_MM = 2000;

export const DEFAULT_DPI = 300;

/** A page preset with a fixed size. The size is given in portrait orientation. */
interface FixedPagePreset {
  id: FixedPagePresetId;
  label: string;
  portrait: PageSize;
}

/** Fixed-size presets in display order (portrait sizes; landscape swaps width and height). */
export const FIXED_PAGE_PRESETS: readonly FixedPagePreset[] = [
  { id: 'A5', label: 'A5', portrait: { widthMm: 148, heightMm: 210 } },
  { id: 'A4', label: 'A4', portrait: { widthMm: 210, heightMm: 297 } },
  { id: 'A3', label: 'A3', portrait: { widthMm: 297, heightMm: 420 } },
  {
    id: 'Letter',
    label: $localize`:@@collages.preset.letter:Letter`,
    portrait: { widthMm: 215.9, heightMm: 279.4 },
  },
  {
    id: '30x30',
    label: $localize`:@@collages.preset.square30:30 × 30 cm`,
    portrait: { widthMm: 300, heightMm: 300 },
  },
];

/** Ids of all page presets (fixed presets and `Custom`). */
const PAGE_PRESET_IDS: readonly PagePresetId[] = [...FIXED_PAGE_PRESETS.map((p) => p.id), 'Custom'];

/** Label of the `Custom` preset. */
export const CUSTOM_PRESET_LABEL = $localize`:@@collages.preset.custom:Custom`;

const ORIENTATION_LABELS: Record<PageOrientation, string> = {
  portrait: $localize`:@@collages.orientation.portrait:portrait`,
  landscape: $localize`:@@collages.orientation.landscape:landscape`,
};

/** Returns the fixed preset with the given id, or `undefined` (e.g. for `Custom`). */
export function findFixedPreset(id: PagePresetId): FixedPagePreset | undefined {
  return FIXED_PAGE_PRESETS.find((p) => p.id === id);
}

/** A square preset has no orientation (portrait and landscape give the same size). */
export function isSquarePreset(preset: FixedPagePreset): boolean {
  return preset.portrait.widthMm === preset.portrait.heightMm;
}

/** Size of a preset in the given orientation (landscape = longer side horizontal). */
export function orientedSize(portrait: PageSize, orientation: PageOrientation): PageSize {
  const short = Math.min(portrait.widthMm, portrait.heightMm);
  const long = Math.max(portrait.widthMm, portrait.heightMm);
  return orientation === 'landscape'
    ? { widthMm: long, heightMm: short }
    : { widthMm: short, heightMm: long };
}

/** Orientation that matches a size; a square page counts as portrait. */
function orientationOf(size: PageSize): PageOrientation {
  return size.widthMm > size.heightMm ? 'landscape' : 'portrait';
}

/** Page settings for a fixed preset in the given orientation. */
export function fixedPageSettings(
  preset: FixedPagePresetId,
  orientation: PageOrientation,
  dpi = DEFAULT_DPI,
): PageSettings {
  const fixed = findFixedPreset(preset);
  if (!fixed) {
    throw new Error(`Unknown page preset: ${preset}`);
  }
  return { preset, orientation, dpi, ...orientedSize(fixed.portrait, orientation) };
}

/** Page settings for a custom size; the orientation follows from the size. */
export function customPageSettings(size: PageSize, dpi = DEFAULT_DPI): PageSettings {
  return {
    preset: 'Custom',
    orientation: orientationOf(size),
    dpi,
    widthMm: size.widthMm,
    heightMm: size.heightMm,
  };
}

/** Start value of a gradient: linear, white to black at 180° (towards bottom). */
export function defaultGradient(): GradientSettings {
  return { kind: 'linear', from: '#ffffff', to: '#000000', angleDeg: 180 };
}

/** Start position of a gradient: over the full line or radius, radial from the middle of the area. */
export function defaultGradientPosition(): GradientPosition {
  return { startPercent: 0, endPercent: 100, xPercent: 50, yPercent: 50 };
}

/** `defaultGradient()` at the default position. */
export function defaultPositionedGradient(): PositionedGradientSettings {
  return { ...defaultGradient(), ...defaultGradientPosition() };
}

/** Start value of an image fill: no photo, centred cover, opaque. */
export function defaultImageFill(): ImageFillSettings {
  return { photoId: null, zoom: 1, xPercent: 50, yPercent: 50, opacityPercent: 100, blurMm: 0 };
}

/**
 * Settings of a new collage: A4 landscape, 300 DPI, white colour background (gradient white to
 * black at 180°, image without photo and with a transparent black overlay), no border (colour
 * border values: 3 mm white; Polaroid: 600 format, white card; photo corners: black, 12 % of the
 * shorter frame side, fixed size 10 mm; corner radius relative, 0 % and 0 mm), shadow off
 * (black, 40 %, blur 3 mm, spread 0 mm, offset 1.5/1.5 mm), grid mode,
 * grid and center mode in import order (random order off), center mode with the blocks layout
 * (grid layout: one line per area), heap mode with the whole image,
 * 120 % coverage, ±20 % size, ±15° rotation, masonry mode in rows with an automatic line count
 * (random order off), blocks mode with all photos (random order off), snap grid off (5 mm),
 * object snapping off, no helper lines (switch off), lengths shown in mm.
 */
export function defaultCollageSettings(): CollageSettings {
  return {
    page: fixedPageSettings('A4', 'landscape'),
    background: {
      type: 'color',
      color: '#ffffff',
      gradient: defaultPositionedGradient(),
      image: { photoId: null, overlayColor: '#000000', overlayOpacityPercent: 0, blurMm: 0 },
    },
    defaultBorder: {
      type: 'none',
      color: {
        widthMm: 3,
        fillType: 'color',
        color: '#ffffff',
        gradient: defaultGradient(),
        backdropBlurMm: 0,
      },
      polaroid: {
        format: 'p600',
        fillType: 'color',
        color: '#ffffff',
        gradient: defaultGradient(),
        backdropBlurMm: 0,
      },
      corners: { color: '#000000', sizeMode: 'relative', sizeMm: 10, sizePercent: 12 },
      radius: { sizeMode: 'relative', sizeMm: 0, sizePercent: 0 },
    },
    defaultShadow: {
      enabled: false,
      color: '#000000',
      blurMm: 3,
      spreadMm: 0,
      offsetXMm: 1.5,
      offsetYMm: 1.5,
      opacity: 0.4,
    },
    mode: 'grid',
    grid: { rows: null, cols: null, gapMm: 5, marginMm: 10, randomOrder: false },
    center: {
      centerPhotoId: null,
      sizePercent: 50,
      gapMm: 5,
      marginMm: 10,
      topCount: null,
      middleCount: null,
      bottomCount: null,
      layout: 'blocks',
      topLines: 1,
      middleLines: 1,
      middleRows: null,
      bottomLines: 1,
      randomOrder: false,
    },
    heap: {
      aspect: 'full',
      coveragePercent: 120,
      sizeVariationPercent: 20,
      maxRotationDeg: 15,
      marginMm: 10,
    },
    masonry: { direction: 'rows', count: null, gapMm: 5, marginMm: 10, randomOrder: false },
    blocks: { count: null, gapMm: 5, marginMm: 10, randomOrder: false },
    snapGrid: { enabled: false, sizeMm: 5, snapToObjects: false, objectsSnapToPhoto: false },
    helperLines: { enabled: false, lines: [], snapToPhoto: false },
    displayUnit: 'mm',
  };
}

/**
 * Settings from the API as a complete `CollageSettings` document: every known field with the right type
 * is kept, a missing or wrongly typed field gets its value from `defaultCollageSettings()` (e.g. the lane
 * counts, the heap, the masonry, the blocks settings or the default shadow in collages saved before they
 * existed), unknown fields are dropped. Only types are checked (a
 * finite number, a boolean, a string, one of the allowed ids, `null` where allowed); ranges are the job
 * of the users of the settings. Fields are merged one by one, so an invalid page size keeps the stored
 * preset. A missing center layout becomes `grid` (the only layout before `center.layout` existed), not the
 * default.
 */
export function normalizeSettings(raw: unknown): CollageSettings {
  const defaults = defaultCollageSettings();
  const source = asRecord(raw);
  return {
    page: normalizePage(source['page'], defaults.page),
    background: normalizeBackground(source['background'], defaults.background),
    defaultBorder: normalizeBorder(source['defaultBorder'], defaults.defaultBorder),
    defaultShadow: normalizeShadow(source['defaultShadow'], defaults.defaultShadow),
    mode: oneOf(source['mode'], ARRANGEMENT_MODES, defaults.mode),
    grid: normalizeGrid(source['grid'], defaults.grid),
    center: normalizeCenter(source['center'], defaults.center),
    heap: normalizeHeap(source['heap'], defaults.heap),
    masonry: normalizeMasonry(source['masonry'], defaults.masonry),
    blocks: normalizeBlocks(source['blocks'], defaults.blocks),
    snapGrid: normalizeSnapGrid(source['snapGrid'], defaults.snapGrid),
    helperLines: normalizeHelperLines(source['helperLines'], defaults.helperLines),
    displayUnit: oneOf(source['displayUnit'], DISPLAY_UNITS, defaults.displayUnit),
  };
}

function normalizePage(raw: unknown, defaults: PageSettings): PageSettings {
  const source = asRecord(raw);
  return {
    preset: oneOf(source['preset'], PAGE_PRESET_IDS, defaults.preset),
    orientation: oneOf(source['orientation'], PAGE_ORIENTATIONS, defaults.orientation),
    widthMm: numberOr(source['widthMm'], defaults.widthMm),
    heightMm: numberOr(source['heightMm'], defaults.heightMm),
    dpi: numberOr(source['dpi'], defaults.dpi),
  };
}

/** Background merged field by field: a missing or wrongly typed value comes from `defaults`. */
function normalizeBackground(raw: unknown, defaults: BackgroundSettings): BackgroundSettings {
  const source = asRecord(raw);
  return {
    type: oneOf(source['type'], BACKGROUND_TYPES, defaults.type),
    color: stringOr(source['color'], defaults.color),
    gradient: normalizePositionedGradient(source['gradient'], defaults.gradient),
    image: normalizeImageBackground(source['image'], defaults.image),
  };
}

/** Gradient merged field by field: a missing or wrongly typed value comes from `defaults`. */
function normalizeGradient(raw: unknown, defaults: GradientSettings): GradientSettings {
  const source = asRecord(raw);
  return {
    kind: oneOf(source['kind'], GRADIENT_KINDS, defaults.kind),
    from: stringOr(source['from'], defaults.from),
    to: stringOr(source['to'], defaults.to),
    angleDeg: numberOr(source['angleDeg'], defaults.angleDeg),
  };
}

/**
 * As `normalizeGradient`, with the position: a missing or non-finite value comes from `defaults`,
 * every value is limited to 0..100 and `endPercent` is at least `startPercent`.
 */
function normalizePositionedGradient(
  raw: unknown,
  defaults: PositionedGradientSettings,
): PositionedGradientSettings {
  const source = asRecord(raw);
  const percent = (key: keyof GradientPosition) =>
    Math.min(100, Math.max(0, numberOr(source[key], defaults[key])));
  const startPercent = percent('startPercent');
  return {
    ...normalizeGradient(source, defaults),
    startPercent,
    endPercent: Math.max(startPercent, percent('endPercent')),
    xPercent: percent('xPercent'),
    yPercent: percent('yPercent'),
  };
}

/** Fill merged field by field: a missing or wrongly typed value comes from `defaults`. */
export function normalizeFill(raw: unknown, defaults: FillSettings): FillSettings {
  const source = asRecord(raw);
  return {
    fillType: oneOf(source['fillType'], FILL_TYPES, defaults.fillType),
    color: stringOr(source['color'], defaults.color),
    gradient: normalizeGradient(source['gradient'], defaults.gradient),
  };
}

/** Element fill merged field by field: a missing or wrongly typed value comes from `defaults`. */
export function normalizeElementFill(
  raw: unknown,
  defaults: ElementFillSettings,
): ElementFillSettings {
  const source = asRecord(raw);
  const image = asRecord(source['imageFill']);
  return {
    fillType: oneOf(source['fillType'], ELEMENT_FILL_TYPES, defaults.fillType),
    color: stringOr(source['color'], defaults.color),
    gradient: normalizePositionedGradient(source['gradient'], defaults.gradient),
    imageFill: {
      photoId: nullableNumberOr(image['photoId'], defaults.imageFill.photoId),
      zoom: numberOr(image['zoom'], defaults.imageFill.zoom),
      xPercent: numberOr(image['xPercent'], defaults.imageFill.xPercent),
      yPercent: numberOr(image['yPercent'], defaults.imageFill.yPercent),
      opacityPercent: numberOr(image['opacityPercent'], defaults.imageFill.opacityPercent),
      blurMm: numberOr(image['blurMm'], defaults.imageFill.blurMm),
    },
  };
}

function normalizeImageBackground(
  raw: unknown,
  defaults: ImageBackgroundSettings,
): ImageBackgroundSettings {
  const source = asRecord(raw);
  return {
    photoId: nullableNumberOr(source['photoId'], defaults.photoId),
    overlayColor: stringOr(source['overlayColor'], defaults.overlayColor),
    overlayOpacityPercent: numberOr(
      source['overlayOpacityPercent'],
      defaults.overlayOpacityPercent,
    ),
    blurMm: numberOr(source['blurMm'], defaults.blurMm),
  };
}

/**
 * Border merged field by field. Without a valid `type` (e.g. the old format `{ widthMm, color }`)
 * the defaults are used: old borders are dropped.
 */
export function normalizeBorder(raw: unknown, defaults: BorderSettings): BorderSettings {
  const source = asRecord(raw);
  const type = BORDER_TYPES.find((item) => item === source['type']);
  if (!type) {
    return {
      ...defaults,
      color: { ...defaults.color },
      polaroid: { ...defaults.polaroid },
      corners: { ...defaults.corners },
      radius: { ...defaults.radius },
    };
  }
  const color = asRecord(source['color']);
  const polaroid = asRecord(source['polaroid']);
  const corners = asRecord(source['corners']);
  const radius = asRecord(source['radius']);
  return {
    type,
    color: {
      widthMm: numberOr(color['widthMm'], defaults.color.widthMm),
      ...normalizeFill(color, defaults.color),
      backdropBlurMm: numberOr(color['backdropBlurMm'], defaults.color.backdropBlurMm),
    },
    polaroid: {
      format:
        POLAROID_FORMATS.find((item) => item === polaroid['format']) ?? defaults.polaroid.format,
      ...normalizeFill(polaroid, defaults.polaroid),
      backdropBlurMm: numberOr(polaroid['backdropBlurMm'], defaults.polaroid.backdropBlurMm),
    },
    corners: {
      color: stringOr(corners['color'], defaults.corners.color),
      sizeMode:
        CORNER_SIZE_MODES.find((item) => item === corners['sizeMode']) ?? defaults.corners.sizeMode,
      sizeMm: numberOr(corners['sizeMm'], defaults.corners.sizeMm),
      sizePercent: numberOr(corners['sizePercent'], defaults.corners.sizePercent),
    },
    radius: {
      sizeMode:
        CORNER_SIZE_MODES.find((item) => item === radius['sizeMode']) ?? defaults.radius.sizeMode,
      sizeMm: numberOr(radius['sizeMm'], defaults.radius.sizeMm),
      sizePercent: numberOr(radius['sizePercent'], defaults.radius.sizePercent),
    },
  };
}

export function normalizeShadow(raw: unknown, defaults: Shadow): Shadow {
  const source = asRecord(raw);
  return {
    enabled: booleanOr(source['enabled'], defaults.enabled),
    color: stringOr(source['color'], defaults.color),
    blurMm: numberOr(source['blurMm'], defaults.blurMm),
    spreadMm: numberOr(source['spreadMm'], defaults.spreadMm ?? 0),
    offsetXMm: numberOr(source['offsetXMm'], defaults.offsetXMm),
    offsetYMm: numberOr(source['offsetYMm'], defaults.offsetYMm),
    opacity: numberOr(source['opacity'], defaults.opacity),
  };
}

function normalizeGrid(raw: unknown, defaults: GridSettings): GridSettings {
  const source = asRecord(raw);
  return {
    rows: nullableNumberOr(source['rows'], defaults.rows),
    cols: nullableNumberOr(source['cols'], defaults.cols),
    gapMm: numberOr(source['gapMm'], defaults.gapMm),
    marginMm: numberOr(source['marginMm'], defaults.marginMm),
    randomOrder: booleanOr(source['randomOrder'], defaults.randomOrder),
  };
}

function normalizeCenter(raw: unknown, defaults: CenterSettings): CenterSettings {
  const source = asRecord(raw);
  return {
    centerPhotoId: nullableNumberOr(source['centerPhotoId'], defaults.centerPhotoId),
    sizePercent: numberOr(source['sizePercent'], defaults.sizePercent),
    gapMm: numberOr(source['gapMm'], defaults.gapMm),
    marginMm: numberOr(source['marginMm'], defaults.marginMm),
    topCount: nullableNumberOr(source['topCount'], defaults.topCount),
    middleCount: nullableNumberOr(source['middleCount'], defaults.middleCount),
    bottomCount: nullableNumberOr(source['bottomCount'], defaults.bottomCount),
    // Not the default: a re-arrange of an old collage must give the same layout as before.
    layout: oneOf(source['layout'], CENTER_LAYOUTS, LEGACY_CENTER_LAYOUT),
    topLines: numberOr(source['topLines'], defaults.topLines),
    middleLines: numberOr(source['middleLines'], defaults.middleLines),
    middleRows: nullableNumberOr(source['middleRows'], defaults.middleRows),
    bottomLines: numberOr(source['bottomLines'], defaults.bottomLines),
    randomOrder: booleanOr(source['randomOrder'], defaults.randomOrder),
  };
}

function normalizeHeap(raw: unknown, defaults: HeapSettings): HeapSettings {
  const source = asRecord(raw);
  return {
    aspect: oneOf(source['aspect'], HEAP_ASPECTS, defaults.aspect),
    coveragePercent: numberOr(source['coveragePercent'], defaults.coveragePercent),
    sizeVariationPercent: numberOr(source['sizeVariationPercent'], defaults.sizeVariationPercent),
    maxRotationDeg: numberOr(source['maxRotationDeg'], defaults.maxRotationDeg),
    marginMm: numberOr(source['marginMm'], defaults.marginMm),
  };
}

function normalizeMasonry(raw: unknown, defaults: MasonrySettings): MasonrySettings {
  const source = asRecord(raw);
  return {
    direction: oneOf(source['direction'], MASONRY_DIRECTIONS, defaults.direction),
    count: nullableNumberOr(source['count'], defaults.count),
    gapMm: numberOr(source['gapMm'], defaults.gapMm),
    marginMm: numberOr(source['marginMm'], defaults.marginMm),
    randomOrder: booleanOr(source['randomOrder'], defaults.randomOrder),
  };
}

function normalizeBlocks(raw: unknown, defaults: BlocksSettings): BlocksSettings {
  const source = asRecord(raw);
  return {
    count: nullableNumberOr(source['count'], defaults.count),
    gapMm: numberOr(source['gapMm'], defaults.gapMm),
    marginMm: numberOr(source['marginMm'], defaults.marginMm),
    randomOrder: booleanOr(source['randomOrder'], defaults.randomOrder),
  };
}

function normalizeSnapGrid(raw: unknown, defaults: SnapGridSettings): SnapGridSettings {
  const source = asRecord(raw);
  return {
    enabled: booleanOr(source['enabled'], defaults.enabled),
    sizeMm: numberOr(source['sizeMm'], defaults.sizeMm),
    snapToObjects: booleanOr(source['snapToObjects'], defaults.snapToObjects),
    objectsSnapToPhoto: booleanOr(source['objectsSnapToPhoto'], defaults.objectsSnapToPhoto),
  };
}

/**
 * Helper lines with the invalid entries of the list dropped: not a record, no non-empty string id,
 * no valid orientation, no finite position, or an id that an earlier line has.
 */
function normalizeHelperLines(raw: unknown, defaults: HelperLinesSettings): HelperLinesSettings {
  const source = asRecord(raw);
  const entries: unknown[] = Array.isArray(source['lines']) ? source['lines'] : defaults.lines;
  const ids = new Set<string>();
  return {
    enabled: booleanOr(source['enabled'], defaults.enabled),
    lines: entries.flatMap((entry): HelperLine[] => {
      const { id, orientation: rawOrientation, positionMm } = asRecord(entry);
      const orientation = HELPER_LINE_ORIENTATIONS.find((item) => item === rawOrientation);
      if (
        typeof id !== 'string' ||
        id === '' ||
        ids.has(id) ||
        !orientation ||
        !isFiniteNumber(positionMm)
      ) {
        return [];
      }
      ids.add(id);
      return [{ id, orientation, positionMm }];
    }),
    snapToPhoto: booleanOr(source['snapToPhoto'], defaults.snapToPhoto),
  };
}

/** The value as a record of fields if it is a plain object (not `null`, not an array), else `{}`. */
export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** True for a finite number. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** The value if it is a finite number, else `fallback`. */
export function numberOr(value: unknown, fallback: number): number {
  return isFiniteNumber(value) ? value : fallback;
}

/** The value if it is `null` or a finite number, else `fallback`. */
function nullableNumberOr(value: unknown, fallback: number | null): number | null {
  return value === null || isFiniteNumber(value) ? value : fallback;
}

/** The value if it is a boolean, else `fallback`. */
export function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** The value if it is a string, else `fallback`. */
export function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** The value if it is one of `allowed`, else `fallback`. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find((item) => item === value) ?? fallback;
}

/**
 * Short display text of a page: "A4 landscape" for a fixed preset, "30 × 30 cm" for a square
 * preset, "300 × 200 mm" for a custom size (with `unit` `px`: "3,543 × 2,362 px", whole pixels
 * at the page DPI). Numbers are formatted in the current locale.
 */
export function pageLabel(page: PageSettings, unit: DisplayUnit = 'mm'): string {
  const preset = findFixedPreset(page.preset);
  if (!preset) {
    if (unit === 'px') {
      const width = formatPx(page.widthMm, page.dpi);
      const height = formatPx(page.heightMm, page.dpi);
      return $localize`:@@collages.pageLabel.customPx:${width}:width: × ${height}:height: px`;
    }
    const width = formatMm(page.widthMm);
    const height = formatMm(page.heightMm);
    return $localize`:@@collages.pageLabel.custom:${width}:width: × ${height}:height: mm`;
  }
  if (isSquarePreset(preset)) {
    return preset.label;
  }
  const name = preset.label;
  const orientation = ORIENTATION_LABELS[page.orientation];
  return $localize`:@@collages.pageLabel.preset:${name}:preset: ${orientation}:orientation:`;
}

/** Formats a length in mm as whole pixels at the DPI in the current locale. */
function formatPx(mm: number, dpi: number): string {
  return new Intl.NumberFormat($localize.locale ?? 'en', { maximumFractionDigits: 0 }).format(
    Math.round(mmToPx(mm, dpi)),
  );
}

/** Formats a length in mm with at most one decimal in the current locale. */
function formatMm(value: number): string {
  return new Intl.NumberFormat($localize.locale ?? 'en', { maximumFractionDigits: 1 }).format(
    value,
  );
}

/** Body of `PUT /api/collages/{id}/layout`: the full editor layout, saved in one transaction. */
export interface SaveLayoutRequest {
  settings: CollageSettings;
  /** Props of the listed photos are replaced; photos not listed keep their props. */
  photos: { id: number; props: PhotoProps | UnplacedProps }[];
  /** All texts of the collage: listed texts are created or replaced, texts not listed are deleted. */
  texts: CollageText[];
  /** All shapes of the collage, handled like `texts`. */
  shapes: CollageShape[];
}
