import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { ImportRequest, ImportResult, Photo } from '../models/photo';

/** HTTP calls of the photos of a collage (`/api/collages/{id}/...`). Holds no state. */
@Injectable({ providedIn: 'root' })
export class PhotoApi {
  private readonly http = inject(HttpClient);

  /**
   * Imports assets of a connector into the collage (synchronous, can take several seconds).
   * Assets that are already in the collage are skipped. `request.size` chooses preview or
   * original size.
   */
  import(collageId: number, request: ImportRequest): Observable<ImportResult> {
    return this.http.post<ImportResult>(`/api/collages/${collageId}/import`, request);
  }

  /**
   * Uploads one local image file (JPEG, PNG or WebP) into the collage. The raw file is the body,
   * its MIME type the `Content-Type`. The same file can be uploaded more than once.
   */
  upload(collageId: number, file: File): Observable<ImportResult> {
    return this.http.post<ImportResult>(`/api/collages/${collageId}/uploads`, file, {
      headers: new HttpHeaders({ 'Content-Type': file.type }),
    });
  }

  /**
   * Copies the photo and its file in the same collage. The copy is not on the canvas.
   * The empty object body gives the JSON `Content-Type` that the server requires.
   */
  copyPhoto(collageId: number, photoId: number): Observable<Photo> {
    return this.http.post<Photo>(`/api/collages/${collageId}/photos/${photoId}/copy`, {});
  }

  /** Deletes the photo and its file. */
  deletePhoto(collageId: number, photoId: number): Observable<void> {
    return this.http.delete<void>(`/api/collages/${collageId}/photos/${photoId}`);
  }
}
