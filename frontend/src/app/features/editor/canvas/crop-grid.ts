// Helper grid of the crop mode (to level a horizon). Plain class without Angular.
import Konva from 'konva/lib/Core';
import type { Context } from 'konva/lib/Context';
import { Shape } from 'konva/lib/Shape';
import type { Rect } from '../geometry/rect';
import type { FrameTransform } from './photo-view';

/** Number of cells on the longer side of the image area. */
const CELLS_ON_LONGER_SIDE = 8;
/** Lines nearer to the area edge than this part of a cell are not drawn (the outline is there). */
const EDGE_TOLERANCE = 1e-6;
/** The light line and the wider dark line below it (its edge); widths in screen px. */
const LIGHT_LINE = { stroke: '#ffffff', strokeWidth: 1, opacity: 0.6 } as const;
const DARK_LINE = { stroke: '#000000', strokeWidth: 3, opacity: 0.25 } as const;

/**
 * Grid of square cells on the image area, parallel to the frame edges, with a line through the area
 * centre in both directions. Light lines with a dark edge are visible on light and dark photos.
 * It does not listen, so clicks and drags go to the photo below.
 */
export class CropGrid {
  readonly group = new Konva.Group({ listening: false, visible: false });
  private area: Rect = { x: 0, y: 0, width: 0, height: 0 };

  constructor() {
    this.group.add(this.createLines(DARK_LINE), this.createLines(LIGHT_LINE));
  }

  /** Puts the grid on `area` (frame-local mm) of a frame. */
  update(frame: FrameTransform, area: Rect): void {
    this.group.setAttrs(frame);
    this.area = area;
  }

  /** All lines are one path, so the crossings are not drawn twice (they would be more opaque). */
  private createLines(style: typeof LIGHT_LINE | typeof DARK_LINE): Shape {
    return new Shape({
      ...style,
      strokeScaleEnabled: false,
      perfectDrawEnabled: false,
      listening: false,
      sceneFunc: (context, shape) => this.drawLines(context, shape),
    });
  }

  private drawLines(context: Context, shape: Shape): void {
    const { x, y, width, height } = this.area;
    const cell = Math.max(width, height) / CELLS_ON_LONGER_SIDE;
    if (!(cell > 0)) {
      return;
    }
    context.beginPath();
    for (const offset of lineOffsets(width, cell)) {
      const lineX = x + width / 2 + offset;
      context.moveTo(lineX, y);
      context.lineTo(lineX, y + height);
    }
    for (const offset of lineOffsets(height, cell)) {
      const lineY = y + height / 2 + offset;
      context.moveTo(x, lineY);
      context.lineTo(x + width, lineY);
    }
    context.strokeShape(shape);
  }
}

/** Distances from the centre of a side to its grid lines: 0, ±cell, ±2 cells, ... inside the side. */
function lineOffsets(side: number, cell: number): number[] {
  const perHalf = Math.max(0, Math.ceil(side / 2 / cell - EDGE_TOLERANCE) - 1);
  return Array.from({ length: 2 * perHalf + 1 }, (_, index) => (index - perHalf) * cell);
}
