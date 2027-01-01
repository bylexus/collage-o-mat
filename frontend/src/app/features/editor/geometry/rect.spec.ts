import { contentRect, pageRect, rectArea, rectBottom, rectRight } from './rect';

const PAGE = { widthMm: 200, heightMm: 100 };

describe('pageRect', () => {
  it('is the page at the origin; invalid sizes are 0', () => {
    expect(pageRect(PAGE)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
    expect(pageRect({ widthMm: NaN, heightMm: -5 })).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe('contentRect', () => {
  it('takes the margin from all sides', () => {
    expect(contentRect(PAGE, 10)).toEqual({ x: 10, y: 10, width: 180, height: 80 });
  });

  it('has a side of 0 in the middle for a margin that is too large', () => {
    expect(contentRect(PAGE, 60)).toEqual({ x: 60, y: 50, width: 80, height: 0 });
    expect(contentRect(PAGE, 500)).toEqual({ x: 100, y: 50, width: 0, height: 0 });
  });

  it.each([-10, NaN, Infinity])('ignores the invalid margin %d', (margin) => {
    expect(contentRect(PAGE, margin)).toEqual(pageRect(PAGE));
  });
});

describe('edges and area', () => {
  it('calculates them from position and size', () => {
    const rect = { x: 10, y: 20, width: 30, height: 5 };

    expect([rectRight(rect), rectBottom(rect), rectArea(rect)]).toEqual([40, 25, 150]);
  });
});
