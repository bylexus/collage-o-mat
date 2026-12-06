import { CollageSummary } from '../../core/models/collage';

/** Field the collage list is sorted by. */
export type CollageSortField = 'name' | 'updatedAt';

/** Sort direction of the collage list. */
export type SortDirection = 'asc' | 'desc';

/** Sort order of the collage list. */
export interface CollageSort {
  field: CollageSortField;
  direction: SortDirection;
}

/** Default: last change, newest first (same order as the server list). */
export const DEFAULT_COLLAGE_SORT: CollageSort = { field: 'updatedAt', direction: 'desc' };

/** localStorage key of the last chosen sort order (per browser). */
const SORT_STORAGE_KEY = 'collageomat.collageSort';

/** Last chosen sort order from localStorage; the default if none, invalid or not readable. */
export function readStoredSort(): CollageSort {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) ?? 'null');
    if (isCollageSort(value)) {
      return { field: value.field, direction: value.direction };
    }
  } catch {
    // Not readable; use the default.
  }
  return DEFAULT_COLLAGE_SORT;
}

/** Remembers the sort order; ignores storage errors (e.g. blocked site data). */
export function storeSort(sort: CollageSort): void {
  try {
    localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(sort));
  } catch {
    // Not remembered; the order still applies to this page.
  }
}

/** Returns a sorted copy of the collages. Equal entries are ordered by id, newest first. */
export function sortCollages(
  collages: readonly CollageSummary[],
  sort: CollageSort,
): CollageSummary[] {
  const factor = sort.direction === 'asc' ? 1 : -1;
  const collator = new Intl.Collator($localize.locale ?? 'en', {
    sensitivity: 'base',
    numeric: true,
  });
  const compare =
    sort.field === 'name'
      ? (a: CollageSummary, b: CollageSummary) => collator.compare(a.name, b.name)
      : (a: CollageSummary, b: CollageSummary) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
  return [...collages].sort((a, b) => factor * compare(a, b) || b.id - a.id);
}

function isCollageSort(value: unknown): value is CollageSort {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { field, direction } = value as Record<string, unknown>;
  return (
    (field === 'name' || field === 'updatedAt') && (direction === 'asc' || direction === 'desc')
  );
}
