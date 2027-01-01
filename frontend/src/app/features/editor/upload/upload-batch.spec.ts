import { HttpErrorResponse } from '@angular/common/http';
import { Observable, Subject } from 'rxjs';
import { stashPhoto } from '../../../../testing/builders';
import { ImportResult } from '../../../core/models/photo';
import { uploadBatch, UploadBatchState } from './upload-batch';

const fileOf = (name: string, type = 'image/jpeg') => new File(['x'], name, { type });
const resultOf = (...ids: number[]): ImportResult => ({
  photos: ids.map((id) => stashPhoto(id)),
  skipped: 0,
  previewFallbacks: 0,
});

describe('uploadBatch', () => {
  let requests: { file: File; answer: Subject<ImportResult> }[];
  let states: UploadBatchState[];
  let completed: boolean;

  beforeEach(() => {
    requests = [];
    states = [];
    completed = false;
  });

  const upload = (file: File): Observable<ImportResult> => {
    const answer = new Subject<ImportResult>();
    requests.push({ file, answer });
    return answer;
  };
  const run = (files: File[]) =>
    uploadBatch(files, upload).subscribe({
      next: (state) => states.push(state),
      complete: () => (completed = true),
    });
  const last = () => states[states.length - 1];

  function succeed(index: number, result: ImportResult): void {
    requests[index].answer.next(result);
    requests[index].answer.complete();
  }

  it('sends at most 3 files at once, in the order of the list', () => {
    const files = ['a', 'b', 'c', 'd', 'e'].map((name) => fileOf(name));
    run(files);
    expect(requests.map(({ file }) => file)).toEqual(files.slice(0, 3));

    succeed(1, resultOf(1));
    expect(requests.map(({ file }) => file)).toEqual(files.slice(0, 4));
    succeed(0, resultOf(2));
    expect(requests).toHaveLength(5);
  });

  it('counts the finished files and merges the results, sorted by id', () => {
    run([fileOf('a'), fileOf('b'), fileOf('c')]);
    expect(states).toEqual([
      { done: 0, total: 3, result: { photos: [], skipped: 0, previewFallbacks: 0 }, failures: [] },
    ]);

    succeed(2, { ...resultOf(10), skipped: 1, previewFallbacks: 2 });
    succeed(0, { ...resultOf(9), skipped: 2, previewFallbacks: 3 });
    expect(completed).toBe(false);
    succeed(1, resultOf(2));

    expect(states.map(({ done }) => done)).toEqual([0, 1, 2, 3]);
    expect(last()).toEqual({
      done: 3,
      total: 3,
      result: { ...resultOf(2, 9, 10), skipped: 3, previewFallbacks: 5 },
      failures: [],
    });
    expect(completed).toBe(true);
  });

  it('goes on after a failed file', () => {
    run([fileOf('a'), fileOf('b'), fileOf('c'), fileOf('d')]);
    const body = { errorKey: 'new.key', msg: 'too large' };

    requests[0].answer.error(new HttpErrorResponse({ status: 413, error: body }));
    expect(requests).toHaveLength(4);
    succeed(1, resultOf(1));
    succeed(2, resultOf(2));
    succeed(3, resultOf(3));

    expect(last()).toEqual({
      done: 4,
      total: 4,
      result: resultOf(1, 2, 3),
      failures: [{ fileName: 'a', reason: 'too large' }],
    });
    expect(completed).toBe(true);
  });

  it('reports files with a wrong type without a request', () => {
    run([
      fileOf('a.heic', 'image/heic'),
      fileOf('b.svg', 'image/svg+xml'),
      fileOf('c', ''),
      fileOf('d.png', 'image/png'),
      fileOf('e.webp', 'image/webp'),
      fileOf('f.jpg', 'image/jpeg'),
    ]);

    expect(requests.map(({ file }) => file.name)).toEqual(['d.png', 'e.webp', 'f.jpg']);
    expect(last().done).toBe(3);
    expect(last().failures.map(({ fileName }) => fileName)).toEqual(['a.heic', 'b.svg', 'c']);
    expect(last().failures.every(({ reason }) => reason !== '')).toBe(true);
  });

  it('ends at once without files', () => {
    run([]);

    expect(states).toHaveLength(1);
    expect(last()).toMatchObject({ done: 0, total: 0 });
    expect(completed).toBe(true);
  });

  it('cancels the open requests and starts no further ones', () => {
    const subscription = run([fileOf('a'), fileOf('b'), fileOf('c'), fileOf('d')]);
    subscription.unsubscribe();

    expect(requests.map(({ answer }) => answer.observed)).toEqual([false, false, false]);
    succeed(0, resultOf(1));
    expect(requests).toHaveLength(3);
  });
});
