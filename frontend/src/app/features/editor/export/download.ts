// Browser download of a file. No Angular.
import type { ExportFormat } from './page-export';

/** File name used when the collage name gives no usable name. */
const FALLBACK_FILE_NAME = 'collage';

/** Characters that are not allowed in file names on common systems, plus control characters. */
const INVALID_FILE_NAME_CHARS = /[/\\:*?"<>|\u0000-\u001f\u007f]/g;

/** Extension of a collage package file. */
export const PACKAGE_EXTENSION = 'collageomat';

/**
 * File name of an export: `<collage name>.<png|jpg|collageomat>`. Invalid characters are replaced by
 * `_`, spaces at the start and end are removed; an empty name gives `collage`.
 */
export function exportFileName(
  collageName: string,
  extension: ExportFormat | typeof PACKAGE_EXTENSION,
): string {
  const base = collageName.replace(INVALID_FILE_NAME_CHARS, '_').trim();
  return `${base === '' ? FALLBACK_FILE_NAME : base}.${extension}`;
}

/** Starts the download of `blob` as `fileName` (temporary object URL and `<a download>` click). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    downloadUrl(url, fileName);
  } finally {
    // Revoke after the click was handled; some browsers read the URL asynchronously.
    setTimeout(() => URL.revokeObjectURL(url));
  }
}

/** Starts the download of `url` as `fileName` (temporary `<a download>` click). */
export function downloadUrl(url: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}
