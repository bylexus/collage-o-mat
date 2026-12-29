import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import {
  CollageDetail,
  CollageImportUpload,
  CollageSummary,
  CreateCollageRequest,
  DuplicateCollageRequest,
  DuplicateCollageResponse,
  ImportCollageResponse,
} from '../models/collage';
import { SaveLayoutRequest } from '../models/layout';

/** HTTP calls of `/api/collages`. Holds no state. */
@Injectable({ providedIn: 'root' })
export class CollageApi {
  private readonly http = inject(HttpClient);

  /** Collages of the current user, most recently changed first. */
  list(): Observable<CollageSummary[]> {
    return this.http.get<CollageSummary[]>('/api/collages');
  }

  /** One collage with photos and texts; fails with 404 if it does not exist or is not the user's. */
  get(id: number): Observable<CollageDetail> {
    return this.http.get<CollageDetail>(`/api/collages/${id}`);
  }

  create(request: CreateCollageRequest): Observable<CollageSummary> {
    return this.http.post<CollageSummary>('/api/collages', request);
  }

  rename(id: number, name: string): Observable<CollageSummary> {
    return this.http.patch<CollageSummary>(`/api/collages/${id}`, { name });
  }

  /**
   * Copies the collage with all its photos (files too), photo props and texts under a new name.
   * Photos with a missing file are skipped and counted in `skippedPhotos`.
   */
  duplicate(id: number, name: string): Observable<DuplicateCollageResponse> {
    const request: DuplicateCollageRequest = { name };
    return this.http.post<DuplicateCollageResponse>(`/api/collages/${id}/duplicate`, request);
  }

  /** URL of the package of a collage (usable as `<a href>` for a direct download). */
  packageUrl(id: number): string {
    return `/api/collages/${id}/package`;
  }

  /**
   * `HEAD` on the package URL: fails like the download would (e.g. 404) without loading it, so that
   * errors can be shown before the download starts.
   */
  checkPackage(id: number): Observable<unknown> {
    return this.http.head(this.packageUrl(id), { responseType: 'text' });
  }

  /** Opens the upload of a package file of `size` bytes; the server sets the chunk size. */
  startImport(size: number): Observable<CollageImportUpload> {
    return this.http.post<CollageImportUpload>('/api/collage-imports', { size });
  }

  /** Sends chunk `number` (0-based) of an upload. The same chunk can be sent again. */
  uploadImportChunk(id: string, number: number, chunk: Blob): Observable<void> {
    return this.http.put<void>(`/api/collage-imports/${id}/chunks/${number}`, chunk, {
      headers: { 'Content-Type': 'application/octet-stream' },
    });
  }

  /** Makes a new collage from the completely uploaded package and closes the upload. */
  finishImport(id: string): Observable<ImportCollageResponse> {
    return this.http.post<ImportCollageResponse>(`/api/collage-imports/${id}/finish`, {});
  }

  /** Cancels an upload and removes its data on the server; no error if it does not exist. */
  cancelImport(id: string): Observable<void> {
    return this.http.delete<void>(`/api/collage-imports/${id}`);
  }

  /**
   * Saves the full editor layout (settings and photo props) in one transaction. Fails with 400 if a
   * photo id is not in the collage.
   */
  saveLayout(id: number, request: SaveLayoutRequest): Observable<void> {
    return this.http.put<void>(`/api/collages/${id}/layout`, request);
  }

  /** Stores the JPEG thumbnail of the collage (backend answers 204). */
  uploadThumbnail(id: number, blob: Blob): Observable<void> {
    return this.http.put<void>(`/api/collages/${id}/thumbnail`, blob, {
      headers: { 'Content-Type': 'image/jpeg' },
    });
  }

  /**
   * Same as `uploadThumbnail`, but the request survives a page that is hidden or closed. Calls
   * `fetch` directly with `keepalive`.
   * Keepalive bodies are limited to 64 KiB (for all pending keepalive requests together), so the
   * caller must only use it for small blobs. Rejects if the response is not ok.
   */
  async uploadThumbnailKeepalive(id: number, blob: Blob): Promise<void> {
    const response = await fetch(`/api/collages/${id}/thumbnail`, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': 'image/jpeg' },
      keepalive: true,
      credentials: 'same-origin',
    });
    if (!response.ok) {
      throw new Error(`thumbnail upload failed: HTTP ${response.status}`);
    }
  }

  /** Deletes the collage with all its photos and texts. */
  delete(id: number): Observable<void> {
    return this.http.delete<void>(`/api/collages/${id}`);
  }
}
