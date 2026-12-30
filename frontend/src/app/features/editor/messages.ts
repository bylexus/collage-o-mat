// Result and error texts of the import, the upload and the export.

import { ImportResult } from '../../core/models/photo';
import { UploadFailure } from './upload/upload-batch';
import { errorMessage } from '../../shared/error-message';
import { EXPORT_MAX_SIDE_PX, ExportError } from './export/page-export';

/**
 * Success text after an import or upload: "3 photos imported", plus "2 skipped (...)" when some
 * were skipped, plus "1 only available in preview size" when Immich could not deliver originals.
 */
export function importResultMessage(result: ImportResult): string {
  const count = result.photos.length;
  let message =
    count === 1
      ? $localize`:@@editor.import.importedOne:1 photo imported`
      : $localize`:@@editor.import.importedMany:${count}:count: photos imported`;
  if (result.skipped > 0) {
    const skipped = result.skipped;
    message = $localize`:@@editor.import.importedWithSkipped:${message}:imported:, ${skipped}:skipped: skipped (already in the collage)`;
  }
  if (result.previewFallbacks > 0) {
    const fallbacks = result.previewFallbacks;
    message = $localize`:@@editor.import.importedWithPreviewFallbacks:${message}:imported:, ${fallbacks}:fallbacks: only available in preview size`;
  }
  return message;
}

/** Number of failed files named in the message; the rest is counted ("and 2 more"). */
const MAX_LISTED_FAILURES = 3;

/**
 * Error text after an upload batch (one line, for a snackbar):
 * "2 files not uploaded: a.heic (unsupported format); b.jpg (image too large)", plus
 * "; and 4 more" when more than 3 files failed.
 */
export function uploadFailureMessage(failures: readonly UploadFailure[]): string {
  const count = failures.length;
  const listed = failures
    .slice(0, MAX_LISTED_FAILURES)
    .map((failure) => `${failure.fileName} (${failure.reason})`)
    .join('; ');
  const heading =
    count === 1
      ? $localize`:@@editor.upload.failedOne:1 file not uploaded`
      : $localize`:@@editor.upload.failedMany:${count}:count: files not uploaded`;
  const rest = count - MAX_LISTED_FAILURES;
  if (rest <= 0) {
    return $localize`:@@editor.upload.failedList:${heading}:heading:: ${listed}:files:`;
  }
  return $localize`:@@editor.upload.failedWithMore:${heading}:heading:: ${listed}:files:; and ${rest}:rest: more`;
}

/** Error text if a side of the image is larger than `EXPORT_MAX_SIDE_PX`. */
export const SIDE_LIMIT_MESSAGE = $localize`:@@editor.export.sideLimitError:The image would be larger than ${EXPORT_MAX_SIDE_PX}:maxSide: px on one side. Lower the DPI.`;

/** Turns an error of the export (saving, rendering or download) into a text for the export dialog. */
export function exportErrorMessage(err: unknown): string {
  const failed = $localize`:@@editor.export.failed:The export failed.`;
  if (!(err instanceof ExportError)) {
    return errorMessage(err, failed);
  }
  switch (err.reason) {
    case 'tooLarge':
      return SIDE_LIMIT_MESSAGE;
    case 'browserLimit':
      return $localize`:@@editor.export.browserLimitError:The image is too large for this browser. Lower the DPI.`;
    case 'imageLoad':
      return $localize`:@@editor.export.imageLoadError:The export failed. A photo could not be loaded.`;
    case 'unsaved':
      return $localize`:@@editor.export.unsavedError:The changes could not be saved, so no package was exported.`;
  }
}
