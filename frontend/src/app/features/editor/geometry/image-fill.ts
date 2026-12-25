// Visible part of the image of an image fill. Pure functions: no Angular, no DOM.
import type { ImageFillSettings } from '../../../core/models/collage';
import type { NormalizedRect } from '../../../core/models/photo';
import type { NumberLimits } from '../../../shared/number-limits';
import { coverCrop } from './crop';
import { clamp } from './numbers';

/** Limits of the image fill sliders. */
export const IMAGE_FILL_LIMITS = {
  zoom: { min: 1, max: 5, step: 0.05 },
  positionPercent: { min: 0, max: 100, step: 1 },
  opacityPercent: { min: 0, max: 100, step: 1 },
  blurMm: { min: 0, max: 10, step: 0.5 },
} as const satisfies Record<string, NumberLimits>;

/** Free image space (normalized) below this is float noise: no room to move the image. */
const FREE_SPACE_TOLERANCE = 1e-6;

/**
 * The part of the image (normalized) that covers an area with `areaAspect` (width / height): the
 * cover crop divided by the zoom, placed in the free image space by `xPercent` / `yPercent`.
 */
export function imageFillCrop(
  fill: Pick<ImageFillSettings, 'zoom' | 'xPercent' | 'yPercent'>,
  imageAspect: number,
  areaAspect: number,
): NormalizedRect {
  const { zoom: zoomLimits, positionPercent } = IMAGE_FILL_LIMITS;
  const cover = coverCrop(imageAspect, areaAspect);
  const zoom = clamp(fill.zoom, zoomLimits.min, zoomLimits.max);
  const width = cover.width / zoom;
  const height = cover.height / zoom;
  const part = (percent: number) => clamp(percent, positionPercent.min, positionPercent.max) / 100;
  return {
    x: (1 - width) * part(fill.xPercent),
    y: (1 - height) * part(fill.yPercent),
    width,
    height,
  };
}

/** True per axis if the image is larger than the visible part, so its position can change. */
export function canMoveImageFill(
  zoom: number,
  imageAspect: number,
  areaAspect: number,
): { x: boolean; y: boolean } {
  const crop = imageFillCrop({ zoom, xPercent: 0, yPercent: 0 }, imageAspect, areaAspect);
  return {
    x: 1 - crop.width > FREE_SPACE_TOLERANCE,
    y: 1 - crop.height > FREE_SPACE_TOLERANCE,
  };
}
