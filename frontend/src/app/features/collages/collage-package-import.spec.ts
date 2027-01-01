import { HttpErrorResponse } from '@angular/common/http';
import { Observable, Subject, Subscription } from 'rxjs';
import { CollageApi } from '../../core/api/collage.api';
import { CollageImportUpload, ImportCollageResponse } from '../../core/models/collage';
import { importCollagePackage } from './collage-package-import';

/** A request that the test answers. As with `HttpClient`, it is sent (`onSend`) by the subscription. */
class FakeRequest<T> {
  private readonly answer = new Subject<T>();
  open = true;

  constructor(private readonly onSend: (request: FakeRequest<T>) => void) {}

  readonly response = new Observable<T>((subscriber) => {
    this.onSend(this);
    const subscription = this.answer.subscribe(subscriber);
    return () => {
      this.open = false;
      subscription.unsubscribe();
    };
  });

  succeed(value: T): void {
    this.answer.next(value);
    this.answer.complete();
  }

  fail(status: number): void {
    this.answer.error(new HttpErrorResponse({ status }));
  }
}

const RESULT = { id: 9, name: 'Imported', warnings: [] } as Partial<ImportCollageResponse>;

describe('importCollagePackage', () => {
  let starts: { size: number; request: FakeRequest<CollageImportUpload> }[];
  let chunks: { number: number; body: Blob; request: FakeRequest<void> }[];
  let finishes: FakeRequest<ImportCollageResponse>[];
  let cancelled: string[];
  /** Number of open chunk and finish requests at each cancel. */
  let openAtCancel: number[];
  let api: CollageApi;
  let states: unknown[];
  let errors: unknown[];
  let completed: number;

  beforeEach(() => {
    vi.useFakeTimers();
    [starts, chunks, finishes, cancelled, states, errors] = [[], [], [], [], [], []];
    openAtCancel = [];
    completed = 0;
    api = {
      startImport: (size) =>
        new FakeRequest<CollageImportUpload>((request) => starts.push({ size, request })).response,
      uploadImportChunk: (id, number, body) => {
        expect(id).toBe('u1');
        return new FakeRequest<void>((request) => chunks.push({ number, body, request })).response;
      },
      finishImport: (id) => {
        expect(id).toBe('u1');
        return new FakeRequest<ImportCollageResponse>((request) => finishes.push(request)).response;
      },
      cancelImport: (id) =>
        new Observable<void>((subscriber) => {
          cancelled.push(id);
          openAtCancel.push(openChunks().length + finishes.filter(({ open }) => open).length);
          subscriber.error(new HttpErrorResponse({ status: 500 }));
        }),
    } satisfies Partial<CollageApi> as Partial<CollageApi> as CollageApi;
  });

  /** A file with the bytes 0, 1, 2, ... */
  const fileOf = (bytes: number) =>
    new File([Uint8Array.from({ length: bytes }, (_, i) => i)], 'a.collageomat');

  function start(file: File): Subscription {
    return importCollagePackage(api, file).subscribe({
      next: (state) => states.push(state),
      error: (error) => errors.push(error),
      complete: () => completed++,
    });
  }

  /** Starts an import of `bytes` bytes in chunks of 10; the server has answered the start. */
  function startUpload(bytes: number): Subscription {
    const subscription = start(fileOf(bytes));
    starts[0].request.succeed({ id: 'u1', chunkSize: 10, chunkCount: Math.ceil(bytes / 10) });
    return subscription;
  }

  const openChunks = () => chunks.filter((chunk) => chunk.request.open);

  /** Answers the open chunks until there is none left. */
  function succeedAll(): void {
    for (let open = openChunks(); open.length > 0; open = openChunks()) {
      open[0].request.succeed();
    }
  }

  it.each([
    [1, 1],
    [10, 1],
    [11, 2],
    [95, 10],
    [100, 10],
  ])('sends each byte of a file of %d bytes once, in %d chunks', async (bytes, count) => {
    const file = fileOf(bytes);
    startUpload(bytes);
    succeedAll();
    vi.useRealTimers();

    expect(starts.map(({ size }) => size)).toEqual([bytes]);
    expect(chunks.map(({ number }) => number)).toEqual(Array.from({ length: count }, (_, i) => i));
    expect(chunks.slice(0, -1).every(({ body }) => body.size === 10)).toBe(true);
    const sent = await new Blob(chunks.map(({ body }) => body)).arrayBuffer();
    expect(new Uint8Array(sent)).toEqual(new Uint8Array(await file.arrayBuffer()));
  });

  it('sends nothing before the server has opened the upload', () => {
    start(fileOf(30));

    expect(chunks).toHaveLength(0);
    expect(states).toEqual([]);
  });

  it('sends at most 6 chunks at once', () => {
    startUpload(200);
    expect(openChunks()).toHaveLength(6);

    chunks[3].request.succeed();
    expect(openChunks()).toHaveLength(6);
    expect(chunks.map(({ number }) => number)).toEqual([0, 1, 2, 3, 4, 5, 6]);

    succeedAll();
    expect(chunks).toHaveLength(20);
  });

  it('reports the sent bytes, then the processing, then the new collage', () => {
    startUpload(35);

    // The chunks end in another order; the last one has 5 bytes.
    chunks[3].request.succeed();
    chunks[0].request.succeed();
    expect(states).toEqual([
      { step: 'uploading', percent: 14 },
      { step: 'uploading', percent: 42 },
    ]);
    expect(finishes).toHaveLength(0);

    chunks[2].request.succeed();
    chunks[1].request.succeed();
    expect(states.slice(2)).toEqual([
      { step: 'uploading', percent: 71 },
      { step: 'uploading', percent: 100 },
      { step: 'processing' },
    ]);
    expect(finishes).toHaveLength(1);
    expect(completed).toBe(0);

    finishes[0].succeed(RESULT as ImportCollageResponse);
    expect(states[states.length - 1]).toEqual({ step: 'done', result: RESULT });
    expect(completed).toBe(1);
    expect(errors).toEqual([]);
    expect(cancelled).toEqual([]);
  });

  describe('errors of a chunk', () => {
    it.each([0, 408, 429, 500, 503])('sends the chunk again after the status %d', (status) => {
      startUpload(20);
      chunks[1].request.succeed();

      chunks[0].request.fail(status);
      expect(errors).toEqual([]);
      vi.advanceTimersByTime(999);
      expect(chunks).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(chunks).toHaveLength(3);
      expect(chunks[2].number).toBe(0);
      expect(chunks[2].body.size).toBe(10);
      expect(finishes).toHaveLength(0);

      chunks[2].request.succeed();
      expect(finishes).toHaveLength(1);
      expect(states).toContainEqual({ step: 'uploading', percent: 100 });
    });

    it('stops after 3 attempts, with a longer second wait', () => {
      startUpload(20);
      chunks[1].request.succeed();
      chunks[0].request.fail(500);
      vi.advanceTimersByTime(1000);
      chunks[2].request.fail(500);
      vi.advanceTimersByTime(1999);
      expect(chunks).toHaveLength(3);
      vi.advanceTimersByTime(1);
      expect(chunks).toHaveLength(4);
      expect(errors).toEqual([]);

      chunks[3].request.fail(503);

      expect(errors).toEqual([expect.objectContaining({ status: 503 })]);
      expect(cancelled).toEqual(['u1']);
      vi.advanceTimersByTime(60_000);
      expect(chunks).toHaveLength(4);
      expect(finishes).toHaveLength(0);
    });

    it.each([400, 401, 404, 413])('stops at once after the status %d', (status) => {
      startUpload(100);

      chunks[2].request.fail(status);

      expect(errors).toEqual([expect.objectContaining({ status })]);
      expect(openChunks()).toHaveLength(0);
      expect(cancelled).toEqual(['u1']);
      vi.advanceTimersByTime(60_000);
      expect(chunks).toHaveLength(6);
      expect(finishes).toHaveLength(0);
    });
  });

  it('gives the error of the start; there is no upload to cancel', () => {
    start(fileOf(20));
    starts[0].request.fail(409);

    expect(errors).toEqual([expect.objectContaining({ status: 409 })]);
    expect(chunks).toHaveLength(0);
    expect(cancelled).toEqual([]);
  });

  it('gives the error of the finish, does not repeat it and cancels the upload', () => {
    startUpload(20);
    succeedAll();
    finishes[0].fail(500);
    vi.advanceTimersByTime(60_000);

    expect(errors).toEqual([expect.objectContaining({ status: 500 })]);
    expect(finishes).toHaveLength(1);
    expect(cancelled).toEqual(['u1']);
  });

  describe('cancel by the user', () => {
    it('before the start answer: cancels as soon as the id is known', () => {
      const subscription = start(fileOf(20));
      subscription.unsubscribe();
      // The request must go on: without its answer, nobody knows the id.
      expect(starts[0].request.open).toBe(true);
      expect(cancelled).toEqual([]);

      starts[0].request.succeed({ id: 'u1', chunkSize: 10, chunkCount: 2 });

      expect(cancelled).toEqual(['u1']);
      expect(chunks).toHaveLength(0);
      expect(states).toEqual([]);
    });

    it('during the upload: aborts the open chunks first', () => {
      const subscription = startUpload(100);
      chunks[0].request.succeed();
      const sent = chunks.length;
      subscription.unsubscribe();

      expect(openAtCancel).toEqual([0]);
      expect(cancelled).toEqual(['u1']);
      expect(chunks).toHaveLength(sent);
    });

    it('during the wait for another attempt', () => {
      const subscription = startUpload(10);
      chunks[0].request.fail(500);
      subscription.unsubscribe();
      vi.advanceTimersByTime(60_000);

      expect(chunks).toHaveLength(1);
      expect(cancelled).toEqual(['u1']);
    });

    it('during the processing', () => {
      const subscription = startUpload(10);
      succeedAll();
      subscription.unsubscribe();

      expect(openAtCancel).toEqual([0]);
      expect(cancelled).toEqual(['u1']);
    });

    it('after the end: the new collage stays', () => {
      const subscription = startUpload(10);
      succeedAll();
      finishes[0].succeed(RESULT as ImportCollageResponse);
      subscription.unsubscribe();

      expect(cancelled).toEqual([]);
    });
  });
});
