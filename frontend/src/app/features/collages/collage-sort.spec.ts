import { deepFreeze } from '../../../testing/helpers';
import { CollageSummary } from '../../core/models/collage';
import { CollageSort, readStoredSort, sortCollages, storeSort } from './collage-sort';

const KEY = 'collageomat.collageSort';

function summary(id: number, name: string, updatedAt = '2026-01-01T00:00:00Z'): CollageSummary {
  return { id, name, updatedAt, photoCount: 0, sizeBytes: 0, thumbnailUpdatedAt: null };
}

const idsOf = (collages: readonly CollageSummary[], sort: CollageSort) =>
  sortCollages(collages, sort).map(({ id }) => id);

describe('sortCollages', () => {
  it('sorts by name without a difference of upper and lower case, numbers by value', () => {
    const collages = [summary(1, 'Trip 10'), summary(2, 'trip 9'), summary(3, 'Äpfel')];

    expect(idsOf(collages, { field: 'name', direction: 'asc' })).toEqual([3, 2, 1]);
    expect(idsOf(collages, { field: 'name', direction: 'desc' })).toEqual([1, 2, 3]);
  });

  it('sorts by the time of the last change, also with different time zones', () => {
    const collages = [
      summary(1, 'a', '2026-05-01T12:00:00Z'),
      // 11:00 UTC.
      summary(2, 'b', '2026-05-01T13:00:00+02:00'),
      summary(3, 'c', '2026-05-01T12:30:00Z'),
    ];

    expect(idsOf(collages, { field: 'updatedAt', direction: 'asc' })).toEqual([2, 1, 3]);
    expect(idsOf(collages, { field: 'updatedAt', direction: 'desc' })).toEqual([3, 1, 2]);
  });

  it.each(['asc', 'desc'] as const)('has the newest first for equal entries, %s', (direction) => {
    const collages = [summary(2, 'Trip'), summary(3, 'trip'), summary(1, 'Trip')];

    expect(idsOf(collages, { field: 'name', direction })).toEqual([3, 2, 1]);
    expect(idsOf(collages, { field: 'updatedAt', direction })).toEqual([3, 2, 1]);
  });

  it('does not change the list', () => {
    const collages = deepFreeze([summary(1, 'b'), summary(2, 'a')]);

    expect(idsOf(collages, { field: 'name', direction: 'asc' })).toEqual([2, 1]);
  });
});

describe('stored sort order', () => {
  const DEFAULT = { field: 'updatedAt', direction: 'desc' };

  it('reads what was stored', () => {
    storeSort({ field: 'name', direction: 'asc' });

    expect(readStoredSort()).toEqual({ field: 'name', direction: 'asc' });
  });

  it('is the last change, newest first, without a stored value', () => {
    expect(readStoredSort()).toEqual(DEFAULT);
  });

  it.each([
    'no json',
    'null',
    '5',
    '{}',
    '{"field":"size","direction":"asc"}',
    '{"field":"name","direction":"up"}',
  ])('ignores the invalid stored value %s', (stored) => {
    localStorage.setItem(KEY, stored);

    expect(readStoredSort()).toEqual(DEFAULT);
  });
});
