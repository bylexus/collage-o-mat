import { photoProps, placedPhoto, stashPhoto } from '../../../testing/builders';
import { deepFreeze } from '../../../testing/helpers';
import { BorderSettings, defaultCollageSettings } from '../../core/models/collage';
import { Photo } from '../../core/models/photo';
import { effectiveBorder, hasBorderOverride, normalizePhotoBorder } from './photo-border';

const collageBorder = (): BorderSettings => defaultCollageSettings().defaultBorder;
const ownBorder = (): BorderSettings => ({
  ...collageBorder(),
  type: 'corners',
  corners: { color: '#123456', sizeMode: 'fixed', sizeMm: 7, sizePercent: 9 },
});

/** A photo whose stored border can be anything. */
function photoWith(border: unknown): Photo {
  return deepFreeze(placedPhoto(1, { border: border as BorderSettings }));
}

describe('normalizePhotoBorder', () => {
  it('keeps a complete border', () => {
    const photo = photoWith(ownBorder());

    expect(normalizePhotoBorder(photo)).toEqual(photo);
  });

  it('completes an older border with the defaults', () => {
    const photo = normalizePhotoBorder(photoWith({ type: 'color', color: { widthMm: 6 } }));

    expect(photo).toEqual(
      placedPhoto(1, {
        border: {
          ...collageBorder(),
          type: 'color',
          color: { ...collageBorder().color, widthMm: 6 },
        },
      }),
    );
  });

  it.each([
    ['the old format', { widthMm: 3, color: '#ffffff' }],
    ['an unknown type', { type: 'wood' }],
    ['a list', [1]],
    ['a text', 'color'],
  ])('gives %s the border of the collage', (_name, border) => {
    expect(normalizePhotoBorder(photoWith(border))).toEqual(placedPhoto(1, { border: null }));
  });

  it('does not change a photo without an own border or without a frame', () => {
    const photos = [placedPhoto(1), placedPhoto(2, { border: null }), stashPhoto(3)];

    for (const photo of photos) {
      expect(normalizePhotoBorder(deepFreeze(photo))).toEqual(photo);
    }
  });
});

describe('own border of a photo', () => {
  it('wins over the border of the collage, also with the type "none"', () => {
    const none = { ...collageBorder(), type: 'none' as const };

    for (const border of [ownBorder(), none]) {
      const props = photoProps({ border });
      expect(effectiveBorder(props, collageBorder())).toEqual(border);
      expect(hasBorderOverride(props)).toBe(true);
    }
  });

  it.each([undefined, null])('is not there for %s', (border) => {
    const props = photoProps({ border });

    expect(effectiveBorder(props, ownBorder())).toEqual(ownBorder());
    expect(hasBorderOverride(props)).toBe(false);
  });
});
