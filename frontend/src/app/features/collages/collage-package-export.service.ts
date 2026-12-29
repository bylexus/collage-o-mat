import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CollageApi } from '../../core/api/collage.api';
import { DesktopApi } from '../../core/api/desktop.api';
import { AuthService } from '../../core/auth.service';
import { downloadUrl, exportFileName, PACKAGE_EXTENSION } from '../editor/export/download';

/** Largest file name (UTF-8 bytes) that the desktop save route accepts. */
const DESKTOP_FILE_NAME_MAX_BYTES = 255;

/** Export of a collage as a package file, used by the collage list and the editor. */
@Injectable({ providedIn: 'root' })
export class CollagePackageExport {
  private readonly api = inject(CollageApi);
  private readonly desktopApi = inject(DesktopApi);
  private readonly auth = inject(AuthService);

  /**
   * Browser: checks the package URL and starts a direct download (the file is not held in memory).
   * Desktop app: native save dialog; a cancel is no error. Rejects with the HTTP error.
   */
  async export(collage: { id: number; name: string }): Promise<void> {
    if (this.auth.isDesktop()) {
      // No `<a download>` in the desktop webview.
      await firstValueFrom(this.desktopApi.savePackage(collage.id, desktopFileName(collage.name)));
      return;
    }
    await firstValueFrom(this.api.checkPackage(collage.id));
    downloadUrl(this.api.packageUrl(collage.id), exportFileName(collage.name, PACKAGE_EXTENSION));
  }
}

/**
 * Suggested file name for the desktop save route: additionally without ".." and within its byte
 * limit (slashes are replaced by `exportFileName`).
 */
function desktopFileName(collageName: string): string {
  // No ".." in the name, also not where the name meets the extension.
  let chars = Array.from(collageName.replace(/\.{2,}/g, '.'));
  for (;;) {
    const name = chars.join('').replace(/[.\s]+$/, '');
    const fileName = exportFileName(name, PACKAGE_EXTENSION);
    if (new TextEncoder().encode(fileName).length <= DESKTOP_FILE_NAME_MAX_BYTES) {
      return fileName;
    }
    chars = chars.slice(0, -1);
  }
}
