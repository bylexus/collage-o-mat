// Allowed ranges of the numeric fields and sliders in the editor. `IMAGE_FILL_LIMITS` is in
// `geometry/image-fill.ts`, because the image math uses it.

import { NumberLimits } from '../../shared/validators';

/** Limits of the numeric text properties in the text panel (see decision log "Text decisions"). */
export const TEXT_LIMITS = {
  fontSizePt: { min: 4, max: 400, step: 1 },
  outlineWidthMm: { min: 0, max: 5, step: 0.1 },
} as const satisfies Record<string, NumberLimits>;

/**
 * Limits of the numeric collage settings in the settings panel. The border width limits are
 * `BORDER_WIDTH_LIMITS` (shared with the photo border).
 */
export const SETTINGS_LIMITS = {
  dpi: { min: 72, max: 1200, step: 1, integer: true },
  gridCount: { min: 1, max: 20, step: 1, integer: true },
  /** Photos in one lane of the center mode (top, middle, bottom). */
  laneCount: { min: 0, max: 30, step: 1, integer: true },
  /** Blocks mode: photos on the page (the maximum is above the size of a realistic collage). */
  photoCount: { min: 1, max: 1000, step: 1, integer: true },
  gapMm: { min: 0, max: 50, step: 0.5 },
  marginMm: { min: 0, max: 100, step: 1 },
  sizePercent: { min: 10, max: 100, step: 5 },
  /** Heap mode: total photo area in % of the content area. */
  coveragePercent: { min: 30, max: 300, step: 10, integer: true },
  /** Heap mode: random size change per photo (± %). */
  sizeVariationPercent: { min: 0, max: 50, step: 5, integer: true },
  /** Heap mode: random rotation per photo (± degrees). */
  maxRotationDeg: { min: 0, max: 45, step: 1, integer: true },
  /** Cell size of the snap grid (toolbar popover). */
  snapGridSizeMm: { min: 1, max: 100, step: 0.5 },
  /** Opacity of the overlay colour over a background image (slider). */
  overlayOpacityPercent: { min: 0, max: 100, step: 1, integer: true },
  /** Blur radius of a background image in mm (slider). */
  backgroundBlurMm: { min: 0, max: 30, step: 0.5 },
} as const satisfies Record<string, NumberLimits>;

/** Limits of the adjustment sliders in the photo adjustments section. */
export const ADJUST_LIMITS = {
  brightness: { min: -100, max: 100, step: 1, integer: true },
  contrast: { min: -100, max: 100, step: 1, integer: true },
  /** Mix of the tint with the original in percent. */
  tintStrength: { min: 0, max: 100, step: 1, integer: true },
} as const satisfies Record<string, NumberLimits>;

/** Allowed width in mm of the `color` border type (collage default border and per-photo border). */
export const BORDER_WIDTH_LIMITS = { min: 0, max: 20, step: 0.5 } as const satisfies NumberLimits;

/** Allowed leg length of the photo corners: in mm (mode `fixed`) and in % (mode `relative`). */
export const CORNER_SIZE_LIMITS = {
  sizeMm: { min: 2, max: 40, step: 0.5 },
  sizePercent: { min: 5, max: 40, step: 1 },
} as const satisfies Record<string, NumberLimits>;

/**
 * Allowed corner radius (photo, border and shape): in mm (mode `fixed`) and in % of the shorter
 * side (mode `relative`; 50 % gives a circle or a pill shape).
 */
export const RADIUS_LIMITS = {
  sizeMm: { min: 0, max: 100, step: 0.5 },
  sizePercent: { min: 0, max: 50, step: 1 },
} as const satisfies Record<string, NumberLimits>;

/** Allowed blur radius in mm behind a transparent colour (frosted glass; 0 = no blur). */
export const BACKDROP_BLUR_LIMITS = { min: 0, max: 10, step: 0.5 } as const satisfies NumberLimits;

/** Limits of the numeric shadow fields (text shadow, collage default shadow, per-photo shadow). */
export const SHADOW_LIMITS = {
  blurMm: { min: 0, max: 20, step: 0.5 },
  /** Spread (photos only). */
  spreadMm: { min: 0, max: 20, step: 0.1 },
  /** Offset X and Y. */
  offsetMm: { min: -20, max: 20, step: 0.5 },
  /** Opacity in percent (stored as 0..1). */
  opacityPercent: { min: 0, max: 100, step: 5 },
} as const satisfies Record<string, NumberLimits>;

/** Allowed direction of a linear gradient in degrees (CSS convention). */
export const GRADIENT_ANGLE_LIMITS = {
  min: 0,
  max: 359,
  step: 1,
  integer: true,
} as const satisfies NumberLimits;
