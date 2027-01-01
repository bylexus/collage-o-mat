import { HelperLine } from '../../../core/models/collage';
import {
  draggedHelperLinePositionMm,
  helperLineLimits,
  helperLineTargetsMm,
  newHelperLinePositionMm,
} from './helper-lines';

const PAGE = { widthMm: 300, heightMm: 200 };

const line = (
  positionMm: number,
  orientation: HelperLine['orientation'] = 'vertical',
): HelperLine => ({ id: `${orientation}${positionMm}`, orientation, positionMm });

describe('helperLineLimits', () => {
  it('goes from minus one page side to two page sides', () => {
    expect(helperLineLimits('vertical', PAGE)).toMatchObject({ min: -300, max: 600 });
    expect(helperLineLimits('horizontal', PAGE)).toMatchObject({ min: -200, max: 400 });
  });
});

describe('newHelperLinePositionMm', () => {
  const view = { x: 123.456, y: 45.678 };

  it('is the centre of the view, rounded to 2 decimals', () => {
    expect(newHelperLinePositionMm([], 'vertical', PAGE, view)).toBe(123.46);
    expect(newHelperLinePositionMm([], 'horizontal', PAGE, view)).toBe(45.68);
  });

  it('is the centre of the page without a view', () => {
    expect(newHelperLinePositionMm([], 'vertical', PAGE, null)).toBe(150);
    expect(newHelperLinePositionMm([], 'horizontal', PAGE, null)).toBe(100);
  });

  it('stays inside the limits', () => {
    expect(newHelperLinePositionMm([], 'vertical', PAGE, { x: 5000, y: 0 })).toBe(600);
    expect(newHelperLinePositionMm([], 'vertical', PAGE, { x: -5000, y: 0 })).toBe(-300);
  });

  it('goes 5 mm on while there is a line of the same orientation', () => {
    const lines = [line(150), line(155), line(160, 'horizontal')];

    expect(newHelperLinePositionMm(lines, 'vertical', PAGE, null)).toBe(160);
    expect(newHelperLinePositionMm([line(150, 'horizontal')], 'vertical', PAGE, null)).toBe(150);
  });

  it('goes back from the limit if there is no free position up to it', () => {
    const lines = [line(595), line(600), line(590)];

    expect(newHelperLinePositionMm(lines, 'vertical', PAGE, { x: 595, y: 0 })).toBe(585);
  });
});

describe('helperLineTargetsMm', () => {
  const ascending = (a: number, b: number) => a - b;

  it('has the edges and centres of the page and the elements', () => {
    const bounds = [{ x: 10, y: 20, width: 40, height: 60 }];

    expect(helperLineTargetsMm('vertical', PAGE, bounds).sort(ascending)).toEqual([
      0, 10, 30, 50, 150, 300,
    ]);
    expect(helperLineTargetsMm('horizontal', PAGE, bounds).sort(ascending)).toEqual([
      0, 20, 50, 80, 100, 200,
    ]);
  });

  it('has no targets outside the limits', () => {
    const bounds = [{ x: 590, y: 0, width: 40, height: 10 }];

    expect(helperLineTargetsMm('vertical', PAGE, bounds).sort(ascending)).toEqual([
      0, 150, 300, 590,
    ]);
  });
});

describe('draggedHelperLinePositionMm', () => {
  const drag = (positionMm: number, targets: number[] = [], from = line(50)) =>
    draggedHelperLinePositionMm(from, positionMm, PAGE, targets, 2);

  it('snaps exactly to the nearest target within the tolerance', () => {
    expect(drag(98.5, [99.98765, 97])).toBe(99.98765);
    expect(drag(102, [100])).toBe(100);
    expect(drag(102.01, [100])).toBe(102.01);
  });

  it('is rounded to 2 decimals and limited without a snap', () => {
    expect(drag(77.7777)).toBe(77.78);
    expect(drag(9999)).toBe(600);
    expect(drag(-9999)).toBe(-300);
  });

  it('keeps the exact position if the line did not really move', () => {
    expect(drag(33.334, [], line(33.33333))).toBe(33.33333);
  });
});
