import { expectRect } from '../../../testing/arrangement';
import { BorderSettings, defaultCollageSettings } from '../../core/models/collage';
import { borderLayout, coverPart, photoArea, sizeInFrameMm } from './border-geometry';

const FRAME = { x: 0, y: 0, width: 60, height: 40 };

/** Border with the collage defaults; `part` overrides the fields of single types. */
function border(
  type: BorderSettings['type'],
  overrides: {
    color?: Partial<BorderSettings['color']>;
    polaroid?: Partial<BorderSettings['polaroid']>;
    corners?: Partial<BorderSettings['corners']>;
    radius?: Partial<BorderSettings['radius']>;
  } = {},
): BorderSettings {
  const { defaultBorder } = defaultCollageSettings();
  return {
    type,
    color: { ...defaultBorder.color, ...overrides.color },
    polaroid: { ...defaultBorder.polaroid, ...overrides.polaroid },
    corners: { ...defaultBorder.corners, ...overrides.corners },
    radius: { ...defaultBorder.radius, ...overrides.radius },
  };
}

const fixedRadius = (sizeMm: number) => ({ sizeMode: 'fixed' as const, sizeMm });

describe('borderLayout', () => {
  it('fills the frame with the image without a border', () => {
    const layout = borderLayout(border('none', { radius: fixedRadius(5) }), 60, 40);

    expect(layout).toMatchObject({ fill: null, corners: null, cover: false, backdropBlurMm: 0 });
    expect(layout.inner).toEqual(FRAME);
    expect(layout.image).toEqual(FRAME);
    expect([layout.radiusMm, layout.innerRadiusMm]).toEqual([5, 5]);
  });

  describe('color', () => {
    it('lies on the edges of the image, that keeps its size', () => {
      const layout = borderLayout(border('color', { color: { widthMm: 3 } }), 60, 40);

      expect(layout.inner).toEqual({ x: 3, y: 3, width: 54, height: 34 });
      expect(layout.image).toEqual(FRAME);
      expect(layout.cover).toBe(false);
      expect(layout.fill!.settings).toMatchObject({ fillType: 'color', color: '#ffffff' });
    });

    it('is at most half of the shorter side wide', () => {
      const layout = borderLayout(border('color', { color: { widthMm: 500 } }), 60, 40);

      expect(layout.inner).toEqual({ x: 20, y: 20, width: 20, height: 0 });
      expect(layout.fill!.radialStartRadiusMm).toBe(0);
    });

    it.each([0, -3])('has no fill for the width %d, but the corner radius', (widthMm) => {
      const layout = borderLayout(
        border('color', { color: { widthMm }, radius: fixedRadius(5) }),
        60,
        40,
      );

      expect(layout.fill).toBeNull();
      expect(layout.inner).toEqual(FRAME);
      expect([layout.radiusMm, layout.innerRadiusMm]).toEqual([5, 5]);
    });

    it.each([
      // Outer radius, border width, inner radius.
      [8, 3, 5],
      [2, 3, 0],
      [500, 3, 17],
    ])('reduces the radius %d by the width %d to %d', (radius, widthMm, inner) => {
      const layout = borderLayout(
        border('color', { color: { widthMm }, radius: fixedRadius(radius) }),
        60,
        40,
      );

      expect(layout.radiusMm).toBe(Math.min(radius, 20));
      expect(layout.innerRadiusMm).toBe(inner);
    });

    it('starts a radial gradient at the nearest inner edge', () => {
      const layout = borderLayout(border('color', { color: { widthMm: 3 } }), 60, 40);

      expect(layout.fill!.radialStartRadiusMm).toBe(17);
    });

    it('has a backdrop blur only behind a transparent colour', () => {
      const blur = (color: string, backdropBlurMm: number) =>
        borderLayout(border('color', { color: { color, backdropBlurMm } }), 60, 40).backdropBlurMm;

      expect(blur('#ffffff80', 4)).toBe(4);
      expect(blur('#ffffff', 4)).toBe(0);
      expect(blur('#ffffff80', -1)).toBe(0);
    });
  });

  describe('polaroid', () => {
    it('has the borders of the format, the thick one at the bottom', () => {
      // Polaroid 600: card 88 × 107 mm, borders 4.5 (sides), 6 (top) and 22 mm (bottom).
      const layout = borderLayout(border('polaroid'), 88, 107);

      expectRect(layout.inner, 4.5, 6, 79, 79);
      expect(layout.image).toEqual(layout.inner);
      expect(layout.cover).toBe(true);
    });

    it('scales the borders with the side that is smaller in relation to the card', () => {
      // 176 / 88 = 2, 300 / 107 = 2.8.
      const layout = borderLayout(border('polaroid', { radius: fixedRadius(10) }), 176, 300);

      expectRect(layout.inner, 9, 12, 158, 300 - 12 - 44);
      expect(layout.innerRadiusMm).toBeCloseTo(1, 9);

      // A wide frame: the height is smaller in relation to the card.
      expectRect(borderLayout(border('polaroid'), 300, 107).inner, 4.5, 6, 291, 79);
    });
  });

  describe('corners', () => {
    it('puts a triangle a little outside each frame corner; the image has the full frame', () => {
      const corners = { color: '#123456', sizeMode: 'fixed' as const, sizeMm: 10 };

      const layout = borderLayout(border('corners', { corners, radius: fixedRadius(5) }), 60, 40);

      expect(layout.inner).toEqual(FRAME);
      expect(layout.fill).toBeNull();
      expect([layout.radiusMm, layout.innerRadiusMm]).toEqual([0, 0]);
      expect(layout.corners).toMatchObject({ color: '#123456', legMm: 10 });
      // The gap is 2.5 % of the leg: 0.25 mm. First point: the corner; all legs are 10 mm.
      const triangles = layout.corners!.triangles;
      expect(triangles.map(([x, y]) => [x, y])).toEqual([
        [-0.25, -0.25],
        [60.25, -0.25],
        [60.25, 40.25],
        [-0.25, 40.25],
      ]);
      for (const [x0, y0, x1, y1, x2, y2] of triangles) {
        for (const [x, y] of [
          [x1, y1],
          [x2, y2],
        ]) {
          expect(Math.abs(x - x0) + Math.abs(y - y0)).toBeCloseTo(10, 9);
          // To the middle of the frame.
          expect(Math.abs(x - 30)).toBeLessThanOrEqual(30.25);
          expect(Math.abs(y - 20)).toBeLessThanOrEqual(20.25);
        }
      }
    });
  });
});

describe('photoArea', () => {
  it('is the area inside the border', () => {
    expect(photoArea(border('color', { color: { widthMm: 3 } }), 60, 40)).toEqual({
      x: 3,
      y: 3,
      width: 54,
      height: 34,
    });
  });

  it('is the full frame if the border fills it', () => {
    expect(photoArea(border('color', { color: { widthMm: 500 } }), 60, 40)).toEqual(FRAME);
  });
});

describe('sizeInFrameMm', () => {
  it.each([
    ['fixed', 10, 50, 10],
    ['relative', 10, 25, 10],
    ['relative', 10, 5, 2],
    ['fixed', 500, 5, 20],
    ['relative', 10, 90, 20],
    ['fixed', -1, 5, 0],
    ['fixed', NaN, 5, 0],
    ['relative', 10, NaN, 0],
  ] as const)('%s, %d mm, %d %%: %d mm in 60 × 40 mm', (sizeMode, sizeMm, sizePercent, size) => {
    expect(sizeInFrameMm({ sizeMode, sizeMm, sizePercent }, 60, 40)).toBeCloseTo(size, 9);
  });
});

describe('coverPart', () => {
  const crop = { x: 100, y: 50, width: 300, height: 200 };

  it('is the largest centred part with the aspect', () => {
    expect(coverPart(crop, 10, 10)).toEqual({ x: 150, y: 50, width: 200, height: 200 });
    expect(coverPart(crop, 30, 10)).toEqual({ x: 100, y: 100, width: 300, height: 100 });
  });

  it.each([
    [0, 10],
    [10, 0],
    [NaN, 10],
  ])('is the full crop for the invalid target %d × %d', (width, height) => {
    expect(coverPart(crop, width, height)).toEqual(crop);
  });
});
