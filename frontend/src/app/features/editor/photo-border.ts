// Rules of the per-photo border override. Pure functions: no Angular, no DOM.
import {
  asRecord,
  BORDER_TYPES,
  BorderSettings,
  defaultCollageSettings,
  normalizeBorder,
} from '../../core/models/collage';
import { isPlaced, Photo, PhotoProps } from '../../core/models/photo';

/**
 * The photo as loaded, with a complete own border: values that did not exist when it was saved get
 * their defaults. A border without a known type (e.g. the old format `{ widthMm, color }`) becomes
 * `null` (the collage default border).
 */
export function normalizePhotoBorder(photo: Photo): Photo {
  const { props } = photo;
  if (!isPlaced(props) || !props.border) {
    return photo;
  }
  const { type } = asRecord(props.border);
  const border = BORDER_TYPES.some((item) => item === type)
    ? normalizeBorder(props.border, defaultCollageSettings().defaultBorder)
    : null;
  return { ...photo, props: { ...props, border } };
}

/** The border drawn for the photo: its own border, or the collage `defaultBorder` without one. */
export function effectiveBorder(props: PhotoProps, defaultBorder: BorderSettings): BorderSettings {
  return props.border ?? defaultBorder;
}

/** True if the photo has an own border (missing or `null` = the collage `defaultBorder`). */
export function hasBorderOverride(props: PhotoProps): boolean {
  return !!props.border;
}
