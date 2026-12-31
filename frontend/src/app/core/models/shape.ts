/** Geometric shape DTOs of a collage (table `collage_shapes`, JSON `props`). */
import type { ElementFillSettings, FillSettings, RadiusSettings } from './collage';
import type { Shadow } from './shadow';

/**
 * Type of a shape and the values of that type; the contour follows from it (see
 * `features/editor/geometry/shape-contour.ts`).
 */
export type ShapeForm =
  | { kind: 'oval' }
  | { kind: 'polygon'; corners: number }
  | { kind: 'star'; spikes: number; depthPercent: number }
  | { kind: 'heart' };

export type ShapeKind = ShapeForm['kind'];

/** All shape types. */
export const SHAPE_KINDS: readonly ShapeKind[] = ['oval', 'polygon', 'star', 'heart'];

/** Limits and start values of the form values (`depthPercent`: inner radius of a star). */
export const SHAPE_FORM_LIMITS = {
  corners: { min: 3, max: 24, initial: 4 },
  spikes: { min: 3, max: 50, initial: 5 },
  depthPercent: { min: 5, max: 95, initial: 38 },
} as const;

/** Border inside the contour; its fill spans the box. */
export interface ShapeBorder extends FillSettings {
  enabled: boolean;
  widthMm: number;
}

/** The `props` JSON document of a shape. All lengths in mm, page origin top-left. */
export interface ShapeProps extends ElementFillSettings {
  form: ShapeForm;
  /** Corner radius of polygons and stars; not used by ovals and hearts. */
  radius: RadiusSettings;
  /** Box centre (rotation is around the centre). */
  cxMm: number;
  cyMm: number;
  widthMm: number;
  heightMm: number;
  rotationDeg: number;
  /** Stacking order, shared with photos and texts; higher is in front. */
  z: number;
  border: ShapeBorder;
  shadow: Shadow;
  /** Blur radius of what shows through a transparent fill or border; 0 = no blur. */
  backdropBlurMm: number;
}

/** Shape of a collage as returned by the API. The id is a UUID made by the frontend. */
export interface CollageShape {
  id: string;
  props: ShapeProps;
}
