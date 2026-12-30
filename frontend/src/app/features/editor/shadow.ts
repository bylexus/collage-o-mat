// Shadow comparison and the rules of the per-photo shadow override. Pure functions: no Angular, no DOM.
import type { Shadow } from '../../core/models/shadow';
import type { PhotoProps } from '../../core/models/photo';
import { sameData } from '../../shared/helpers';

/** True if both shadows have the same values; a missing `spreadMm` (older saved shadows) is 0. */
export function sameShadow(a: Shadow, b: Shadow): boolean {
  return sameData({ ...a, spreadMm: a.spreadMm ?? 0 }, { ...b, spreadMm: b.spreadMm ?? 0 });
}

/**
 * True if the props of two texts or two shapes have the same values (shadows as in `sameShadow`).
 */
export function sameElementProps<P extends { shadow: Shadow }>(a: P, b: P): boolean {
  return (
    a === b ||
    (sameShadow(a.shadow, b.shadow) && sameData({ ...a, shadow: null }, { ...b, shadow: null }))
  );
}

/** The shadow drawn for the photo: its own shadow, or the collage `defaultShadow` without one. */
export function effectiveShadow(props: PhotoProps, defaultShadow: Shadow): Shadow {
  return props.shadow ?? defaultShadow;
}

/** True if the photo has an own shadow (missing or `null` = the collage `defaultShadow`). */
export function hasShadowOverride(props: PhotoProps): boolean {
  return typeof props.shadow === 'object' && props.shadow !== null;
}
