// Input model of the collage renderer. Pure types and helpers: no Angular, no Konva.
import type {
  BackgroundSettings,
  BorderSettings,
  ElementFillSettings,
  HelperLine,
  PageSize,
} from '../../../core/models/collage';
import { imageOrientation, isPlaced, photoFileUrl } from '../../../core/models/photo';
import type {
  ImageOrientation,
  NormalizedRect,
  Photo,
  PhotoProps,
} from '../../../core/models/photo';
import type { Shadow } from '../../../core/models/shadow';
import type { CollageShape, ShapeProps } from '../../../core/models/shape';
import type { CollageText, TextProps } from '../../../core/models/text';
import { hasImageFill } from '../fill';
import type { EditorSelection } from '../selection';
import { finiteOr } from '../geometry/numbers';
import type { SnapTargets } from '../geometry/snap-grid';
import { normalizeRotationDeg } from '../geometry/transform';
import type { FrameBox, ImageSize } from '../geometry/transform';

/** A placed photo as the renderer needs it. */
export interface ScenePhoto {
  id: number;
  /** URL of the image file. */
  url: string;
  /** Pixel size of the source image (for cover crops). */
  image: ImageSize;
  props: PhotoProps;
}

/** An overlay text as the renderer needs it. */
export interface SceneText {
  id: string;
  props: TextProps;
  /**
   * Photo and file URL of the image fill; set only when the type is `image` and the photo exists.
   */
  imageFile?: { photoId: number; url: string };
}

/** A geometric shape as the renderer needs it. */
export interface SceneShape {
  id: string;
  props: ShapeProps;
  /** Photo and file URL of the image fill, as `SceneText.imageFile`. */
  imageFile?: { photoId: number; url: string };
}

/** The page background as the renderer needs it. */
export interface SceneBackground extends BackgroundSettings {
  /**
   * File URL and pixel size of the background photo; set only when the type is `image` and the
   * photo exists. (Not named `image`: that is `BackgroundSettings.image`.)
   */
  imageFile?: { url: string; image: ImageSize };
}

/** Everything the renderer draws. World units are mm, page origin top-left. */
export interface Scene {
  page: PageSize;
  background: SceneBackground;
  defaultBorder: BorderSettings;
  /** Shadow of the photos without an own shadow. */
  defaultShadow: Shadow;
  /** Only placed photos; drawn in `props.z` order. */
  photos: readonly ScenePhoto[];
  /** Overlay texts; photos, texts and shapes are drawn together in `props.z` order. */
  texts: readonly SceneText[];
  shapes: readonly SceneShape[];
  selection: EditorSelection;
  /**
   * Snap grid and helper lines for moving and resizing elements by hand; `null` = free (both off or
   * no lines, or a static scene).
   */
  snapTargets: SnapTargets | null;
  /**
   * Helper lines snap photos with the edges and the centre of the photo area (inside the border),
   * not of the frame. The snap grid always uses the frame. False for a static scene.
   */
  snapToPhoto: boolean;
  /** Helper lines to draw; empty when they are switched off (or for a static scene). */
  helperLines: readonly HelperLine[];
}

/** The placed photos of a collage as scene photos (not placed photos are skipped). */
export function scenePhotos(photos: readonly Photo[], collageId: number): ScenePhoto[] {
  return photos.flatMap((photo): ScenePhoto[] =>
    isPlaced(photo.props)
      ? [
          {
            id: photo.id,
            url: photoFileUrl(collageId, photo.id),
            image: { widthPx: photo.widthPx, heightPx: photo.heightPx },
            props: photo.props,
          },
        ]
      : [],
  );
}

/**
 * The background settings as scene background: with type `image` and a bg photo that is in
 * `photos` (placed or not), `imageFile` is the file URL and pixel size of that photo.
 */
export function sceneBackground(
  background: BackgroundSettings,
  photos: readonly Photo[],
  collageId: number,
): SceneBackground {
  const photoId = background.image.photoId;
  const photo =
    background.type === 'image' && photoId !== null
      ? photos.find((candidate) => candidate.id === photoId)
      : undefined;
  if (!photo) {
    return background;
  }
  return {
    ...background,
    imageFile: {
      url: photoFileUrl(collageId, photo.id),
      image: { widthPx: photo.widthPx, heightPx: photo.heightPx },
    },
  };
}

/**
 * The texts as scene texts: with an image fill whose photo is in `photos` (placed or not),
 * `imageFile` is that photo and its file URL.
 */
export function sceneTexts(
  texts: readonly CollageText[],
  photos: readonly Photo[],
  collageId: number,
): SceneText[] {
  return texts.map(({ id, props }) => ({ id, props, ...fillImage(props, photos, collageId) }));
}

/** The shapes as scene shapes, with `imageFile` as in `sceneTexts`. */
export function sceneShapes(
  shapes: readonly CollageShape[],
  photos: readonly Photo[],
  collageId: number,
): SceneShape[] {
  return shapes.map(({ id, props }) => ({ id, props, ...fillImage(props, photos, collageId) }));
}

/** The `imageFile` of an element with the fill, if the type is `image` and the photo exists. */
function fillImage(
  fill: ElementFillSettings,
  photos: readonly Photo[],
  collageId: number,
): Pick<SceneText, 'imageFile'> {
  const photoId = hasImageFill(fill) ? fill.imageFill.photoId : null;
  if (photoId === null || !photos.some((photo) => photo.id === photoId)) {
    return {};
  }
  return { imageFile: { photoId, url: photoFileUrl(collageId, photoId) } };
}

/** A photo, text or shape of the scene (all share one z scale). */
export type SceneElement =
  | { kind: 'photo'; photo: ScenePhoto }
  | { kind: 'text'; text: SceneText }
  | { kind: 'shape'; shape: SceneShape };

/**
 * All photos, texts and shapes in drawing order: ascending `props.z` (back to front). Equal z keeps
 * the input order: photos, then shapes, then texts.
 */
export function elementsByZ(scene: Pick<Scene, 'photos' | 'texts' | 'shapes'>): SceneElement[] {
  const elements: { z: number; element: SceneElement }[] = [
    ...scene.photos.map((photo) => ({
      z: photo.props.z,
      element: { kind: 'photo', photo } as const,
    })),
    ...scene.shapes.map((shape) => ({
      z: shape.props.z,
      element: { kind: 'shape', shape } as const,
    })),
    ...scene.texts.map((text) => ({ z: text.props.z, element: { kind: 'text', text } as const })),
  ];
  return elements.sort((a, b) => a.z - b.z).map(({ element }) => element);
}

/**
 * True if both props have the same frame (centre, size, rotation), crop and image orientation; z, border and
 * shadow are ignored.
 */
export function sameGeometry(a: PhotoProps, b: PhotoProps): boolean {
  return (
    a.cxMm === b.cxMm &&
    a.cyMm === b.cyMm &&
    a.widthMm === b.widthMm &&
    a.heightMm === b.heightMm &&
    a.rotationDeg === b.rotationDeg &&
    sameCrop(a.crop, b.crop) &&
    sameOrientation(imageOrientation(a), imageOrientation(b))
  );
}

/** True if both orientations have the same rotation and mirror. */
export function sameOrientation(a: ImageOrientation, b: ImageOrientation): boolean {
  return a.rotationDeg === b.rotationDeg && a.mirrored === b.mirrored;
}

/** True if both crops are the same rectangle. */
export function sameCrop(a: NormalizedRect, b: NormalizedRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** True if both values hold the same data (plain objects, arrays and simple values). */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) =>
    sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

/**
 * True if the scenes differ at most in the props of single elements, in the selection, the helper
 * lines and the snap settings: same page, background, defaults, image files, and the same elements in
 * the same stacking order.
 */
export function sameSceneStructure(a: Scene, b: Scene): boolean {
  return (
    sameData(a.page, b.page) &&
    sameData(a.background, b.background) &&
    sameData(a.defaultBorder, b.defaultBorder) &&
    sameData(a.defaultShadow, b.defaultShadow) &&
    sameData(elementsByZ(a).map(elementSource), elementsByZ(b).map(elementSource))
  );
}

/** Kind, id and image file of an element: all except its props. */
function elementSource(element: SceneElement): unknown[] {
  switch (element.kind) {
    case 'photo':
      return [element.kind, element.photo.id, element.photo.url, element.photo.image];
    case 'text':
      return [element.kind, element.text.id, element.text.imageFile];
    case 'shape':
      return [element.kind, element.shape.id, element.shape.imageFile];
  }
}

/** Smallest text box width (mm) the canvas allows. */
export const MIN_TEXT_WIDTH_MM = 5;

/** Centre, width and rotation of a text box as the canvas changes them; the height follows from the text. */
export interface TextBox {
  cxMm: number;
  cyMm: number;
  widthMm: number;
  rotationDeg: number;
}

/**
 * Props of a text after a move, rotation or width change on the canvas: the box values replace
 * the ones of `props` (non-finite values keep the old ones), the width is at least
 * `MIN_TEXT_WIDTH_MM` and the rotation is normalized.
 */
export function applyTextBox(props: TextProps, box: TextBox): TextProps {
  return {
    ...props,
    cxMm: finiteOr(box.cxMm, props.cxMm),
    cyMm: finiteOr(box.cyMm, props.cyMm),
    widthMm: Math.max(MIN_TEXT_WIDTH_MM, finiteOr(box.widthMm, props.widthMm)),
    rotationDeg: normalizeRotationDeg(finiteOr(box.rotationDeg, props.rotationDeg)),
  };
}

/** True if both props have the same box (centre, width, rotation); all other props are ignored. */
export function sameTextBox(a: TextProps, b: TextProps): boolean {
  return (
    a.cxMm === b.cxMm &&
    a.cyMm === b.cyMm &&
    a.widthMm === b.widthMm &&
    a.rotationDeg === b.rotationDeg
  );
}

/** Smallest box side (mm) of a shape on the canvas. */
export const MIN_SHAPE_SIZE_MM = 5;

/**
 * Props of a shape after a move, rotation or resize on the canvas: the box values replace the ones
 * of `props` (non-finite values keep the old ones), the sides are at least `MIN_SHAPE_SIZE_MM` and
 * the rotation is normalized.
 */
export function applyShapeBox(props: ShapeProps, box: FrameBox): ShapeProps {
  return {
    ...props,
    cxMm: finiteOr(box.cxMm, props.cxMm),
    cyMm: finiteOr(box.cyMm, props.cyMm),
    widthMm: Math.max(MIN_SHAPE_SIZE_MM, finiteOr(box.widthMm, props.widthMm)),
    heightMm: Math.max(MIN_SHAPE_SIZE_MM, finiteOr(box.heightMm, props.heightMm)),
    rotationDeg: normalizeRotationDeg(finiteOr(box.rotationDeg, props.rotationDeg)),
  };
}

/** True if both props have the same box (centre, size, rotation); all other props are ignored. */
export function sameShapeBox(a: ShapeProps, b: ShapeProps): boolean {
  return (
    a.cxMm === b.cxMm &&
    a.cyMm === b.cyMm &&
    a.widthMm === b.widthMm &&
    a.heightMm === b.heightMm &&
    a.rotationDeg === b.rotationDeg
  );
}
