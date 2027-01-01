import {
  expectOneFramePerPhoto,
  expectRect,
  expectTiled,
  expectUndistorted,
  expectValidFrames,
  frameOf,
  mixedPhotos,
  rectOf,
  rectsOf,
} from '../../../../testing/arrangement';
import { GridSettings } from '../../../core/models/collage';
import { arrangeGrid } from './grid';

const PAGE = { widthMm: 200, heightMm: 100 };

function grid(overrides: Partial<GridSettings> = {}): GridSettings {
  return { rows: null, cols: null, gapMm: 0, marginMm: 0, randomOrder: false, ...overrides };
}

/** Rows and columns of an arrangement without surplus photos. */
function dimensions(count: number, settings: GridSettings, page = PAGE) {
  const rects = rectsOf(arrangeGrid(mixedPhotos(count), page, settings));
  const different = (values: number[]) => new Set(values.map((value) => value.toFixed(6))).size;
  return { rows: different(rects.map(({ y }) => y)), cols: different(rects.map(({ x }) => x)) };
}

describe('arrangeGrid', () => {
  it('gives no frames without photos', () => {
    expect(arrangeGrid([], PAGE, grid()).size).toBe(0);
  });

  it('fills the content area with one photo', () => {
    const frames = arrangeGrid(mixedPhotos(1), PAGE, grid({ marginMm: 10, gapMm: 5 }));

    expectRect(rectOf(frameOf(frames, 1)), 10, 10, 180, 80);
  });

  it('places the photos row by row with margin and gap', () => {
    const photos = mixedPhotos(6);

    const frames = arrangeGrid(photos, PAGE, grid({ rows: 2, cols: 3, gapMm: 6, marginMm: 10 }));

    // Cells: (200 - 2 × 10 - 2 × 6) / 3 = 56 mm and (100 - 2 × 10 - 6) / 2 = 37 mm.
    expectRect(rectOf(frameOf(frames, 1)), 10, 10, 56, 37);
    expectRect(rectOf(frameOf(frames, 3)), 134, 10, 56, 37);
    expectRect(rectOf(frameOf(frames, 5)), 72, 53, 56, 37);
    expect([1, 2, 3, 4, 5, 6].map((id) => frameOf(frames, id).z)).toEqual([0, 1, 2, 3, 4, 5]);
    expectOneFramePerPhoto(frames, photos);
    expectTiled(rectsOf(frames), { x: 10, y: 10, width: 180, height: 80 }, 6);
    expectUndistorted(frames, photos);
  });

  it('calculates the columns from the page aspect', () => {
    // ceil(sqrt(8 × 2)) = 4 columns.
    expect(dimensions(8, grid())).toEqual({ rows: 2, cols: 4 });
    // ceil(sqrt(8 × 0.5)) = 2 columns.
    expect(dimensions(8, grid(), { widthMm: 100, heightMm: 200 })).toEqual({ rows: 4, cols: 2 });
  });

  it('has never more columns than photos', () => {
    expect(dimensions(2, grid(), { widthMm: 1000, heightMm: 100 })).toEqual({ rows: 1, cols: 2 });
  });

  it('calculates the missing one of rows and columns', () => {
    expect(dimensions(7, grid({ cols: 3 }))).toEqual({ rows: 3, cols: 3 });
    expect(dimensions(7, grid({ rows: 2 }))).toEqual({ rows: 2, cols: 4 });
  });

  it('rounds fixed counts down, to at least 1', () => {
    expect(dimensions(6, grid({ cols: 3.9 }))).toEqual({ rows: 2, cols: 3 });
    expect(dimensions(3, grid({ cols: 0 }))).toEqual({ rows: 3, cols: 1 });
    expect(dimensions(8, grid({ cols: NaN }))).toEqual({ rows: 2, cols: 4 });
  });

  it('keeps empty cells empty', () => {
    const frames = arrangeGrid(mixedPhotos(2), PAGE, grid({ rows: 2, cols: 2 }));

    expectRect(rectOf(frameOf(frames, 1)), 0, 0, 100, 50);
    expectRect(rectOf(frameOf(frames, 2)), 100, 0, 100, 50);
  });

  it('places the surplus photos beside the page', () => {
    const photos = mixedPhotos(4);

    const frames = arrangeGrid(photos, PAGE, grid({ rows: 1, cols: 2 }));

    expectOneFramePerPhoto(frames, photos);
    expectRect(rectOf(frameOf(frames, 3)), 210, 0, 50, 75);
    expectRect(rectOf(frameOf(frames, 4)), 210, 10, 50, 50);
    expect(frameOf(frames, 3).z).toBe(2);
    expect(frameOf(frames, 4).z).toBe(3);
  });

  it.each([
    { name: 'margin larger than the page', page: PAGE, settings: grid({ marginMm: 500 }) },
    { name: 'gaps larger than the page', page: PAGE, settings: grid({ gapMm: 500 }) },
    { name: 'page without a size', page: { widthMm: 0, heightMm: NaN }, settings: grid() },
  ])('gives valid frames: $name', ({ page, settings }) => {
    const photos = mixedPhotos(5);

    const frames = arrangeGrid(photos, page, settings);

    expectOneFramePerPhoto(frames, photos);
    expectValidFrames(frames);
  });

  it('counts an invalid margin and gap as 0', () => {
    const frames = arrangeGrid(mixedPhotos(2), PAGE, grid({ marginMm: -5, gapMm: NaN }));

    expectTiled(rectsOf(frames), { x: 0, y: 0, width: 200, height: 100 }, 0);
  });
});
