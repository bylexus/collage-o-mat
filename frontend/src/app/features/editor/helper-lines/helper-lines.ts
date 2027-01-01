// Positions of the helper lines. Pure functions: no Angular, no Konva.
import type { HelperLine, HelperLineOrientation, PageSize } from '../../../core/models/collage';
import type { NumberLimits } from '../../../shared/validators';
import { clamp } from '../geometry/numbers';
import { pageRect, Point, Rect } from '../geometry/rect';
import { nearestTargetMm } from '../geometry/snap-grid';

/** Distance of a new line from a line that is in its place already. */
const OCCUPIED_OFFSET_MM = 5;
/** Lines of one orientation that are nearer than this are at the same position. */
const SAME_POSITION_MM = 0.01;

/**
 * Position of a new line: the centre of the visible canvas area on the axis of the orientation (x of a
 * vertical line, y of a horizontal one), rounded to 2 decimals and inside `helperLineLimits`.
 * `viewCentre` is in page mm; `null` = no view yet, then it is the page centre. As long as a line of the
 * same orientation is there, the position is shifted by `OCCUPIED_OFFSET_MM`: to the right / down, or
 * to the left / up if there is no free position up to the limit.
 */
export function newHelperLinePositionMm(
  lines: readonly HelperLine[],
  orientation: HelperLineOrientation,
  page: PageSize,
  viewCentre: Point | null,
): number {
  const { min, max } = helperLineLimits(orientation, page);
  const startMm = viewCentre
    ? clamp(roundPosition(orientation === 'vertical' ? viewCentre.x : viewCentre.y), min, max)
    : pageSideMm(orientation, page) / 2;
  const isFree = (positionMm: number) =>
    !lines.some(
      (line) =>
        line.orientation === orientation &&
        Math.abs(line.positionMm - positionMm) < SAME_POSITION_MM,
    );
  for (let positionMm = startMm; positionMm <= max; positionMm += OCCUPIED_OFFSET_MM) {
    if (isFree(positionMm)) {
      return positionMm;
    }
  }
  for (let positionMm = startMm; positionMm >= min; positionMm -= OCCUPIED_OFFSET_MM) {
    if (isFree(positionMm)) {
      return positionMm;
    }
  }
  return startMm;
}

/** Limits (mm) of the position: from minus one page side to two page sides of the line's axis. */
export function helperLineLimits(orientation: HelperLineOrientation, page: PageSize): NumberLimits {
  const side = pageSideMm(orientation, page);
  return { min: -side, max: 2 * side, step: 0.5 };
}

/**
 * Positions (mm) a dragged line of the orientation snaps to: the edges and the centre of the page and
 * of each bounding box in `bounds` (photos and texts), without those outside `helperLineLimits`.
 */
export function helperLineTargetsMm(
  orientation: HelperLineOrientation,
  page: PageSize,
  bounds: readonly Rect[],
): number[] {
  const { min, max } = helperLineLimits(orientation, page);
  return [pageRect(page), ...bounds]
    .flatMap(({ x, y, width, height }) =>
      orientation === 'vertical' ? [x, x + width, x + width / 2] : [y, y + height, y + height / 2],
    )
    .filter((target) => target >= min && target <= max);
}

/**
 * Position of a line that is dragged to `positionMm`: exactly the nearest of `targetsMm` (see
 * `helperLineTargetsMm`; empty = no snap) if it is within `toleranceMm`. Otherwise rounded to 2
 * decimals and inside `helperLineLimits`. `line` is the line before the drag; without a snap its
 * position stays as it is if the drag does not change it by a rounding step (e.g. a movement along
 * the line only).
 */
export function draggedHelperLinePositionMm(
  line: HelperLine,
  positionMm: number,
  page: PageSize,
  targetsMm: readonly number[],
  toleranceMm: number,
): number {
  const target = nearestTargetMm(positionMm, targetsMm, toleranceMm);
  if (target !== null) {
    return target;
  }
  const rounded = roundPosition(positionMm);
  if (rounded === roundPosition(line.positionMm)) {
    return line.positionMm;
  }
  const { min, max } = helperLineLimits(line.orientation, page);
  return clamp(rounded, min, max);
}

/** Page side on the axis of the orientation: width for a vertical line, height for a horizontal one. */
function pageSideMm(orientation: HelperLineOrientation, page: PageSize): number {
  return orientation === 'vertical' ? page.widthMm : page.heightMm;
}

function roundPosition(positionMm: number): number {
  return Math.round(positionMm * 100) / 100;
}
