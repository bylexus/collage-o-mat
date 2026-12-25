// Ratio of a photo frame (width : height): presets, new frame of a ratio and detection of the current one.
// Pure functions: no Angular, no DOM.
import { imageOrientation } from '../../../core/models/photo';
import type { PhotoProps } from '../../../core/models/photo';
import type { NumberLimits } from '../../../shared/number-limits';
import { imageAspect } from './crop';
import { MIN_FRAME_SIZE_MM } from './frame-size';
import { turnedImageSize } from './image-orientation';
import { clamp, isPositiveFinite } from './numbers';
import { applyFrameBox } from './transform';
import type { ImageSize } from './transform';

export type FrameRatioPreset = '1:1' | '2:3' | '3:4' | '4:5' | '16:9' | '16:10';

export type FrameRatioKind = 'original' | FrameRatioPreset | 'custom';

/** Direction of a preset; `auto` follows the photo as it looks in the frame. */
export type FrameOrientation = 'auto' | 'landscape' | 'portrait';

export interface FrameRatio {
  kind: FrameRatioKind;
  /** Used only if `hasOrientation(kind)`. */
  orientation: FrameOrientation;
  /** Used only with kind `custom`. */
  customWidth: number;
  /** Used only with kind `custom`. */
  customHeight: number;
}

/** Long and short side of a ratio. */
interface RatioSides {
  long: number;
  short: number;
}

/** The sides of the presets, in display order. */
const PRESET_SIDES: Readonly<Record<FrameRatioPreset, Readonly<RatioSides>>> = {
  '1:1': { long: 1, short: 1 },
  '2:3': { long: 3, short: 2 },
  '3:4': { long: 4, short: 3 },
  '4:5': { long: 5, short: 4 },
  '16:9': { long: 16, short: 9 },
  '16:10': { long: 16, short: 10 },
};

const PRESETS = Object.keys(PRESET_SIDES) as readonly FrameRatioPreset[];

/** All kinds in display order. */
export const FRAME_RATIO_KINDS: readonly FrameRatioKind[] = ['original', ...PRESETS, 'custom'];

/** Limits of each of the two custom numbers. */
export const CUSTOM_RATIO_LIMITS = {
  min: 0.1,
  max: 100,
  step: 0.1,
} as const satisfies NumberLimits;

/** Largest relative difference of two ratios that count as equal. */
const RATIO_TOLERANCE = 0.001;

/** Factor to round a detected custom number to 3 decimals. */
const CUSTOM_ROUNDING = 1000;

/** True for the presets that have a landscape and a portrait direction (all except 1:1). */
export function hasOrientation(kind: FrameRatioKind): boolean {
  return kind !== 'original' && kind !== 'custom' && kind !== '1:1';
}

export function defaultFrameRatio(): FrameRatio {
  return { kind: 'original', orientation: 'auto', customWidth: 1, customHeight: 1 };
}

/** True if the frame of `props` already has the ratio (relative tolerance 0.001). */
export function matchesFrameRatio(props: PhotoProps, image: ImageSize, ratio: FrameRatio): boolean {
  const target = targetRatio(props, image, ratio);
  return Math.abs(props.widthMm / props.heightMm - target) <= RATIO_TOLERANCE * target;
}

/**
 * The props with a frame of the ratio: same centre, rotation and area, and a new cover crop around the
 * current crop centre. The area grows only if the shorter side would be below `MIN_FRAME_SIZE_MM`.
 * Returns `props` itself if the frame has the ratio already.
 */
export function withFrameRatio(props: PhotoProps, image: ImageSize, ratio: FrameRatio): PhotoProps {
  if (matchesFrameRatio(props, image, ratio)) {
    return props;
  }
  const target = targetRatio(props, image, ratio);
  const longPerShort = Math.max(target, 1 / target);
  const area = props.widthMm * props.heightMm;
  const short = Math.max(Math.sqrt(area / longPerShort), MIN_FRAME_SIZE_MM);
  const long = short * longPerShort;
  const [widthMm, heightMm] = target >= 1 ? [long, short] : [short, long];
  const { cxMm, cyMm, rotationDeg } = props;
  return applyFrameBox(props, { cxMm, cyMm, widthMm, heightMm, rotationDeg }, image, false);
}

/**
 * The entry that agrees with the frame: original, else a preset (orientation `auto` if that gives the
 * ratio of the frame), else custom. `customWidth` / `customHeight` describe the current frame for every
 * kind: the numbers of a fitting preset, else shorter side = 1 (within `CUSTOM_RATIO_LIMITS`).
 */
export function detectFrameRatio(props: PhotoProps, image: ImageSize): FrameRatio {
  const landscape = props.widthMm >= props.heightMm;
  const direction: FrameOrientation = landscape ? 'landscape' : 'portrait';
  const matches = (kind: FrameRatioKind, orientation: FrameOrientation): boolean =>
    matchesFrameRatio(props, image, { ...defaultFrameRatio(), kind, orientation });

  const preset = PRESETS.find((kind) => matches(kind, direction));
  const kind: FrameRatioKind = matches('original', 'auto') ? 'original' : (preset ?? 'custom');
  const orientation = hasOrientation(kind) && !matches(kind, 'auto') ? direction : 'auto';
  const { long, short } = preset ? PRESET_SIDES[preset] : sidesOfFrame(props);
  const [customWidth, customHeight] = landscape ? [long, short] : [short, long];
  return { kind, orientation, customWidth, customHeight };
}

/** The wanted width / height of the frame; an invalid custom ratio keeps the current one. */
function targetRatio(props: PhotoProps, image: ImageSize, ratio: FrameRatio): number {
  if (ratio.kind === 'custom') {
    const custom = ratio.customWidth / ratio.customHeight;
    return isPositiveFinite(custom) ? custom : props.widthMm / props.heightMm;
  }
  const seen = turnedImageSize(image, imageOrientation(props).rotationDeg);
  const seenAspect = imageAspect(seen.widthPx, seen.heightPx);
  if (ratio.kind === 'original') {
    return seenAspect;
  }
  const { long, short } = PRESET_SIDES[ratio.kind];
  const landscape =
    ratio.orientation === 'auto' ? seenAspect >= 1 : ratio.orientation === 'landscape';
  return landscape ? long / short : short / long;
}

/** The sides of the frame as a custom ratio: shorter side 1, longer side rounded to 3 decimals. */
function sidesOfFrame({ widthMm, heightMm }: PhotoProps): RatioSides {
  const longPerShort = Math.max(widthMm / heightMm, heightMm / widthMm);
  const rounded = Math.round(longPerShort * CUSTOM_ROUNDING) / CUSTOM_ROUNDING;
  return { long: clamp(rounded, 1, CUSTOM_RATIO_LIMITS.max), short: 1 };
}
