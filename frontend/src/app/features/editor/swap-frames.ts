// Swap of the frames of two photos, or of a placed photo with one from the stash. Pure functions: no Angular, no DOM.
import { imageOrientation } from '../../core/models/photo';
import type { NormalizedRect, PhotoProps } from '../../core/models/photo';
import { coverCrop, imageAspect } from './geometry/crop';
import type { ImageSize } from './geometry/transform';

/** A placed photo: its props and the pixel size of its image. */
interface FramedPhoto {
  props: PhotoProps;
  image: ImageSize;
}

/**
 * Swaps the places of two photos: each photo gets the frame of the other (centre, size, rotation,
 * z). Its crop is the largest cover crop of its own image for the new frame at its own image rotation,
 * centred on the centre of its current crop and clamped inside the image. The border, image rotation
 * and mirror stay with the photo.
 * Returns the new props of `a` and of `b`.
 */
export function swapFrames(a: FramedPhoto, b: FramedPhoto): [PhotoProps, PhotoProps] {
  return [inFrameOf(a, b.props), inFrameOf(b, a.props)];
}

/**
 * Props of a photo from the stash that replaces the placed photo with the props `placed`: its frame
 * (centre, size, rotation, z), its own border and shadow (missing or `null` stays so = collage
 * default), and a maximal cover crop centred on the image. The other values of `placed` belong to
 * its image (adjustments, image rotation, mirror) and are not copied.
 */
export function takeOverFrame(placed: PhotoProps, image: ImageSize): PhotoProps {
  const { cxMm, cyMm, widthMm, heightMm, rotationDeg, z, border, shadow } = placed;
  return {
    cxMm,
    cyMm,
    widthMm,
    heightMm,
    rotationDeg,
    z,
    crop: coverCrop(
      imageAspect(image.widthPx, image.heightPx),
      widthMm / heightMm,
      { x: 0.5, y: 0.5 },
      0,
    ),
    ...(border !== undefined && { border }),
    ...(shadow !== undefined && { shadow }),
  };
}

/**
 * `photo` moved into the frame of `frame`, with a maximal cover crop for the new frame centred on the
 * centre of the photo's current crop (clamped inside the image). The crop uses the image rotation of
 * the photo.
 */
function inFrameOf(photo: FramedPhoto, frame: PhotoProps): PhotoProps {
  const { cxMm, cyMm, widthMm, heightMm, rotationDeg, z } = frame;
  return {
    ...photo.props,
    cxMm,
    cyMm,
    widthMm,
    heightMm,
    rotationDeg,
    z,
    crop: coverCrop(
      imageAspect(photo.image.widthPx, photo.image.heightPx),
      widthMm / heightMm,
      centreOf(photo.props.crop),
      imageOrientation(photo.props).rotationDeg,
    ),
  };
}

/** Centre of a crop in normalized image coordinates. */
function centreOf(crop: NormalizedRect): { x: number; y: number } {
  return { x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 };
}
