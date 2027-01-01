import { expectCrop } from '../../../../testing/crops';
import { canMoveImageFill, imageFillCrop } from './image-fill';

describe('imageFillCrop', () => {
  const crop = (zoom: number, xPercent: number, yPercent: number) =>
    imageFillCrop({ zoom, xPercent, yPercent }, 1.5, 1);

  it.each([
    [0, 0],
    [50, 1 / 6],
    [100, 1 / 3],
    [-20, 0],
    [150, 1 / 3],
  ])('places the visible part at %d %% of the free space', (xPercent, x) => {
    // A square area shows 2/3 of the width of an image of 3:2.
    expectCrop(crop(1, xPercent, 50), x, 0, 2 / 3, 1);
  });

  it('shows a smaller part with a zoom, and can then move on both axes', () => {
    expectCrop(crop(2, 100, 0), 2 / 3, 0, 1 / 3, 0.5);
    expectCrop(crop(2, 0, 100), 0, 0.5, 1 / 3, 0.5);
  });

  it.each([
    [0.1, 1],
    [99, 5],
    [NaN, 1],
  ])('limits the zoom %d to %d', (zoom, used) => {
    expect(crop(zoom, 50, 50)).toEqual(crop(used, 50, 50));
  });
});

describe('canMoveImageFill', () => {
  it('is true per axis with free space', () => {
    expect(canMoveImageFill(1, 1.5, 1)).toEqual({ x: true, y: false });
    expect(canMoveImageFill(1, 1, 1.5)).toEqual({ x: false, y: true });
    expect(canMoveImageFill(1, 1.5, 1.5)).toEqual({ x: false, y: false });
    expect(canMoveImageFill(1.1, 1.5, 1.5)).toEqual({ x: true, y: true });
  });
});
