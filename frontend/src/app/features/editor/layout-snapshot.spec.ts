import {
  collageShape,
  collageText,
  photoProps,
  placedPhoto,
  stashPhoto,
} from '../../../testing/builders';
import { deepFreeze } from '../../../testing/helpers';
import {
  CollageSettings,
  defaultCollageSettings,
  defaultImageFill,
} from '../../core/models/collage';
import { restoreSnapshot, takeSnapshot, withoutMissingFillPhotos } from './layout-snapshot';

function settingsWith(centerPhotoId: number | null, backgroundId: number | null): CollageSettings {
  const settings = defaultCollageSettings();
  settings.center.centerPhotoId = centerPhotoId;
  settings.background.type = 'image';
  settings.background.image.photoId = backgroundId;
  return settings;
}

const fill = (photoId: number | null) => ({
  fillType: 'image' as const,
  imageFill: { ...defaultImageFill(), photoId, zoom: 3, opacityPercent: 50 },
});

describe('restoreSnapshot', () => {
  it('restores settings, photo props, texts and shapes', () => {
    const settings = settingsWith(1, 2);
    const before = [placedPhoto(1, { cxMm: 10 }), placedPhoto(2, { cxMm: 20 }), stashPhoto(3)];
    const texts = [collageText('t1', fill(3))];
    const shapes = [collageShape('s1', fill(1))];
    const snapshot = deepFreeze(takeSnapshot(settings, before, texts, shapes));
    const now = deepFreeze([placedPhoto(1, { cxMm: 99 }), stashPhoto(2), placedPhoto(3)]);

    expect(restoreSnapshot(snapshot, now)).toEqual({ settings, photos: before, texts, shapes });
  });

  it('does not restore a photo that was deleted since', () => {
    const snapshot = takeSnapshot(
      settingsWith(null, null),
      [placedPhoto(1), placedPhoto(2)],
      [],
      [],
    );

    expect(restoreSnapshot(snapshot, [stashPhoto(2)]).photos).toEqual([placedPhoto(2)]);
  });

  it('takes a photo that was imported later off the canvas', () => {
    const snapshot = takeSnapshot(settingsWith(null, null), [placedPhoto(1)], [], []);
    const now = [placedPhoto(1), placedPhoto(8), stashPhoto(9)];

    expect(restoreSnapshot(snapshot, now).photos).toEqual([
      placedPhoto(1),
      stashPhoto(8),
      stashPhoto(9),
    ]);
  });

  it('keeps the order of the current photos and the objects that do not change', () => {
    const props = photoProps();
    const same = stashPhoto(2, { props });
    const snapshot = takeSnapshot(settingsWith(null, null), [stashPhoto(1), same], [], []);

    const { photos } = restoreSnapshot(snapshot, [same, placedPhoto(1)]);

    expect(photos.map((photo) => photo.id)).toEqual([2, 1]);
    expect(photos[0]).toBe(same);
  });

  it('resets a centre photo that was deleted since, and nothing else in the settings', () => {
    const snapshot = deepFreeze(
      takeSnapshot(settingsWith(1, 2), [placedPhoto(1), placedPhoto(2)], [], []),
    );

    expect(restoreSnapshot(snapshot, [placedPhoto(2)]).settings).toEqual(settingsWith(null, 2));
  });

  it('resets the fill photos that were deleted since; the other fill values stay', () => {
    const snapshot = deepFreeze(
      takeSnapshot(
        settingsWith(null, null),
        [placedPhoto(1), placedPhoto(2)],
        [collageText('t1', fill(1)), collageText('t2', fill(2))],
        [collageShape('s1', fill(1)), collageShape('s2', fill(null))],
      ),
    );

    const { texts, shapes } = restoreSnapshot(snapshot, [placedPhoto(2)]);

    expect(texts).toEqual([collageText('t1', fill(null)), collageText('t2', fill(2))]);
    expect(shapes).toEqual([collageShape('s1', fill(null)), collageShape('s2', fill(null))]);
  });
});

describe('withoutMissingFillPhotos', () => {
  it('gives the same list if no photo is missing', () => {
    const texts = [collageText('t1', fill(1)), collageText('t2')];

    expect(withoutMissingFillPhotos(texts, [stashPhoto(1)])).toBe(texts);
  });

  it('also resets the photo of a fill that is not in use', () => {
    const text = collageText('t1', { ...fill(1), fillType: 'color' });

    expect(withoutMissingFillPhotos([text], [])).toEqual([
      collageText('t1', { ...fill(null), fillType: 'color' }),
    ]);
  });
});
