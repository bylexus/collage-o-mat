// Shadow comparison and the rules of the per-photo shadow override. Pure functions: no Angular, no DOM.
import type { Shadow } from '../../core/models/shadow';
import type { PhotoProps } from '../../core/models/photo';

/** True if both shadows have the same values. */
export function sameShadow(a: Shadow, b: Shadow): boolean {
  return (
    a.enabled === b.enabled &&
    a.color === b.color &&
    a.blurMm === b.blurMm &&
    (a.spreadMm ?? 0) === (b.spreadMm ?? 0) &&
    a.offsetXMm === b.offsetXMm &&
    a.offsetYMm === b.offsetYMm &&
    a.opacity === b.opacity
  );
}

/** True if both are `null` or both are shadows with the same values. */
export function sameOptionalShadow(a: Shadow | null, b: Shadow | null): boolean {
  return a === null || b === null ? a === b : sameShadow(a, b);
}

/** The shadow drawn for the photo: its own shadow, or the collage `defaultShadow` without one. */
export function effectiveShadow(props: PhotoProps, defaultShadow: Shadow): Shadow {
  return props.shadow ?? defaultShadow;
}

/** True if the photo has an own shadow (missing or `null` = the collage `defaultShadow`). */
export function hasShadowOverride(props: PhotoProps): boolean {
  return typeof props.shadow === 'object' && props.shadow !== null;
}
