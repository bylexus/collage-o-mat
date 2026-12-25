// Types shared by the arrangement strategies. Re-exported by `arrange.ts` (the public entry point).
import type { CenterSettings } from '../../../core/models/collage';
import type { PhotoProps } from '../../../core/models/photo';
import type { Line } from './justified-line';

/** What the algorithms need to know about a photo. */
export interface ArrangePhoto {
  id: number;
  widthPx: number;
  heightPx: number;
}

/** Result of an arrangement: new props per photo id (every input photo gets an entry). */
export type FrameMap = Map<number, PhotoProps>;

/**
 * An area beside the centre photo of the center mode with the photos it must hold (at least one).
 * `direction` is the direction of justified lines in the area (top/bottom: rows, left/right: columns).
 */
export interface CenterArea extends Line {
  /** Lane of the area; the left and the right area are both `middle`. */
  lane: 'top' | 'middle' | 'bottom';
  photos: readonly ArrangePhoto[];
}

/**
 * A layout of the center mode: areas (in the order top, left, right, bottom) + settings + a random
 * source (values in [0, 1); use it only if `center.randomOrder` is on) → a frame for each photo of
 * the areas, with z counting up from 0. A layout can move photos between the areas, but keeps the
 * photo count of each area. `gap` is the valid gap (mm, at least 0).
 */
export type CenterLayoutStrategy = (
  areas: readonly CenterArea[],
  gap: number,
  center: CenterSettings,
  random: () => number,
) => FrameMap;
