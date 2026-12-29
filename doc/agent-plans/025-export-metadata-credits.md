# Export: credits and link in the image metadata

**Ticket/Source:** none (rough idea of the developer, 2026-12-29)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

Exported images (PNG and JPG) contain metadata with a credit for Collage-o-mat and a link to
`https://collageomat.alexi.ch`. The visible image does not change.

Developer's original wording: "exif data in photos: add credits / link to collageomat.alexi.ch in metadata on exports"

## Facts from the code (2026-12-29)

Paths below `frontend/src/app/`:

- The export runs fully in the browser: `renderPageImage` in `features/editor/canvas/page-image-renderer.ts` draws the
  page and encodes it with `canvas.toBlob`. The app adds no metadata to the result.
- `openExport` in `features/editor/editor.page.ts` (`runExport`) gets the blob and saves it: `downloadBlob` in
  server mode, `DesktopApi.saveFile` in desktop mode. A step between render and save covers both modes.
- `renderThumbnail` uses the same encode function (`encodeCanvas`). Thumbnails are not exports: do not add the
  metadata in `encodeCanvas`.
- `APP_VERSION` is in `shared/app-version.ts`.
- The site address is in the frontend only as contact links in `features/login/login.page.ts`.
- The frontend has no EXIF library. The backend has no EXIF library: it reads only
  the orientation of uploads, with its own code (`backend/internal/imaging/orientation.go`).

## Rough concept (proposal)

- New pure module in `features/editor/export/` (no Angular): takes the blob and the format, gives a new blob with the
  metadata. No new library: the data is small and has a fixed structure.
- **JPG:** insert an EXIF segment (APP1) near the start of the file.
- **PNG:** insert a chunk after `IHDR`: `eXIf` (EXIF) and/or `iTXt` (text). Each chunk needs a CRC-32.
- Possible EXIF fields: `Software` = "Collage-o-mat <version>", `ImageDescription` = "Made with Collage-o-mat -
  https://collageomat.alexi.ch".
- Do not use the fields `Artist` and `Copyright` for the credit: the collage belongs to the user, not to the app.

## Open questions (for the grilling)

1. Which text and which fields? Is the app version in the metadata wanted?
2. Always on, or an option in the export dialog (on by default)? A setting per user or per server?
3. EXIF only, or also XMP? Which programs must show the data (macOS Preview, Windows Explorer, Immich, exiftool)?
4. More metadata in the same step: collage name, creation date, export DPI? Today the app does not write the selected
   DPI into the file.
5. Credits of the user (own name as `Artist` / `Copyright`): in scope, or a separate idea?
6. If the metadata step fails: save the image without metadata, or show an error?

## Landing page

Proposal: no change. The metadata is a detail of the export, not a main feature. Decide again if the feature gets
user options (e.g. own credits).

## Next step

Research the current code, grill the developer (feature-workflow), then write the detailed plan.
