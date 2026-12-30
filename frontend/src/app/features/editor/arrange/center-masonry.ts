// Masonry layout of the center mode: justified lines per area with an automatic line count; the photos
// are distributed over the lines of all areas with as little crop as possible. Pure, no Angular.
import type { CenterSettings } from '../../../core/models/collage';
import { naturalLength } from './justified-line';
import type { LineDirection } from './justified-line';
import {
  bestAutoSplit,
  isImprovement,
  lineCost,
  lineGeometry,
  lineThickness,
  MAX_SEARCH_PASSES,
  orderedLines,
  parallelLineFrames,
} from './masonry';
import type { LineGeometry, OrderRandom } from './masonry';
import type { ArrangePhoto, CenterArea, FrameMap } from './types';

/** Natural length of each photo (by index) for both line directions. */
type NaturalLengths = Readonly<Record<LineDirection, readonly number[]>>;

/** One line of an area during the search; the photos are indices into the photos of all areas. */
interface SearchLine {
  photos: number[];
  /** Sum of the natural lengths of the photos in the direction of the line. */
  lengthSum: number;
  direction: LineDirection;
  thickness: number;
  geometry: LineGeometry;
}

/**
 * Fills each area with justified lines of equal thickness (top/bottom: rows, left/right: columns).
 *
 * - Start: each area on its own, with the line count and the split of the masonry mode with the least
 *   crop (see `bestAutoSplit`).
 * - Then photos of different lines, also of different areas, are swapped while this lowers the crop
 *   cost (see `improveBySwaps`). The photo count of each line stays the same.
 * - Order: as in the masonry mode (`orderedLines`), by id or shuffled if `center.randomOrder` is on.
 */
export function centerMasonryFrames(
  areas: readonly CenterArea[],
  gap: number,
  center: CenterSettings,
  random: () => number,
): FrameMap {
  const orderRandom: OrderRandom = center.randomOrder ? random : null;
  const photos = areas.flatMap((area) => area.photos);
  const lengths: NaturalLengths = {
    row: photos.map((photo) => naturalLength(photo, 'row')),
    column: photos.map((photo) => naturalLength(photo, 'column')),
  };
  let start = 0;
  const areaLines = areas.map((area) => {
    const lines = startLines(area, start, lengths, gap, orderRandom);
    start += area.photos.length;
    return lines;
  });
  improveBySwaps(areaLines.flat(), lengths);

  const frames: FrameMap = new Map();
  areas.forEach((area, index) => {
    const lines = areaLines[index].map((line) => line.photos);
    const linePhotos = orderedLines(lines, photos, orderRandom).map((line) =>
      line.map((photo): ArrangePhoto => photos[photo]),
    );
    parallelLineFrames(area, linePhotos, lines.length, gap, frames.size).forEach((props, id) =>
      frames.set(id, props),
    );
  });
  return frames;
}

/** Lines of one area before the swaps; `start` is the index of its first photo in all photos. */
function startLines(
  area: CenterArea,
  start: number,
  lengths: NaturalLengths,
  gap: number,
  random: OrderRandom,
): SearchLine[] {
  const { rect, direction } = area;
  const geometry = lineGeometry(rect, direction, gap);
  const areaLengths = lengths[direction].slice(start, start + area.photos.length);
  const { count, lines } = bestAutoSplit(areaLengths, geometry, random);
  const thickness = lineThickness(count, geometry);
  return lines.map((line) => ({
    photos: line.map((photo) => start + photo),
    lengthSum: line.reduce((total, photo) => total + areaLengths[photo], 0),
    direction,
    thickness,
    geometry,
  }));
}

/**
 * Local search on the lines (changed in place): passes over all pairs of photos in different lines. A
 * swap is applied at once if it lowers the crop cost of the two lines (first improvement). Stops after
 * a pass without change or after `MAX_SEARCH_PASSES` passes.
 */
function improveBySwaps(lines: readonly SearchLine[], lengths: NaturalLengths): void {
  for (let pass = 0; pass < MAX_SEARCH_PASSES; pass++) {
    let improved = false;
    lines.forEach((first, index) => {
      for (const second of lines.slice(index + 1)) {
        for (let i = 0; i < first.photos.length; i++) {
          for (let j = 0; j < second.photos.length; j++) {
            improved = swapIfBetter(first, i, second, j, lengths) || improved;
          }
        }
      }
    });
    if (!improved) {
      return;
    }
  }
}

/**
 * Swaps photo `i` of `first` with photo `j` of `second` if this lowers the crop cost; true if swapped.
 * Each line uses the natural lengths of its own direction (a row and a column measure a photo
 * differently).
 */
function swapIfBetter(
  first: SearchLine,
  i: number,
  second: SearchLine,
  j: number,
  lengths: NaturalLengths,
): boolean {
  const firstPhoto = first.photos[i];
  const secondPhoto = second.photos[j];
  const firstLengths = lengths[first.direction];
  const secondLengths = lengths[second.direction];
  const firstSum = first.lengthSum + firstLengths[secondPhoto] - firstLengths[firstPhoto];
  const secondSum = second.lengthSum + secondLengths[firstPhoto] - secondLengths[secondPhoto];
  const before = searchLineCost(first, first.lengthSum) + searchLineCost(second, second.lengthSum);
  const after = searchLineCost(first, firstSum) + searchLineCost(second, secondSum);
  if (!isImprovement(before, after)) {
    return false;
  }
  first.photos[i] = secondPhoto;
  first.lengthSum = firstSum;
  second.photos[j] = firstPhoto;
  second.lengthSum = secondSum;
  return true;
}

/** Crop cost of the line if its natural-length sum is `lengthSum`. */
function searchLineCost(line: SearchLine, lengthSum: number): number {
  return lineCost(lengthSum, line.photos.length, line.thickness, line.geometry);
}
