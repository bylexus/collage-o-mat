import { randomSequence } from '../../../../testing/helpers';
import { laneCapacities, largestRemainder, shuffle, splitByCapacities } from './lanes';

describe('largestRemainder', () => {
  it.each([
    { total: 10, weights: [2, 1, 2], counts: [4, 2, 4] },
    // 2.14 / 2.14 / 0.71: the largest rest gets the last one.
    { total: 5, weights: [3, 3, 1], counts: [2, 2, 1] },
    // Equal rests: the earlier ones get one more.
    { total: 5, weights: [1, 1, 1], counts: [2, 2, 1] },
    { total: 4, weights: [0, 0], counts: [2, 2] },
    { total: 0, weights: [1, 2], counts: [0, 0] },
    { total: 3, weights: [], counts: [] },
  ])('splits $total by $weights into $counts', ({ total, weights, counts }) => {
    expect(largestRemainder(total, weights)).toEqual(counts);
  });

  it('keeps the total for uneven weights', () => {
    for (let total = 0; total < 50; total++) {
      const counts = largestRemainder(total, [0.1, 0.7, 1 / 3, 12.34]);

      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(total);
    }
  });
});

describe('laneCapacities', () => {
  const auto = (area: number) => ({ fixedCount: null, area, usable: true });
  const fixed = (fixedCount: number) => ({ fixedCount, area: 100, usable: true });
  const unusable = (fixedCount: number | null) => ({ fixedCount, area: 0, usable: false });

  it('divides the photos by the area of the lanes', () => {
    expect(laneCapacities(10, [auto(200), auto(100), auto(200)])).toEqual([4, 2, 4]);
  });

  it('gives the other lanes what the fixed counts leave', () => {
    expect(laneCapacities(10, [fixed(3), auto(100), auto(600)])).toEqual([3, 1, 6]);
  });

  it('keeps fixed counts, also with fewer photos', () => {
    expect(laneCapacities(2, [fixed(3), auto(100), fixed(4)])).toEqual([3, 0, 4]);
    expect(laneCapacities(5, [fixed(0), fixed(1)])).toEqual([0, 1]);
  });

  it('gives lanes without space no photos; their fixed count stays reserved', () => {
    expect(laneCapacities(6, [unusable(null), auto(100)])).toEqual([0, 6]);
    expect(laneCapacities(6, [unusable(2), auto(100)])).toEqual([0, 4]);
    expect(laneCapacities(6, [unusable(null), unusable(null)])).toEqual([0, 0]);
  });
});

describe('splitByCapacities', () => {
  it('fills the lanes in order and returns the rest', () => {
    expect(splitByCapacities([1, 2, 3, 4, 5], [2, 0, 1])).toEqual({
      groups: [[1, 2], [], [3]],
      rest: [4, 5],
    });
  });

  it('keeps the last lanes empty if there are not enough items', () => {
    expect(splitByCapacities([1, 2], [3, 2])).toEqual({ groups: [[1, 2], []], rest: [] });
  });
});

describe('shuffle', () => {
  it('can give each order exactly once for evenly spread random values', () => {
    const orders = [0, 0.4, 0.99].flatMap((first) =>
      [0, 0.99].map((second) => {
        const items = ['a', 'b', 'c'];
        shuffle(items, randomSequence(first, second));
        return items.join('');
      }),
    );

    expect(orders.sort()).toEqual(['abc', 'acb', 'bac', 'bca', 'cab', 'cba']);
  });
});
