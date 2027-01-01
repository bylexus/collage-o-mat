import { joinRotation, splitRotation, turnedImageSize } from './image-orientation';

describe('splitRotation', () => {
  it.each([
    [0, 0, 0],
    [30, 0, 30],
    [100, 1, 10],
    [80, 1, -10],
    [-100, -1, -10],
    [180, 2, 0],
  ])('%d° is %d quarter turns and %d°', (deg, quarterTurns, fineDeg) => {
    const split = splitRotation(deg);

    expect(split.quarterTurns).toBeCloseTo(quarterTurns, 9);
    expect(split.fineDeg).toBeCloseTo(fineDeg, 9);
  });
});

describe('joinRotation', () => {
  it.each([
    [1, 10, 100],
    [2, 0, 180],
    [-2, 0, 180],
    [2, 10, -170],
    [5, 0, 90],
  ])('%d quarter turns and %d° are %d°', (quarterTurns, fineDeg, deg) => {
    expect(joinRotation({ quarterTurns, fineDeg })).toBe(deg);
  });

  it('is the reverse of the split', () => {
    for (let deg = -179; deg <= 180; deg++) {
      expect(joinRotation(splitRotation(deg))).toBe(deg);
    }
  });
});

describe('turnedImageSize', () => {
  const landscape = { widthPx: 3000, heightPx: 2000 };
  const portrait = { widthPx: 2000, heightPx: 3000 };

  it.each([0, 44, -44, 180, -170])('keeps the sides at %d°', (deg) => {
    expect(turnedImageSize(landscape, deg)).toEqual(landscape);
  });

  it.each([90, -90, 46, 134, -100])('exchanges the sides at %d°', (deg) => {
    expect(turnedImageSize(landscape, deg)).toEqual(portrait);
  });
});
