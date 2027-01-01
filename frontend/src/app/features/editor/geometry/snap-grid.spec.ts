import { expectRect } from '../../../../testing/arrangement';
import { CollageSettings, defaultCollageSettings, HelperLine } from '../../../core/models/collage';
import { joinSnapLines, rectSnapLines } from './object-edges';
import { Rect } from './rect';
import {
  MovingEdges,
  nearestTargetMm,
  snapRectDelta,
  snapResizeRect,
  SnapTargets,
  snapTargetsOf,
  withObjects,
} from './snap-grid';

const TOLERANCE = 2;

interface Options {
  /** Cell size; grid lines at 10, 30, 50, ... for 20 mm (the margin is 10 mm). */
  gridMm?: number;
  /** Helper lines on x. */
  xLines?: number[];
  /** Helper lines on y. */
  yLines?: number[];
}

/** A4 landscape (297 × 210 mm) with a margin of 10 mm. */
function settings({ gridMm, xLines = [], yLines = [] }: Options): CollageSettings {
  const base = defaultCollageSettings();
  const line = (orientation: HelperLine['orientation']) => (positionMm: number, index: number) => ({
    id: `${orientation}${index}`,
    orientation,
    positionMm,
  });
  return {
    ...base,
    snapGrid: { ...base.snapGrid, enabled: gridMm !== undefined, sizeMm: gridMm ?? 5 },
    helperLines: {
      ...base.helperLines,
      enabled: true,
      lines: [...xLines.map(line('vertical')), ...yLines.map(line('horizontal'))],
    },
  };
}

function targets(options: Options, objects: Rect[] = []): SnapTargets {
  return withObjects(snapTargetsOf(settings(options)), joinSnapLines(objects.map(rectSnapLines)));
}

describe('nearestTargetMm', () => {
  it('is the nearest target within the tolerance, the limit included', () => {
    expect(nearestTargetMm(10, [5, 12, 30], 2)).toBe(12);
    expect(nearestTargetMm(10, [12.01], 2)).toBeNull();
    expect(nearestTargetMm(10, [11.5, 9], 2)).toBe(9);
    expect(nearestTargetMm(10, [11, 9], 2)).toBe(11);
  });
});

describe('snapTargetsOf', () => {
  it('is null without a grid and without helper lines', () => {
    expect(snapTargetsOf(settings({}))).toBeNull();
    const off = settings({ xLines: [50] });
    expect(
      snapTargetsOf({ ...off, helperLines: { ...off.helperLines, enabled: false } }),
    ).toBeNull();
  });

  it.each([0, -5, NaN])('has no grid for the invalid cell size %d', (gridMm) => {
    expect(snapTargetsOf(settings({ gridMm }))).toBeNull();
  });

  it('starts the grid at the margin of the active mode', () => {
    const base = settings({ gridMm: 20 });
    const collage = { ...base, mode: 'heap' as const, heap: { ...base.heap, marginMm: 7 } };
    const moved = { x: 26, y: 300, width: 500, height: 500 };

    // The lines are at 7, 27, 47, ...
    expect(
      snapRectDelta(moved, moved, rectSnapLines(moved), snapTargetsOf(collage)!, TOLERANCE).dx,
    ).toBeCloseTo(1, 9);
  });
});

describe('snapRectDelta', () => {
  /** Shift of a moved rectangle. */
  function move(rect: Rect, options: Options, objects: Rect[] = [], tolerance = TOLERANCE) {
    return snapRectDelta(rect, rect, rectSnapLines(rect), targets(options, objects), tolerance);
  }

  /** Shift on x; on y, nothing is near. */
  const moveX = (x: number, width: number, options: Options) =>
    move({ x, y: 1000.5, width, height: 9 }, options).dx;

  describe('to the grid', () => {
    it('snaps within the tolerance, the limit included', () => {
      expect(moveX(32, 45, { gridMm: 20 })).toBeCloseTo(-2, 9);
      expect(moveX(32.01, 45, { gridMm: 20 })).toBe(0);
    });

    it('snaps the nearer edge; with the same distance the start edge', () => {
      expect(moveX(32, 39, { gridMm: 20 })).toBeCloseTo(-1, 9);
      expect(moveX(31, 38, { gridMm: 20 })).toBeCloseTo(-1, 9);
    });

    it('does not snap the centre', () => {
      // The centre is at 50, the edges at 35 and 65.
      expect(moveX(35, 30, { gridMm: 20 })).toBe(0);
      expect(moveX(35.5, 30, { gridMm: 20 })).toBe(0);
    });

    it('snaps to the margin line at the far page side', () => {
      // 297 - 10 = 287 mm; the next grid lines are 270 and 290.
      expect(moveX(200, 86, { gridMm: 20 })).toBeCloseTo(1, 9);
    });

    it('has lines outside the page', () => {
      expect(moveX(-29, 5, { gridMm: 20 })).toBeCloseTo(-1, 9);
    });

    it('snaps each axis on its own', () => {
      expect(move({ x: 31, y: 29, width: 45, height: 45 }, { gridMm: 20 })).toEqual({
        dx: -1,
        dy: 1,
      });
    });
  });

  describe('to helper lines', () => {
    it.each([
      ['left edge', 99, 1],
      ['right edge', 61, -1],
      ['centre', 79, 1],
    ])('snaps the %s', (_name, x, delta) => {
      // A width of 40 mm, the line at 100 mm.
      expect(moveX(x, 40, { xLines: [100] })).toBeCloseTo(delta, 9);
    });

    it('wins over a nearer grid line', () => {
      expect(moveX(31, 45, { gridMm: 20, xLines: [33] })).toBeCloseTo(2, 9);
    });

    it('does not use a line of the other axis', () => {
      expect(moveX(99, 45, { yLines: [100] })).toBe(0);
    });

    it('uses its own rectangle, e.g. the photo inside its border', () => {
      const frame = { x: 95, y: 500, width: 43, height: 43 };
      const photo = { x: 99, y: 504, width: 35, height: 35 };

      const { dx } = snapRectDelta(
        photo,
        frame,
        rectSnapLines(frame),
        targets({ xLines: [100] }),
        TOLERANCE,
      );

      expect(dx).toBeCloseTo(1, 9);
    });
  });

  describe('to objects', () => {
    const object = { x: 100, y: 100, width: 60, height: 60 };

    it('snaps edges to edges', () => {
      // Right edge at 99 to the left edge at 100.
      expect(move({ x: 54, y: 110, width: 45, height: 23 }, {}, [object])).toEqual({
        dx: 1,
        dy: 0,
      });
    });

    it('snaps the centre to the centre and to the edges', () => {
      // Centre at 129, the object has it at 130.
      expect(move({ x: 117, y: 105, width: 24, height: 17 }, {}, [object]).dx).toBeCloseTo(1, 9);
      // Centre at 99, the left edge of the object is at 100.
      expect(move({ x: 84, y: 105, width: 30, height: 17 }, {}, [object]).dx).toBeCloseTo(1, 9);
    });

    it('does not snap an edge to a centre', () => {
      // Left edge at 129; centre and right edge are far from all lines.
      expect(move({ x: 129, y: 105, width: 17, height: 17 }, {}, [object]).dx).toBe(0);
    });

    it('wins over a nearer grid line', () => {
      // Left edge at 111.5: the grid line 110 is 1.5 mm away, the object edge 113.2 is 1.7 mm away.
      const near = { ...object, x: 113.2 };
      expect(
        move({ x: 111.5, y: 105, width: 13, height: 17 }, { gridMm: 20 }, [near]).dx,
      ).toBeCloseTo(1.7, 9);
    });

    it('takes the nearer one of helper line and object', () => {
      const moved = { x: 99, y: 105, width: 17, height: 17 };

      expect(move(moved, { xLines: [97.5] }, [object]).dx).toBeCloseTo(1, 9);
      expect(move(moved, { xLines: [98.5] }, [object]).dx).toBeCloseTo(-0.5, 9);
    });

    it('ignores objects that are not beside the element', () => {
      expect(move({ x: 99, y: 300, width: 17, height: 17 }, {}, [object]).dx).toBe(0);
    });
  });
});

describe('snapResizeRect', () => {
  const right: MovingEdges = { x: 'end', y: null };
  const corner: MovingEdges = { x: 'end', y: 'end' };
  const grid = targets({ gridMm: 20 });

  it('moves only the dragged edge', () => {
    const rect = { x: 31, y: 31, width: 40, height: 10 };

    expectRect(snapResizeRect(rect, right, false, grid, TOLERANCE), 31, 31, 39, 10);
    expectRect(
      snapResizeRect(rect, { x: 'start', y: null }, false, grid, TOLERANCE),
      30,
      31,
      41,
      10,
    );
    expectRect(
      snapResizeRect(rect, { x: null, y: 'start' }, false, grid, TOLERANCE),
      31,
      30,
      40,
      11,
    );
  });

  it('does not change the box outside the tolerance', () => {
    const rect = { x: 31, y: 31, width: 41.01, height: 10 };

    expectRect(snapResizeRect(rect, right, false, grid, TOLERANCE), 31, 31, 41.01, 10);
  });

  it('snaps both edges of a corner without a fixed aspect', () => {
    const rect = { x: 30, y: 30, width: 41.5, height: 22 };

    expectRect(snapResizeRect(rect, corner, false, grid, TOLERANCE), 30, 30, 40, 20);
  });

  it('snaps the nearer edge of a corner with a fixed aspect, the opposite corner stays', () => {
    const rect = { x: 30, y: 30, width: 42, height: 21 };

    // Right edge 72 → 70 is 2 mm, bottom edge 51 → 50 is 1 mm.
    expectRect(snapResizeRect(rect, corner, true, grid, TOLERANCE), 30, 30, 40, 20);
    const wide = { x: 30, y: 30, width: 41, height: 22 };
    expectRect(snapResizeRect(wide, corner, true, grid, TOLERANCE), 30, 30, 40, (40 * 22) / 41);
    const topLeft: MovingEdges = { x: 'start', y: 'start' };
    const other = { x: 29, y: 20, width: 40, height: 20 };
    expectRect(snapResizeRect(other, topLeft, true, grid, TOLERANCE), 30, 20.5, 39, 19.5);
  });

  it('prefers a helper line to a nearer grid line on the other axis', () => {
    const rect = { x: 30, y: 30, width: 50, height: 21 };
    const both = targets({ gridMm: 20, xLines: [82] });

    expectRect(snapResizeRect(rect, corner, true, both, TOLERANCE), 30, 30, 52, (52 * 21) / 50);
  });

  it('snaps to object edges beside the dragged edge, not to centres', () => {
    const rect = { x: 30, y: 30, width: 50, height: 20 };
    const beside = targets({}, [{ x: 81, y: 40, width: 60, height: 60 }]);
    const below = targets({}, [{ x: 81, y: 60, width: 60, height: 60 }]);
    const centre = targets({}, [{ x: 61, y: 40, width: 40, height: 60 }]);

    expectRect(snapResizeRect(rect, right, false, beside, TOLERANCE), 30, 30, 51, 20);
    expectRect(snapResizeRect(rect, right, false, below, TOLERANCE), 30, 30, 50, 20);
    expectRect(snapResizeRect(rect, right, false, centre, TOLERANCE), 30, 30, 50, 20);
  });

  it('takes the nearer one of helper line and object edge', () => {
    // The right edge is at 80.
    const rect = { x: 30, y: 30, width: 50, height: 20 };
    const near = (lineMm: number, objectMm: number) =>
      targets({ xLines: [lineMm] }, [{ x: objectMm, y: 30, width: 60, height: 60 }]);

    expectRect(snapResizeRect(rect, right, false, near(81.5, 79), TOLERANCE), 30, 30, 49, 20);
    expectRect(snapResizeRect(rect, right, false, near(80.5, 78.5), TOLERANCE), 30, 30, 50.5, 20);
  });

  it('ignores objects that are only beside the border', () => {
    const rect = { x: 30, y: 30, width: 50, height: 40 };
    // The photo inside the border goes from 40 to 60 mm on y.
    const insets = () => ({ left: 0, top: 10, right: 0, bottom: 10 });
    const width = (y: number, height: number) =>
      snapResizeRect(
        rect,
        right,
        false,
        targets({}, [{ x: 81, y, width: 60, height }]),
        TOLERANCE,
        undefined,
        insets,
      ).width;

    expect(width(61, 40)).toBeCloseTo(51, 9);
    expect(width(65, 40)).toBeCloseTo(50, 9);
    expect(width(5, 34)).toBeCloseTo(51, 9);
    expect(width(5, 30)).toBeCloseTo(50, 9);
  });

  it('snaps the edge inside the border to a helper line, but the box edge to the grid', () => {
    const insets = () => ({ left: 5, top: 5, right: 5, bottom: 5 });
    const rect = { x: 30, y: 30, width: 54, height: 21 };

    const toLine = targets({ xLines: [80] });
    expectRect(snapResizeRect(rect, right, false, toLine, TOLERANCE, insets), 30, 30, 55, 21);
    const toGrid = { ...rect, width: 41 };
    expectRect(snapResizeRect(toGrid, right, false, grid, TOLERANCE, insets), 30, 30, 40, 21);
  });

  it('calculates with the border of the new size', () => {
    const insets = (width: number) => ({ left: 0, top: 0, right: width / 10, bottom: 0 });
    const rect = { x: 0, y: 0, width: 88, height: 20 };

    // Inner edge: 90 % of the width = 80 mm.
    const result = snapResizeRect(rect, right, false, targets({ xLines: [80] }), TOLERANCE, insets);

    expectRect(result, 0, 0, 80 / 0.9, 20);
  });

  it('does not change the box if the snap would make a side of 0', () => {
    const rect = { x: 30, y: 30, width: 1, height: 10 };

    expectRect(snapResizeRect(rect, right, false, grid, TOLERANCE), 30, 30, 1, 10);
  });

  it.each([0, -5, NaN])('does not change a box with the width %d', (width) => {
    const rect = { x: 31, y: 31, width, height: 10 };

    expect(snapResizeRect(rect, right, false, grid, TOLERANCE)).toEqual(rect);
  });
});
