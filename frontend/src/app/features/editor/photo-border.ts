// Rules of the per-photo border override. Pure functions: no Angular, no DOM.
import {
  BORDER_TYPES,
  BorderSettings,
  ColorBorderSettings,
  CORNER_SIZE_MODES,
  defaultGradient,
  FILL_TYPES,
  GRADIENT_KINDS,
  normalizeFill,
  POLAROID_FORMATS,
  PolaroidBorderSettings,
} from '../../core/models/collage';
import type { PhotoProps } from '../../core/models/photo';
import { sameFill } from './fill';

/** The border drawn for the photo: its own border, or the collage `defaultBorder` without one. */
export function effectiveBorder(props: PhotoProps, defaultBorder: BorderSettings): BorderSettings {
  return ownBorder(props) ?? defaultBorder;
}

/**
 * True if the photo has an own border. Missing, `null` and values that are no valid
 * `BorderSettings` (e.g. the old format `{ widthMm, color }`) mean the collage `defaultBorder`.
 */
export function hasBorderOverride(props: PhotoProps): boolean {
  return ownBorder(props) !== null;
}

/**
 * The own border of the photo; `null` if it has none (see `hasBorderOverride`). Photo props are
 * not normalized on load, so values that did not exist when a border was saved are added here (see
 * `completeValues`). A complete border is returned as it is (same object).
 */
export function ownBorder(props: PhotoProps): BorderSettings | null {
  const border = props.border;
  if (!isBorderSettings(border)) {
    return null;
  }
  const color = completeValues(border.color);
  const polaroid = completeValues(border.polaroid);
  return color === border.color && polaroid === border.polaroid
    ? border
    : { ...border, color, polaroid };
}

/** True if both borders have the same type and the same values of all types. */
export function sameBorder(a: BorderSettings, b: BorderSettings): boolean {
  return (
    a.type === b.type &&
    a.color.widthMm === b.color.widthMm &&
    sameFill(a.color, b.color) &&
    a.color.backdropBlurMm === b.color.backdropBlurMm &&
    a.polaroid.format === b.polaroid.format &&
    sameFill(a.polaroid, b.polaroid) &&
    a.polaroid.backdropBlurMm === b.polaroid.backdropBlurMm &&
    a.corners.color === b.corners.color &&
    a.corners.sizeMode === b.corners.sizeMode &&
    a.corners.sizeMm === b.corners.sizeMm &&
    a.corners.sizePercent === b.corners.sizePercent
  );
}

/** True if both are `null` or both are borders with the same values. */
export function sameOptionalBorder(a: BorderSettings | null, b: BorderSettings | null): boolean {
  return a === null || b === null ? a === b : sameBorder(a, b);
}

/** True if the value has a known `type` and the values of all types (a new-format border). */
function isBorderSettings(value: unknown): value is BorderSettings {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { type, color, polaroid, corners } = value as Partial<
    Record<keyof BorderSettings, unknown>
  >;
  return (
    BORDER_TYPES.some((item) => item === type) &&
    isColorBorder(color) &&
    isPolaroidBorder(polaroid) &&
    isCornersBorder(corners)
  );
}

/** True if the value is a usable backdrop blur in mm (a finite number). */
function isBlurMm(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * The values of the colour border or the Polaroid card with a usable fill and backdrop blur: a
 * missing or invalid `fillType` or gradient value = solid colour or the value of the default
 * gradient, a missing or invalid `backdropBlurMm` = 0 (no blur). Same object if nothing is missing.
 */
function completeValues<T extends ColorBorderSettings | PolaroidBorderSettings>(values: T): T {
  if (isBlurMm(values.backdropBlurMm) && hasFill(values)) {
    return values;
  }
  const fill = normalizeFill(values, {
    fillType: 'color',
    color: values.color,
    gradient: defaultGradient(),
  });
  const backdropBlurMm = isBlurMm(values.backdropBlurMm) ? values.backdropBlurMm : 0;
  return { ...values, ...fill, backdropBlurMm };
}

/** True if the fill type and all gradient values are present and valid. */
function hasFill({ fillType, gradient }: ColorBorderSettings | PolaroidBorderSettings): boolean {
  return (
    FILL_TYPES.some((item) => item === fillType) &&
    typeof gradient === 'object' &&
    gradient !== null &&
    GRADIENT_KINDS.some((item) => item === gradient.kind) &&
    typeof gradient.from === 'string' &&
    typeof gradient.to === 'string' &&
    Number.isFinite(gradient.angleDeg)
  );
}

function isColorBorder(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { widthMm, color } = value as Record<string, unknown>;
  return typeof widthMm === 'number' && Number.isFinite(widthMm) && typeof color === 'string';
}

function isPolaroidBorder(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { format, color } = value as Record<string, unknown>;
  return POLAROID_FORMATS.some((item) => item === format) && typeof color === 'string';
}

function isCornersBorder(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { color, sizeMode, sizeMm, sizePercent } = value as Record<string, unknown>;
  return (
    typeof color === 'string' &&
    CORNER_SIZE_MODES.some((item) => item === sizeMode) &&
    typeof sizeMm === 'number' &&
    Number.isFinite(sizeMm) &&
    typeof sizePercent === 'number' &&
    Number.isFinite(sizePercent)
  );
}
