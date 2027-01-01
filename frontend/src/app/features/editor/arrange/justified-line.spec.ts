import {
  expectRect,
  expectUndistorted,
  expectValidFrames,
  frameOf,
  photosOfAspects,
  rectOf,
} from '../../../../testing/arrangement';
import { justifiedLineFrames } from './justified-line';

const RECT = { x: 10, y: 20, width: 220, height: 40 };

describe('justifiedLineFrames', () => {
  it('divides a row by the image aspects', () => {
    const photos = photosOfAspects(1, 2);

    const frames = justifiedLineFrames({ rect: RECT, direction: 'row' }, photos, 10, 3);

    // 220 - 10 = 210 mm, divided 1 : 2.
    expectRect(rectOf(frameOf(frames, 1)), 10, 20, 70, 40);
    expectRect(rectOf(frameOf(frames, 2)), 90, 20, 140, 40);
    expect(frameOf(frames, 1).z).toBe(3);
    expect(frameOf(frames, 2).z).toBe(4);
    expectUndistorted(frames, photos);
  });

  it('divides a column by the image heights at the same width', () => {
    const column = { x: 10, y: 20, width: 40, height: 220 };

    const frames = justifiedLineFrames(
      { rect: column, direction: 'column' },
      photosOfAspects(1, 2),
      10,
      0,
    );

    // At the same width, the image 2:1 has half of the height of the square image.
    expectRect(rectOf(frameOf(frames, 1)), 10, 20, 40, 140);
    expectRect(rectOf(frameOf(frames, 2)), 10, 170, 40, 70);
  });

  it('fills the line with one photo', () => {
    const frames = justifiedLineFrames(
      { rect: RECT, direction: 'row' },
      photosOfAspects(0.5),
      10,
      0,
    );

    expectRect(rectOf(frameOf(frames, 1)), 10, 20, 220, 40);
  });

  it('gives the smallest frame size if the gaps are longer than the line', () => {
    const frames = justifiedLineFrames(
      { rect: RECT, direction: 'row' },
      photosOfAspects(1, 2, 1),
      150,
      0,
    );

    expectValidFrames(frames);
    expect([...frames.values()].map(({ widthMm }) => widthMm)).toEqual([1, 1, 1]);
  });
});
