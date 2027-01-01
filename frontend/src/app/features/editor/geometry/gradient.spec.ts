import { linearGradientLine, radialGradientCircle } from './gradient';
import { expectPoint } from '../../../../testing/crops';

const RECT = { x: 10, y: 20, width: 100, height: 50 };

describe('linearGradientLine', () => {
  it.each([
    [0, { x: 60, y: 70 }, { x: 60, y: 20 }],
    [90, { x: 10, y: 45 }, { x: 110, y: 45 }],
    [180, { x: 60, y: 20 }, { x: 60, y: 70 }],
    // Half length: (100 + 50) × √½ / 2, so 37.5 mm on each axis.
    [45, { x: 22.5, y: 82.5 }, { x: 97.5, y: 7.5 }],
    [-45, { x: 97.5, y: 82.5 }, { x: 22.5, y: 7.5 }],
    [NaN, { x: 60, y: 20 }, { x: 60, y: 70 }],
  ])('goes through the centre in the direction of %d°', (angle, start, end) => {
    const line = linearGradientLine(RECT, angle);

    expectPoint(line.start, start);
    expectPoint(line.end, end);
  });
});

describe('radialGradientCircle', () => {
  it('reaches the farthest corner from the centre', () => {
    const circle = radialGradientCircle(RECT);

    expectPoint(circle.center, { x: 60, y: 45 });
    expect(circle.radius).toBeCloseTo(Math.hypot(50, 25), 9);
  });

  it.each([
    [0, 0, { x: 10, y: 20 }, Math.hypot(100, 50)],
    [100, 20, { x: 110, y: 30 }, Math.hypot(100, 40)],
    [-50, 500, { x: 10, y: 70 }, Math.hypot(100, 50)],
    [NaN, Infinity, { x: 60, y: 45 }, Math.hypot(50, 25)],
  ])('has the centre at %d %% / %d %%', (xPercent, yPercent, centre, radius) => {
    const circle = radialGradientCircle(RECT, xPercent, yPercent);

    expectPoint(circle.center, centre);
    expect(circle.radius).toBeCloseTo(radius, 9);
  });
});
