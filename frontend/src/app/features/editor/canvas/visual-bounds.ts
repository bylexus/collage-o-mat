// The area that an element can paint. Pure, no Angular, no Konva.
import type { Shadow } from '../../../core/models/shadow';
import type { Rect } from '../geometry/rect';
import type { FrameBox } from '../geometry/transform';
import { frameBounds, unionRects } from './viewport';

/**
 * Reach of a canvas shadow, a stack blur or a browser blur filter relative to its blur radius
 * (3 sigma of the Gaussian blur; sigma is half the radius).
 */
export const BLUR_REACH = 1.5;

/**
 * Bounding box (world mm) of all that an element with this box can paint, never too small.
 *
 * @param overhangMm how far parts of the element reach out of the box
 * @param shadow drop shadow, or `null`; its offset does not turn with the box
 * @param spreadReach how far the spread enlarges the shadow, relative to its length (more than 1
 *   for sharp tips)
 */
export function visualBounds(
  box: FrameBox,
  overhangMm: number,
  shadow: Shadow | null,
  spreadReach = 1,
): Rect {
  const bounds = enlargedBounds(box, overhangMm);
  if (!shadow?.enabled) {
    return bounds;
  }
  const caster = enlargedBounds(box, overhangMm + (shadow.spreadMm ?? 0) * spreadReach);
  const blur = shadow.blurMm * BLUR_REACH;
  return unionRects(bounds, {
    x: caster.x + shadow.offsetXMm - blur,
    y: caster.y + shadow.offsetYMm - blur,
    width: caster.width + 2 * blur,
    height: caster.height + 2 * blur,
  });
}

/** Bounds of the box with `by` mm more on each side. */
function enlargedBounds(box: FrameBox, by: number): Rect {
  return frameBounds({
    ...box,
    widthMm: box.widthMm + 2 * by,
    heightMm: box.heightMm + 2 * by,
  });
}
