import { HttpErrorResponse } from '@angular/common/http';
import {
  concatWith,
  defer,
  map,
  mergeMap,
  Observable,
  range,
  retry,
  scan,
  startWith,
  Subscription,
  tap,
  throwError,
  timer,
} from 'rxjs';
import { CollageApi } from '../../core/api/collage.api';
import { CollageImportUpload, ImportCollageResponse } from '../../core/models/collage';

/** Number of chunk requests at the same time. */
const MAX_PARALLEL_CHUNKS = 6;
/** Attempts per chunk, the first one included. */
const MAX_CHUNK_ATTEMPTS = 3;
/** Delay before the second attempt of a chunk; it doubles for each further attempt. */
const RETRY_DELAY_MS = 1000;

/**
 * State of a running package import: uploaded percent of the file, then `processing` while the
 * server reads the package, then the new collage.
 */
export type PackageImportState =
  | { step: 'uploading'; percent: number }
  | { step: 'processing' }
  | { step: 'done'; result: ImportCollageResponse };

/**
 * Uploads the package in chunks and makes a new collage from it. Unsubscribing before the end, or
 * an error, aborts the open requests and then cancels the upload on the server.
 */
export function importCollagePackage(api: CollageApi, file: File): Observable<PackageImportState> {
  return new Observable((subscriber) => {
    const requests = new Subscription();
    let openUploadId: string | null = null;
    let stopped = false;
    // Not part of `requests`: the DELETE must not be aborted.
    const cancel = (id: string) => api.cancelImport(id).subscribe({ error: () => undefined });

    // Not part of `requests` either: without its answer, the id to cancel is unknown.
    api.startImport(file.size).subscribe({
      next: (upload) => {
        if (stopped) {
          cancel(upload.id);
          return;
        }
        openUploadId = upload.id;
        const finish = api.finishImport(upload.id).pipe(
          // The server has closed the upload.
          tap(() => (openUploadId = null)),
          map((result): PackageImportState => ({ step: 'done', result })),
          startWith<PackageImportState>({ step: 'processing' }),
        );
        requests.add(
          uploadChunks(api, file, upload)
            .pipe(concatWith(finish))
            .subscribe({
              next: (state) => subscriber.next(state),
              error: (err: unknown) => subscriber.error(err),
              complete: () => subscriber.complete(),
            }),
        );
      },
      error: (err: unknown) => subscriber.error(err),
    });

    return () => {
      stopped = true;
      requests.unsubscribe();
      if (openUploadId !== null) {
        cancel(openUploadId);
      }
    };
  });
}

/** Sends all chunks; emits the progress after each finished chunk. */
function uploadChunks(
  api: CollageApi,
  file: File,
  { id, chunkSize, chunkCount }: CollageImportUpload,
): Observable<PackageImportState> {
  return range(0, chunkCount).pipe(
    mergeMap((number) => uploadChunk(api, file, id, number, chunkSize), MAX_PARALLEL_CHUNKS),
    scan((uploaded, bytes) => uploaded + bytes, 0),
    map((uploaded): PackageImportState => ({
      step: 'uploading',
      percent: Math.floor((uploaded / file.size) * 100),
    })),
  );
}

/** Sends one chunk, again after a temporary error; emits its number of bytes. */
function uploadChunk(
  api: CollageApi,
  file: File,
  id: string,
  number: number,
  chunkSize: number,
): Observable<number> {
  return defer(() => {
    const chunk = file.slice(number * chunkSize, (number + 1) * chunkSize);
    return api.uploadImportChunk(id, number, chunk).pipe(map(() => chunk.size));
  }).pipe(
    retry({
      count: MAX_CHUNK_ATTEMPTS - 1,
      delay: (err: unknown, retryCount) =>
        isTemporary(err) ? timer(RETRY_DELAY_MS * 2 ** (retryCount - 1)) : throwError(() => err),
    }),
  );
}

/** `true` for an error that can disappear if the request is sent again. */
function isTemporary(err: unknown): boolean {
  return (
    err instanceof HttpErrorResponse &&
    (err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500)
  );
}
