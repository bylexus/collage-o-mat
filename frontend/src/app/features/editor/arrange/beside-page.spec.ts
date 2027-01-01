import { photoProps } from '../../../../testing/builders';
import { expectRect, frameOf, photosOfAspects, rectOf } from '../../../../testing/arrangement';
import { addedPhotoWidth, nextBesidePageIndex, placeAt, placeBesidePage } from './beside-page';

const PAGE = { widthMm: 200, heightMm: 100 };
const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };

describe('addedPhotoWidth', () => {
  it.each([
    { widthMm: 200, width: 50 },
    { widthMm: 2, width: 1 },
    { widthMm: 0, width: 1 },
    { widthMm: NaN, width: 1 },
  ])('page width $widthMm mm: $width mm (a quarter, at least 1 mm)', ({ widthMm, width }) => {
    expect(addedPhotoWidth({ widthMm, heightMm: 100 })).toBe(width);
  });
});

describe('placeBesidePage', () => {
  it('makes a cascade 10 mm right of the page with the whole images', () => {
    const frames = placeBesidePage(photosOfAspects(2, 0.5), PAGE, 7);

    expectRect(rectOf(frameOf(frames, 1)), 210, 0, 50, 25);
    expectRect(rectOf(frameOf(frames, 2)), 210, 10, 50, 100);
    expect(frameOf(frames, 1)).toMatchObject({ z: 7, rotationDeg: 0, crop: FULL_CROP });
    expect(frameOf(frames, 2)).toMatchObject({ z: 8, rotationDeg: 0, crop: FULL_CROP });
  });

  it('starts at the given step of the cascade', () => {
    const frames = placeBesidePage(photosOfAspects(2), PAGE, 0, 3);

    expectRect(rectOf(frameOf(frames, 1)), 210, 30, 50, 25);
  });
});

describe('nextBesidePageIndex', () => {
  const cascade = [...placeBesidePage(photosOfAspects(2, 1, 0.5), PAGE, 0).values()];

  it('is 0 without photos beside the page', () => {
    expect(nextBesidePageIndex([], PAGE)).toBe(0);
    expect(nextBesidePageIndex([photoProps()], PAGE)).toBe(0);
  });

  it('continues after the lowest photo of the cascade, also if others are gone', () => {
    expect(nextBesidePageIndex(cascade, PAGE)).toBe(3);
    expect(nextBesidePageIndex([cascade[2]], PAGE)).toBe(3);
  });

  it('ignores photos that were moved or rotated', () => {
    const moved = [
      { ...cascade[2], cxMm: cascade[2].cxMm + 1 },
      { ...cascade[2], cyMm: cascade[2].cyMm + 1 },
      { ...cascade[2], rotationDeg: 5 },
    ];

    expect(nextBesidePageIndex([cascade[0], ...moved], PAGE)).toBe(1);
  });
});

describe('placeAt', () => {
  it('centres the photo on the point in the size of a photo beside the page', () => {
    const [photo] = photosOfAspects(2);

    const frame = placeAt(photo, PAGE, { x: 80, y: 60 }, 4);

    expect(frame).toMatchObject({ cxMm: 80, cyMm: 60, widthMm: 50, heightMm: 25, z: 4 });
    expect(frame.crop).toEqual(FULL_CROP);
  });
});
