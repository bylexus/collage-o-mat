// Places one photo at a point of the canvas. Re-exported by `arrange.ts`.
import type { PageSize } from '../../../core/models/collage';
import type { PhotoProps } from '../../../core/models/photo';
import { addedPhotoWidth } from './beside-page';
import { fullFrame, photoAspect } from './frame';
import type { Point } from './frame';
import type { ArrangePhoto } from './types';

/**
 * Frame of a photo that is dropped on the canvas: centred on `centre` (page mm), same size as a photo
 * beside the page (see `addedPhotoWidth`), image aspect kept, full crop.
 */
export function placeAt(photo: ArrangePhoto, page: PageSize, centre: Point, z: number): PhotoProps {
  const width = addedPhotoWidth(page);
  const height = width / photoAspect(photo);
  return fullFrame({ x: centre.x - width / 2, y: centre.y - height / 2, width, height }, z);
}
