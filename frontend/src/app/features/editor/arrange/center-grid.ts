// Grid layout of the center mode: a fixed number of justified lines per area. Pure, no Angular.
import type { CenterSettings } from '../../../core/models/collage';
import { optionalCount } from '../geometry/numbers';
import { largestRemainder, splitByCapacities } from './lanes';
import { parallelLineFrames } from './masonry';
import type { CenterArea, FrameMap } from './types';

/** Smallest line count of an area; also used if the setting is not a number. */
const MIN_LINE_COUNT = 1;

/** The middle lane has a left and a right side. */
const MIDDLE_SIDES = 2;

/**
 * Photo count of the middle lane (both sides together) if the rows per side set it: rows × columns
 * × 2. `null` = not calculated (no rows set or another layout); `middleCount` then applies.
 */
export function gridMiddleCount({
  layout,
  middleRows,
  middleLines,
}: Pick<CenterSettings, 'layout' | 'middleRows' | 'middleLines'>): number | null {
  const rows = layout === 'grid' ? optionalCount(middleRows, MIN_LINE_COUNT) : null;
  return rows === null ? null : rows * lineCount(middleLines) * MIDDLE_SIDES;
}

/**
 * Fills each area with `topLines` / `bottomLines` rows or `middleLines` columns (per side) of equal
 * thickness. The photos keep their order and are divided evenly over the lines (earlier lines get
 * one more). With fewer photos than lines, each photo gets its own line and no line stays empty.
 */
export function centerGridFrames(
  areas: readonly CenterArea[],
  gap: number,
  center: CenterSettings,
): FrameMap {
  const lineCounts: Readonly<Record<CenterArea['lane'], number>> = {
    top: center.topLines,
    middle: center.middleLines,
    bottom: center.bottomLines,
  };
  const frames: FrameMap = new Map();
  for (const area of areas) {
    const count = Math.min(lineCount(lineCounts[area.lane]), area.photos.length);
    const lineSizes = largestRemainder(area.photos.length, new Array<number>(count).fill(1));
    const lines = splitByCapacities(area.photos, lineSizes).groups;
    parallelLineFrames(area, lines, count, gap, frames.size).forEach((props, id) =>
      frames.set(id, props),
    );
  }
  return frames;
}

/** A line count setting as a whole number of at least `MIN_LINE_COUNT`. */
function lineCount(value: number): number {
  return optionalCount(value, MIN_LINE_COUNT) ?? MIN_LINE_COUNT;
}
