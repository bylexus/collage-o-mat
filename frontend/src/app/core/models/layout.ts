import type { CollageSettings } from './collage';
import type { PhotoProps, UnplacedProps } from './photo';
import type { CollageShape } from './shape';
import type { CollageText } from './text';

/** Body of `PUT /api/collages/{id}/layout`: the full editor layout, saved in one transaction. */
export interface SaveLayoutRequest {
  settings: CollageSettings;
  /** Props of the listed photos are replaced; photos not listed keep their props. */
  photos: { id: number; props: PhotoProps | UnplacedProps }[];
  /** All texts of the collage: listed texts are created or replaced, texts not listed are deleted. */
  texts: CollageText[];
  /** All shapes of the collage, handled like `texts`. */
  shapes: CollageShape[];
}
