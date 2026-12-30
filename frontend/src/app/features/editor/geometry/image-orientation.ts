// Rotation of a photo inside its frame. Pure functions: no Angular, no DOM, no Konva.
import type { ImageSize } from './transform';
import { normalizeRotationDeg } from './transform';

const QUARTER_TURN_DEG = 90;

/** A rotation as quarter turns (clockwise) plus the rest of -45..45 degrees. */
export interface SplitRotation {
  quarterTurns: number;
  fineDeg: number;
}

/** Splits a rotation into the nearest quarter turn and the rest (ambiguous at exactly ±45°). */
export function splitRotation(rotationDeg: number): SplitRotation {
  const quarterTurns = Math.round(rotationDeg / QUARTER_TURN_DEG);
  return { quarterTurns, fineDeg: rotationDeg - quarterTurns * QUARTER_TURN_DEG };
}

/** The rotation of quarter turns plus a rest, normalized to (-180, 180]. */
export function joinRotation({ quarterTurns, fineDeg }: SplitRotation): number {
  return normalizeRotationDeg(quarterTurns * QUARTER_TURN_DEG + fineDeg);
}

/** Image size as it looks in the frame: sides exchanged if the nearest quarter turn is 90° or 270°. */
export function turnedImageSize(image: ImageSize, rotationDeg: number): ImageSize {
  return splitRotation(rotationDeg).quarterTurns % 2 === 0
    ? { widthPx: image.widthPx, heightPx: image.heightPx }
    : { widthPx: image.heightPx, heightPx: image.widthPx };
}
