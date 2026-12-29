// Konva fill attributes and canvas paint of a solid or gradient fill. Pure: no Angular, no Konva nodes.
import type { ShapeConfig } from 'konva/lib/Shape';
import type { PaintFill } from '../../../core/models/collage';
import {
  LinearGradientLine,
  linearGradientLine,
  RadialGradientCircle,
  radialGradientCircle,
} from '../geometry/gradient';
import { clamp } from '../geometry/numbers';
import type { Rect } from '../geometry/rect';

/** Geometry and colour stops of a gradient across an area. */
type GradientPaint = { stops: [offset: number, color: string][] } & (
  | ({ kind: 'linear' } & LinearGradientLine)
  | ({ kind: 'radial'; startRadius: number } & RadialGradientCircle)
);

/**
 * The gradient across `area`. It keeps the full line or circle and moves its colour stops to the
 * start and end position: a canvas gradient whose points or radii are equal draws nothing, two
 * equal stops give a hard edge.
 */
function gradientPaint(
  gradient: PaintFill['gradient'],
  area: Rect,
  radialStartRadius: number,
): GradientPaint {
  const { kind, from, to, angleDeg, startPercent = 0, endPercent = 100 } = gradient;
  const start = clamp(startPercent, 0, 100);
  const end = clamp(endPercent, start, 100, 100);
  const stops: GradientPaint['stops'] = [
    [start / 100, from],
    [end / 100, to],
  ];
  if (kind === 'radial') {
    const circle = radialGradientCircle(area, gradient.xPercent, gradient.yPercent);
    const startRadius = clamp(radialStartRadius, 0, circle.radius);
    return { kind, stops, startRadius, ...circle };
  }
  return { kind, stops, ...linearGradientLine(area, angleDeg) };
}

/**
 * Konva attributes that fill a shape with `fill`. `area` is the rectangle the gradient spans, in the
 * coordinates of the shape. `radialStartRadius` is the radius of the From colour of a radial
 * gradient, clamped to 0..end radius.
 *
 * `fill` is always a colour and `fillPriority` is always set, so a shape can change between solid and
 * gradient fill, and hit detection does not depend on the type.
 */
export function fillAttrs(fill: PaintFill, area: Rect, radialStartRadius = 0): ShapeConfig {
  if (fill.fillType === 'color') {
    return { fill: fill.color, fillPriority: 'color' };
  }
  const paint = gradientPaint(fill.gradient, area, radialStartRadius);
  const colorStops = paint.stops.flat();
  if (paint.kind === 'radial') {
    return {
      fill: fill.color,
      fillPriority: 'radial-gradient',
      fillRadialGradientStartPoint: paint.center,
      fillRadialGradientEndPoint: paint.center,
      fillRadialGradientStartRadius: paint.startRadius,
      fillRadialGradientEndRadius: paint.radius,
      fillRadialGradientColorStops: colorStops,
    };
  }
  return {
    fill: fill.color,
    fillPriority: 'linear-gradient',
    fillLinearGradientStartPoint: paint.start,
    fillLinearGradientEndPoint: paint.end,
    fillLinearGradientColorStops: colorStops,
  };
}

/**
 * The paint of `fill` for plain canvas drawing, e.g. the stroke of a shape border (Konva has no
 * radial gradient for strokes): the colour, or a gradient across `area` like `fillAttrs`.
 */
export function fillPaint(
  context: Pick<CanvasRenderingContext2D, 'createLinearGradient' | 'createRadialGradient'>,
  fill: PaintFill,
  area: Rect,
  radialStartRadius = 0,
): string | CanvasGradient {
  if (fill.fillType === 'color') {
    return fill.color;
  }
  const paint = gradientPaint(fill.gradient, area, radialStartRadius);
  let gradient: CanvasGradient;
  if (paint.kind === 'radial') {
    const { x, y } = paint.center;
    gradient = context.createRadialGradient(x, y, paint.startRadius, x, y, paint.radius);
  } else {
    const { start, end } = paint;
    gradient = context.createLinearGradient(start.x, start.y, end.x, end.y);
  }
  for (const [offset, color] of paint.stops) {
    gradient.addColorStop(offset, color);
  }
  return gradient;
}
