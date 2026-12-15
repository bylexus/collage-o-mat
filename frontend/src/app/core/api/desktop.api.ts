import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable, throwError } from 'rxjs';

/** Answer of `POST /api/desktop/save-file`. */
interface SaveFileResponse {
  /** `false` if the user cancelled the save dialog. */
  saved: boolean;
}

/** Content type of an export file name (`.png` / `.jpg`, any case); `null` for other names. */
function fileContentType(fileName: string): string | null {
  const name = fileName.toLowerCase();
  if (name.endsWith('.png')) {
    return 'image/png';
  }
  if (name.endsWith('.jpg')) {
    return 'image/jpeg';
  }
  return null;
}

/**
 * HTTP calls of `/api/desktop` (desktop app only; the server gives 404). Holds no state.
 */
@Injectable({ providedIn: 'root' })
export class DesktopApi {
  private readonly http = inject(HttpClient);

  /**
   * Shows the native save dialog with `fileName` as the suggested name and writes `blob` to the
   * selected file. `fileName` must end with `.png` or `.jpg`; the content type comes from it, so
   * the blob must have the same format. Emits `false` if the user cancelled the dialog.
   */
  saveFile(blob: Blob, fileName: string): Observable<boolean> {
    const contentType = fileContentType(fileName);
    if (contentType === null) {
      return throwError(() => new Error(`unsupported file name: ${fileName}`));
    }
    return this.http
      .post<SaveFileResponse>('/api/desktop/save-file', blob, {
        params: { name: fileName },
        headers: { 'Content-Type': contentType },
      })
      .pipe(map((response) => response.saved));
  }

  /** Opens an absolute `http` / `https` URL in the system browser (backend answers 204). */
  openUrl(url: string): Observable<void> {
    return this.http.post<void>('/api/desktop/open-url', { url });
  }
}
