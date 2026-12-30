// Browser download of a file. No Angular.

/** File name used when the collage name gives no usable name. */
const FALLBACK_FILE_NAME = 'collage';

/** Runs of whitespace or characters that are not allowed in file names on common systems. */
const INVALID_FILE_NAME_CHARS = /[\s/\\:*?"<>|\u0000-\u001f\u007f]+/g;

/** Extension of a collage package file. */
export const PACKAGE_EXTENSION = 'collageomat';

/**
 * File name of an export: `<collage name>.<png|jpg|collageomat>`. The collage name is lowercased;
 * each run of whitespace or invalid characters is replaced by `_`, and underscores at the start and
 * end are removed. An empty name gives `collage`. The backend uses the same rules for packages
 * (`PackageFileName` in `backend/internal/collage/package.go`): change both together.
 */
export function exportFileName(
  collageName: string,
  extension: 'png' | 'jpg' | typeof PACKAGE_EXTENSION,
): string {
  const base = collageName
    .toLowerCase()
    .replace(INVALID_FILE_NAME_CHARS, '_')
    .replace(/^_+|_+$/g, '');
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
