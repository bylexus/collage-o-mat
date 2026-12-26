// Undo/redo snapshots of the editable layout of a collage. Pure functions: no Angular, no DOM.
import type { CollageSettings } from '../../core/models/collage';
import { isPlaced, type Photo } from '../../core/models/photo';
import type { CollageText } from '../../core/models/text';

/** Props of one photo (placed or not placed yet). */
type PhotoPropsValue = Photo['props'];

/**
 * The editable layout at one point in time: collage settings, the props of each photo by id and
 * all overlay texts. Shares the settings, props and text objects with the editor state, so these
 * objects must never be changed in place (the editor always replaces them with new objects).
 */
export interface LayoutSnapshot {
  readonly settings: CollageSettings;
  readonly props: ReadonlyMap<number, PhotoPropsValue>;
  readonly texts: readonly CollageText[];
}

/** Layout to show after an undo/redo (see `restoreSnapshot`). */
export interface RestoredLayout {
  readonly settings: CollageSettings;
  readonly photos: readonly Photo[];
  readonly texts: readonly CollageText[];
}

/** Snapshot of the current settings, photo props and texts. */
export function takeSnapshot(
  settings: CollageSettings,
  photos: readonly Photo[],
  texts: readonly CollageText[],
): LayoutSnapshot {
  return { settings, props: new Map(photos.map((photo) => [photo.id, photo.props])), texts };
}

/**
 * Applies a snapshot to the current photos:
 * - the settings of the snapshot; a centre photo that was deleted since becomes `null`;
 * - the props of the snapshot for each current photo that is in it; photos deleted since are
 *   skipped (not restored), photos not in the snapshot (imported later) are not on the canvas;
 * - the full text list of the snapshot (texts live only in the layout, so added and deleted
 *   texts are undone too); a fill photo of a text that was deleted since becomes `null`.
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
  };
}

/**
 * The texts without references to photos that are not in `photos`: the photo of such an image fill
 * becomes `null`. Unchanged texts keep their object; returns `texts` itself if all are unchanged.
 */
export function withoutMissingFillPhotos(
  texts: readonly CollageText[],
  photos: readonly Photo[],
): readonly CollageText[] {
  const ids = new Set(photos.map((photo) => photo.id));
  const result = texts.map((text) => {
    const { imageFill } = text.props;
    if (imageFill.photoId === null || ids.has(imageFill.photoId)) {
      return text;
    }
    return { ...text, props: { ...text.props, imageFill: { ...imageFill, photoId: null } } };
  });
  return result.some((text, index) => text !== texts[index]) ? result : texts;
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
