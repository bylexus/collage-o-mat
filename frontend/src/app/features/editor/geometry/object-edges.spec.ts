import { boxSnapLines, joinSnapLines, objectEdgeDelta, rectSnapLines } from './object-edges';
import { Rect } from './rect';

const edge = (positionMm: number, fromMm = 0, toMm = 10) => ({ positionMm, fromMm, toMm });
const positions = (edges: readonly { positionMm: number }[]) =>
  edges.map(({ positionMm }) => positionMm).sort((a, b) => a - b);

function expectNumbers(actual: number[], expected: number[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 9));
}

describe('rectSnapLines', () => {
  it('has the sides and the centre with their lengths', () => {
    const lines = rectSnapLines({ x: 10, y: 20, width: 40, height: 30 });

    expect(lines.edges).toEqual({
      x: [edge(10, 20, 50), edge(50, 20, 50)],
      y: [edge(20, 10, 50), edge(50, 10, 50)],
    });
    expect(lines.centres).toEqual({ x: [edge(30, 20, 50)], y: [edge(35, 10, 50)] });
  });
});

describe('boxSnapLines', () => {
  const box = { cxMm: 100, cyMm: 50, widthMm: 40, heightMm: 20 };

  it('has the exchanged sides for a quarter turn', () => {
    const { edges, centres } = boxSnapLines({ ...box, rotationDeg: 90 });

    expectNumbers(positions(edges.x), [90, 110]);
    expectNumbers(positions(edges.y), [30, 70]);
    expect(edges.x[0].fromMm).toBeCloseTo(30, 9);
    expect(edges.x[0].toMm).toBeCloseTo(70, 9);
    expect(centres.x[0].positionMm).toBeCloseTo(100, 9);
  });

  it('has the corners for another rotation', () => {
    const { edges, centres } = boxSnapLines({ ...box, rotationDeg: 45 });
    const near = 10 * Math.SQRT1_2;
    const far = 30 * Math.SQRT1_2;

    expectNumbers(positions(edges.x), [100 - far, 100 - near, 100 + near, 100 + far]);
    expectNumbers(positions(edges.y), [50 - far, 50 - near, 50 + near, 50 + far]);
    for (const { fromMm, toMm } of [...edges.x, ...edges.y]) {
      expect(toMm).toBe(fromMm);
    }
    expect(centres.x[0].positionMm).toBeCloseTo(100, 9);
    expect(centres.y[0].positionMm).toBeCloseTo(50, 9);
  });

  it('uses only the area, turned with the box', () => {
    // The left half of the box: after a turn by 180°, it is the right half.
    const area: Rect = { x: 0, y: 0, width: 20, height: 20 };

    const { edges, centres } = boxSnapLines({ ...box, rotationDeg: 180 }, area);

    expectNumbers(positions(edges.x), [100, 120]);
    expect(centres.x[0].positionMm).toBeCloseTo(110, 9);
  });
});

describe('joinSnapLines', () => {
  it('has the lines of all objects, edges and centres apart', () => {
    const a = rectSnapLines({ x: 0, y: 0, width: 10, height: 10 });
    const b = rectSnapLines({ x: 20, y: 30, width: 10, height: 10 });

    const { edges, centres } = joinSnapLines([a, b]);

    expect(positions(edges.x)).toEqual([0, 10, 20, 30]);
    expect(positions(edges.y)).toEqual([0, 10, 30, 40]);
    expect(positions(centres.x)).toEqual([5, 25]);
    expect(positions(centres.y)).toEqual([5, 35]);
  });
});

describe('objectEdgeDelta', () => {
  it('snaps within the tolerance, the limit included', () => {
    expect(objectEdgeDelta(edge(10), [edge(12)], 2)).toBe(2);
    expect(objectEdgeDelta(edge(10), [edge(8)], 2)).toBe(-2);
    expect(objectEdgeDelta(edge(10), [edge(12.01)], 2)).toBeNull();
    expect(objectEdgeDelta(edge(10), [], 2)).toBeNull();
  });

  it('takes the nearest target; with the same distance the first one', () => {
    expect(objectEdgeDelta(edge(10), [edge(12), edge(9)], 2)).toBe(-1);
    expect(objectEdgeDelta(edge(10), [edge(11), edge(9)], 2)).toBe(1);
  });

  it('snaps only to edges beside it, with a gap of at most the tolerance', () => {
    expect(objectEdgeDelta(edge(10, 0, 10), [edge(11, 12, 20)], 2)).toBe(1);
    expect(objectEdgeDelta(edge(10, 0, 10), [edge(11, 12.01, 20)], 2)).toBeNull();
    expect(objectEdgeDelta(edge(10, 30, 40), [edge(11, 12, 28)], 2)).toBe(1);
    expect(objectEdgeDelta(edge(10, 30, 40), [edge(11, 12, 27.99)], 2)).toBeNull();
  });
});
