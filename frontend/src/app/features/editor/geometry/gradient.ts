// Gradient geometry of a rectangle in mm. Pure functions: no Angular, no Konva.
import { clamp, finiteOr } from './numbers';
import type { Rect } from './rect';

/** Angle used for a non-finite gradient angle (CSS default: towards bottom). */
const FALLBACK_ANGLE_DEG = 180;

/** Point in mm, in the coordinate system of the rectangle. */
export interface PagePoint {
  x: number;
  y: number;
}

/** Gradient line of a linear gradient: the From colour is at `start`, the To colour at `end`. */
export interface LinearGradientLine {
  start: PagePoint;
  end: PagePoint;
}

/** Circle of a radial gradient: the From colour is at `center`, the To colour at `radius`. */
export interface RadialGradientCircle {
  center: PagePoint;
  radius: number;
}

/**
 * Gradient line of a linear gradient like CSS `linear-gradient(<angle>deg, ...)`: through the centre
 * of `rect`, in the direction of the angle (0 = towards top, 90 = towards right), long enough that
 * the corners get the From and To colours (`|w·sin a| + |h·cos a|`). A non-finite angle gives 180.
 */
export function linearGradientLine(rect: Rect, angleDeg: number): LinearGradientLine {
  const angleRad = (finiteOr(angleDeg, FALLBACK_ANGLE_DEG) * Math.PI) / 180;
  const dx = Math.sin(angleRad);
  const dy = -Math.cos(angleRad);
  const halfLength = (Math.abs(rect.width * dx) + Math.abs(rect.height * dy)) / 2;
  const center = rectCenter(rect);
  return {
    start: { x: center.x - dx * halfLength, y: center.y - dy * halfLength },
    end: { x: center.x + dx * halfLength, y: center.y + dy * halfLength },
  };
}

/**
 * Circle of a radial gradient like CSS `radial-gradient(circle farthest-corner at x% y%, ...)`: the
 * centre is at `xPercent` / `yPercent` of `rect` (0..100, default and non-finite = 50), the radius
 * reaches the farthest corner.
 */
export function radialGradientCircle(
  rect: Rect,
  xPercent = 50,
  yPercent = 50,
): RadialGradientCircle {
  const x = clamp(xPercent, 0, 100, 50) / 100;
  const y = clamp(yPercent, 0, 100, 50) / 100;
  return {
    center: { x: rect.x + rect.width * x, y: rect.y + rect.height * y },
    radius: Math.hypot(rect.width * Math.max(x, 1 - x), rect.height * Math.max(y, 1 - y)),
  };
}

function rectCenter(rect: Rect): PagePoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
