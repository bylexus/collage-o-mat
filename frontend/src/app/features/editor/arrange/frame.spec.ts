import { photosOfAspects } from '../../../../testing/arrangement';
import { coverFrame, fullFrame, photoAspect, rotatedFrame } from './frame';

const [landscape] = photosOfAspects(2);
const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };

describe('photoAspect', () => {
  it('is width / height', () => {
    expect(photoAspect({ id: 1, widthPx: 3000, heightPx: 2000 })).toBe(1.5);
  });

  it.each([
    [0, 100],
    [100, 0],
    [-5, 100],
    [NaN, 100],
  ])('gives a usable aspect for the invalid size %d × %d', (widthPx, heightPx) => {
    const aspect = photoAspect({ id: 1, widthPx, heightPx });

    expect(Number.isFinite(aspect) && aspect > 0).toBe(true);
  });
});

describe('coverFrame', () => {
  it('fills the rectangle with the centre of the image', () => {
    const frame = coverFrame(landscape, { x: 10, y: 20, width: 30, height: 30 }, 5);

    expect(frame).toMatchObject({ cxMm: 25, cyMm: 35, widthMm: 30, heightMm: 30, rotationDeg: 0 });
    expect(frame.z).toBe(5);
    // A square of an image of 2:1: half of its width.
    expect(frame.crop).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
  });

  it('keeps the centre if a side is below the smallest frame size', () => {
    const frame = coverFrame(landscape, { x: 10, y: 20, width: 0, height: 30 }, 0);

    expect(frame).toMatchObject({ cxMm: 10, cyMm: 35, widthMm: 1, heightMm: 30 });
  });
});

describe('fullFrame', () => {
  it('shows the whole image', () => {
    const frame = fullFrame({ x: 0, y: 0, width: 40, height: 20 }, 1);

    expect(frame).toMatchObject({ cxMm: 20, cyMm: 10, widthMm: 40, heightMm: 20, crop: FULL_CROP });
  });
});

describe('rotatedFrame', () => {
  it('rotates around the given centre', () => {
    const frame = rotatedFrame(landscape, { x: 50, y: 60 }, 40, 20, 12, 'full', 2);

    expect(frame).toMatchObject({ cxMm: 50, cyMm: 60, widthMm: 40, heightMm: 20, z: 2 });
    expect(frame.rotationDeg).toBe(12);
    expect(frame.crop).toEqual(FULL_CROP);
  });

  it('crops the centre of the image for another aspect', () => {
    const frame = rotatedFrame(landscape, { x: 50, y: 60 }, 20, 20, 12, 'cover', 2);

    expect(frame.crop).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
  });
});
