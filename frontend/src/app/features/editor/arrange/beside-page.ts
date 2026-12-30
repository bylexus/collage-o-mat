// Places photos unarranged to the right of the page. Re-exported by `arrange.ts`.
import type { PageSize } from '../../../core/models/collage';
import type { PhotoProps } from '../../../core/models/photo';
import { nonNegative } from '../geometry/numbers';
import { fullFrame, MIN_FRAME_SIZE_MM, photoAspect } from './frame';
import type { ArrangePhoto, FrameMap } from './types';
import type { Point } from '../geometry/rect';

/** Horizontal distance between the right page edge and the photos beside the page. */
const BESIDE_PAGE_OFFSET_MM = 10;

/** Vertical offset between two stacked photos beside the page. */
const BESIDE_PAGE_STACK_OFFSET_MM = 10;

/** Top edge of the first photo beside the page (the page top). */
const BESIDE_PAGE_TOP_MM = 0;

/** Frame width of photos beside the page, as a fraction of the page width (one rule for all callers). */
const BESIDE_PAGE_WIDTH_RATIO = 0.25;

/** Largest difference (mm) between a position and its rule value; allows for rounding. */
const POSITION_TOLERANCE_MM = 0.01;

/**
 * Frame width of a photo that is added without an arrangement (beside the page, or dropped on the
 * canvas): ¼ of the page width, at least the minimal frame size.
 */
export function addedPhotoWidth(page: PageSize): number {
  return Math.max(MIN_FRAME_SIZE_MM, nonNegative(page.widthMm) * BESIDE_PAGE_WIDTH_RATIO);
}

/**
 * Places photos unarranged to the right of the page (x = page width + 10 mm), stacked with 10 mm vertical
 * offset, frame width ¼ of the page width (`BESIDE_PAGE_WIDTH_RATIO`), image aspect kept, full crop, z starting
 * at `zStart`. Used for grid and center overflow and for photos added from the stash.
 *
 * The stack is a cascade: photo `i` has its top edge at `i × 10 mm` from the page top, so later photos
 * overlap earlier ones and are in front of them (higher z). A non-positive page width uses the minimal
 * frame size.
 *
 * @param startIndex step of the cascade for the first photo; 0 (page top) for the overflow of an
 *   arrangement, `nextBesidePageIndex` to continue the cascade of the photos that are there already
 */
export function placeBesidePage(
  photos: readonly ArrangePhoto[],
  page: PageSize,
  zStart: number,
  startIndex = 0,
): FrameMap {
  const left = besidePageLeft(page);
  const width = addedPhotoWidth(page);
  const frames: FrameMap = new Map();
  photos.forEach((photo, index) => {
    const rect = {
      x: left,
      y: BESIDE_PAGE_TOP_MM + (startIndex + index) * BESIDE_PAGE_STACK_OFFSET_MM,
      width,
      height: width / photoAspect(photo),
    };
    frames.set(photo.id, fullFrame(rect, zStart + index));
  });
  return frames;
}

/**
 * Step of the cascade after the lowest of the placed frames that are still at a beside-page position
 * (left edge beside the page, not rotated, top edge on a step of the cascade); 0 if there is none.
 */
export function nextBesidePageIndex(frames: readonly PhotoProps[], page: PageSize): number {
  return frames.reduce((next, frame) => {
    const index = besidePageIndex(frame, page);
    return index === null ? next : Math.max(next, index + 1);
  }, 0);
}

/** Step of the cascade the frame is at; `null` if it is not at a beside-page position. */
function besidePageIndex(frame: PhotoProps, page: PageSize): number | null {
  const left = frame.cxMm - frame.widthMm / 2;
  const top = frame.cyMm - frame.heightMm / 2 - BESIDE_PAGE_TOP_MM;
  const index = Math.round(top / BESIDE_PAGE_STACK_OFFSET_MM);
  const atPosition =
    frame.rotationDeg === 0 &&
    index >= 0 &&
    isNear(left, besidePageLeft(page)) &&
    isNear(top, index * BESIDE_PAGE_STACK_OFFSET_MM);
  return atPosition ? index : null;
}

/** Left edge of the photos beside the page. */
function besidePageLeft(page: PageSize): number {
  return nonNegative(page.widthMm) + BESIDE_PAGE_OFFSET_MM;
}

function isNear(valueMm: number, targetMm: number): boolean {
  return Math.abs(valueMm - targetMm) <= POSITION_TOLERANCE_MM;
}

/**
 * Frame of a photo that is dropped on the canvas: centred on `centre` (page mm), same size as a photo
 * beside the page (see `addedPhotoWidth`), image aspect kept, full crop.
 */
export function placeAt(photo: ArrangePhoto, page: PageSize, centre: Point, z: number): PhotoProps {
  const width = addedPhotoWidth(page);
  const height = width / photoAspect(photo);
  return fullFrame({ x: centre.x - width / 2, y: centre.y - height / 2, width, height }, z);
}
