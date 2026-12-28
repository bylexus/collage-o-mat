// Undo/redo snapshots of the editable layout of a collage. Pure functions: no Angular, no DOM.
import type { CollageSettings } from '../../core/models/collage';
import type { ElementFillSettings } from '../../core/models/collage';
import { isPlaced, type Photo } from '../../core/models/photo';
import type { CollageShape } from '../../core/models/shape';
import type { CollageText } from '../../core/models/text';

/** Props of one photo (placed or not placed yet). */
type PhotoPropsValue = Photo['props'];

/**
 * The editable layout at one point in time: collage settings, the props of each photo by id, all
 * overlay texts and all shapes. Shares these objects with the editor state, so these
 * objects must never be changed in place (the editor always replaces them with new objects).
 */
export interface LayoutSnapshot {
  readonly settings: CollageSettings;
  readonly props: ReadonlyMap<number, PhotoPropsValue>;
  readonly texts: readonly CollageText[];
  readonly shapes: readonly CollageShape[];
}

/** Layout to show after an undo/redo (see `restoreSnapshot`). */
export interface RestoredLayout {
  readonly settings: CollageSettings;
  readonly photos: readonly Photo[];
  readonly texts: readonly CollageText[];
  readonly shapes: readonly CollageShape[];
}

/** Snapshot of the current settings, photo props, texts and shapes. */
export function takeSnapshot(
  settings: CollageSettings,
  photos: readonly Photo[],
  texts: readonly CollageText[],
  shapes: readonly CollageShape[],
): LayoutSnapshot {
  const props = new Map(photos.map((photo) => [photo.id, photo.props]));
  return { settings, props, texts, shapes };
}

/**
 * Applies a snapshot to the current photos:
 * - the settings of the snapshot; a centre photo that was deleted since becomes `null`;
 * - the props of the snapshot for each current photo that is in it; photos deleted since are
 *   skipped (not restored), photos not in the snapshot (imported later) are not on the canvas;
 * - the full text and shape lists of the snapshot (they live only in the layout, so added and
 *   deleted ones are undone too); a fill photo that was deleted since becomes `null`.
 *
 * Photos whose props do not change keep their object; the photo order stays.
 */
export function restoreSnapshot(
  snapshot: LayoutSnapshot,
  photos: readonly Photo[],
): RestoredLayout {
  return {
    settings: withoutDeletedCentrePhoto(snapshot.settings, photos),
    photos: photos.map((photo) => {
      const props = snapshot.props.get(photo.id);
      if (props === undefined) {
        return isPlaced(photo.props) ? { ...photo, props: {} } : photo;
      }
      return props === photo.props ? photo : { ...photo, props };
    }),
    texts: withoutMissingFillPhotos(snapshot.texts, photos),
    shapes: withoutMissingFillPhotos(snapshot.shapes, photos),
  };
}

/**
 * The elements (texts or shapes) without references to photos that are not in `photos`: the photo
 * of such an image fill becomes `null`. Unchanged elements keep their object; returns `elements`
 * itself if all are unchanged.
 */
export function withoutMissingFillPhotos<T extends { props: ElementFillSettings }>(
  elements: readonly T[],
  photos: readonly Photo[],
): readonly T[] {
  const ids = new Set(photos.map((photo) => photo.id));
  const result = elements.map((element) => {
    const { imageFill } = element.props;
    if (imageFill.photoId === null || ids.has(imageFill.photoId)) {
      return element;
    }
    return { ...element, props: { ...element.props, imageFill: { ...imageFill, photoId: null } } };
  });
  return result.some((element, index) => element !== elements[index]) ? result : elements;
}

function withoutDeletedCentrePhoto(
  settings: CollageSettings,
  photos: readonly Photo[],
): CollageSettings {
  const centerPhotoId = settings.center.centerPhotoId;
  if (centerPhotoId === null || photos.some((photo) => photo.id === centerPhotoId)) {
    return settings;
  }
  return { ...settings, center: { ...settings.center, centerPhotoId: null } };
}
