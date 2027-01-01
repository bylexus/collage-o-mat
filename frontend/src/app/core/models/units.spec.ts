import { mmToPx, ptToMm, pxToMm } from './units';

describe('length units', () => {
  it('converts one inch', () => {
    expect(mmToPx(25.4, 300)).toBeCloseTo(300, 9);
    expect(pxToMm(300, 300)).toBeCloseTo(25.4, 9);
    expect(ptToMm(72)).toBeCloseTo(25.4, 9);
  });

  it('keeps 0 and negative lengths', () => {
    expect(mmToPx(0, 300)).toBe(0);
    expect(mmToPx(-12.7, 72)).toBeCloseTo(-36, 9);
  });

  it('gives the same pixels after a conversion to mm and back', () => {
    for (const dpi of [72, 96, 150, 300, 1200]) {
      for (const px of [1, 7, 333, 14_031]) {
        expect(mmToPx(pxToMm(px, dpi), dpi)).toBeCloseTo(px, 6);
      }
    }
  });
});
