// Konva fill attributes and canvas paint of a solid or gradient fill. Pure: no Angular, no Konva nodes.
import type { ShapeConfig } from 'konva/lib/Shape';
import type { FillSettings } from '../../../core/models/collage';
import { linearGradientLine, radialGradientCircle } from '../geometry/gradient';
import { clamp } from '../geometry/numbers';
import type { Rect } from '../geometry/rect';

/**
 * Konva attributes that fill a shape with `fill`. `area` is the rectangle the gradient spans, in the
 * coordinates of the shape. `radialStartRadius` is the radius of the From colour of a radial
 * gradient, clamped to 0..end radius.
 *
 * `fill` is always a colour and `fillPriority` is always set, so a shape can change between solid and
 * gradient fill, and hit detection does not depend on the type.
 */
export function fillAttrs(fill: FillSettings, area: Rect, radialStartRadius = 0): ShapeConfig {
  if (fill.fillType === 'color') {
    return { fill: fill.color, fillPriority: 'color' };
  }
  const { kind, from, to, angleDeg } = fill.gradient;
  const colorStops = [0, from, 1, to];
  if (kind === 'radial') {
    const { center, radius } = radialGradientCircle(area);
    return {
      fill: fill.color,
      fillPriority: 'radial-gradient',
      fillRadialGradientStartPoint: center,
      fillRadialGradientEndPoint: center,
      fillRadialGradientStartRadius: clamp(radialStartRadius, 0, radius),
      fillRadialGradientEndRadius: radius,
      fillRadialGradientColorStops: colorStops,
    };
  }
  const { start, end } = linearGradientLine(area, angleDeg);
  return {
    fill: fill.color,
    fillPriority: 'linear-gradient',
    fillLinearGradientStartPoint: start,
    fillLinearGradientEndPoint: end,
    fillLinearGradientColorStops: colorStops,
  };
}

/**
 * The paint of `fill` for plain canvas drawing, e.g. the stroke of a shape border (Konva has no
 * radial gradient for strokes): the colour, or a gradient across `area` like `fillAttrs`.
 */
export function fillPaint(
  context: Pick<CanvasRenderingContext2D, 'createLinearGradient' | 'createRadialGradient'>,
  fill: FillSettings,
  area: Rect,
  radialStartRadius = 0,
): string | CanvasGradient {
  if (fill.fillType === 'color') {
    return fill.color;
  }
  const { kind, from, to, angleDeg } = fill.gradient;
  let gradient: CanvasGradient;
  if (kind === 'radial') {
    const { center, radius } = radialGradientCircle(area);
    const startRadius = clamp(radialStartRadius, 0, radius);
    const { x, y } = center;
    gradient = context.createRadialGradient(x, y, startRadius, x, y, radius);
  } else {
    const { start, end } = linearGradientLine(area, angleDeg);
    gradient = context.createLinearGradient(start.x, start.y, end.x, end.y);
  }
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  return gradient;
}
