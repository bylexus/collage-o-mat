# Photo stash

**Ticket/Source:** none (rough idea of the developer, 2026-12-26)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

A collage can contain photos that are not on the canvas, for reference or for later use. A separate "photo stash"
shows all photos of the collage. The user decides which of them are on the canvas.

Today, all photos are placed on the canvas, and each re-arrangement uses all of them. This is not always wanted.

## Requirements (from the developer)

- **Content:** the stash keeps all photos that were added to the collage (upload or import).
- **Re-arrange:** uses only the photos that are on the canvas. New option in the re-arrange panels: "All photos
  from stash", off by default. If it is on, all photos of the stash are used.
- **Drag from the stash to the canvas:** places the photo. It also stays in the stash.
- **Drag from the canvas to the stash:** removes the photo from the canvas only. It stays in the stash.
- **Delete on the canvas:** removes the photo from the canvas only.
- **Delete in the stash:** deletes the photo permanently.

## Facts from the code (2026-12-26)

Paths are below `frontend/src/app/features/editor/` if not given in full.

**A large part of the data model exists already:**

- A photo can be "not placed": its `props` are `{}` (`UnplacedProps`, `isPlaced()` in
  `frontend/src/app/core/models/photo.ts`). The backend creates each new photo with `{}`
  (`backend/internal/photo/service.go`, `createPhoto`) and accepts any JSON object as props in the layout save.
- The canvas and the page images already skip photos that are not placed (`scenePhotos` in `canvas/scene.ts`).
- So the stash can be the full photo list of the collage, and "on the canvas" = `isPlaced`. A new table or a
  migration is probably not necessary, because each photo is on the canvas at most once (see Decisions).
- Undo / redo stores the props of each photo (`layout-snapshot.ts`), so "remove from the canvas" can be undone.

**What is different today:**

- `arrangeAll` in `editor.store.ts` arranges **all** photos, also the photos that are not placed. "Only photos on
  the canvas" is a new rule.
- `applyImport` (import and upload) arranges all photos, or puts the new ones beside the page ("Keep layout").
  Each new photo is thus on the canvas immediately.
- `deletePhoto` in `editor.store.ts` (delete button of the selection toolbar) deletes the row and the file, after a
  confirm dialog. It cannot be undone. It also resets the uses of the photo as background image, centre photo and
  text fill.
- Photos that do not fit in a grid or center layout are placed beside the page (`arrange/beside-page.ts`). They
  are "placed", so a re-arrangement uses them.
- `resolveCentrePhotoId` (`arrange/center.ts`) uses the photo with the smallest id if no centre photo is set. This
  can be a photo that is not on the canvas.
- The editor has no list of the photos. The side panel is on the left (`settings-panel/`).
- `@angular/cdk/drag-drop` is in use already (`toolbar/selection-toolbar.ts`), so no new library is necessary for
  the drag. The canvas is Konva: a drop must be converted from screen px to page mm.

## Possible solution

- **Stash = view of all photos**, with a mark on the photos that are on the canvas. No new data model.
- **Remove from the canvas** = set the props to `{}` and commit (one undo step, no confirm dialog).
- **Delete in the stash** = the existing `deletePhoto` with its confirm dialog.
- **Re-arrange** = filter with `isPlaced`, unless "All photos from stash" is on.

## Decisions (developer, 2026-12-26)

- **A photo is on the canvas at most once.** The data model stays: one set of props per photo, no separate table
  for placements.
- **New photos (import, upload) go to the stash and also to the canvas.**
- **A photo that is removed from the canvas loses its look** (border, shadow, adjustment, rotation, crop). If it is
  placed again, it starts with the collage defaults. Undo still restores the look.

## Open questions (for the grilling)

1. How do new photos come to the canvas: as today (re-arrange, or beside the page with "Keep layout")? A
   re-arrangement after an import uses only the photos on the canvas plus the new ones?
2. If nothing is on the canvas and "All photos from stash" is off, what does re-arrange do: nothing, a hint, or
   use all photos?
3. Is "All photos from stash" a stored setting of the collage, or a choice for one re-arrangement only? A stored
   setting puts removed photos back on the canvas at each re-arrangement.
4. Where is the stash: a group in the side panel, a second panel on the right, or a strip below the canvas? Can
   the user collapse it?
5. Photos that do not fit on the page: beside the page as today, or back to the stash?
6. Size and position of a photo that is dropped on the canvas: at the pointer with ¼ of the page width (as beside
   the page)? Can a drop on an existing photo replace that photo?
7. What happens if the user drags a photo from the stash that is already on the canvas: nothing, or move it to the
   drop position?
8. Is there an alternative to the drag, for example a button "Add to canvas" (keyboard, touch, multi-selection)?

## To check in the research

- Drag from the Konva canvas to an HTML element: Konva moves the photo inside the canvas, so the stash must detect
  the pointer position at the end of the drag. During the drag, the photo is cut off at the canvas edge.
- Image size in the stash: only the full image file exists (`GET /api/collages/{id}/photos/{photoId}/file`), no
  small version. A stash with many large photos can be slow. A thumbnail endpoint is possibly necessary.
- Background image and text fill use a photo id and also work with a photo that is not placed. The pick mode for
  the text fill works only with a click on a placed photo; the stash can be a second source.
- Centre photo: define what happens if the centre photo is removed from the canvas, and let
  `resolveCentrePhotoId` use only the photos of the arrangement.
- Existing collages: all placed photos stay as they are. Photos that are not placed appear only in the stash.
- Storage quota: photos that are only in the stash also count.
- Texts of the confirm dialogs (delete, re-arrange, import) and the empty state "no photos" must match the new
  behaviour. Update `doc/architecture.md`.

## Related

- [selection-toolbar.md](done/selection-toolbar.md): delete button on the canvas.
- [arrangement-settings-dialog.md](done/arrangement-settings-dialog.md): place of the new option.
- [013-editor-sidebar-menu.md](done/013-editor-sidebar-menu.md): current structure of the side panel.
- [011-object-storage.md](011-object-storage.md): storage of the photo files.

## Next step

Answer the open questions with the developer (feature-workflow), then write the detailed plan.
