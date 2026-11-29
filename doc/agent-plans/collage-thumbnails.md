# Collage thumbnails in the collage list

**Ticket/Source:** none (rough idea of the developer, 2026-11-29)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

The collage list shows a small thumbnail of each collage. The app creates and updates the thumbnail
automatically. A new thumbnail on each save is too much work, so the update must happen less often.

Developer's original wording: "in the collage list, a small thumbnail of the collage should be displayed.
this is created / upated automatically. when exactly has to be defined: it will be too much to generate a
thumb on each save - so this has to be done either periodically (when something changed, e.g. all 1
minutes), or otherwise (e.g. on list load / thumb image request when the thumb is older than the last
collage change)"

## Current state (findings)

- The collage page is rendered only in the frontend, with Konva: the editor canvas and the offscreen
  export (`frontend/src/app/features/editor/canvas/page-image-renderer.ts`, used by the export dialog).
  The backend has no page renderer (it only processes single photos in `backend/internal/imaging/`).
- The editor saves the full layout with an auto-save (`AutoSaver`, `editor.store.ts`) through
  `PUT /api/collages/{id}/layout`.
- `Collage` has an `UpdatedAt` (`backend/internal/collage/model.go`).
- Collage list: `frontend/src/app/features/collages/collages.page.*`, API `GET /api/collages`.

## Key decision: where is the thumbnail rendered?

| Option | Pro | Contra |
|---|---|---|
| A. Frontend (editor) renders with `page-image-renderer` at small size and uploads it | Same look as editor/export, no new renderer, no new library | Only updates while the collage is open in an editor; needs all photos/fonts loaded (they are, in the editor) |
| B. Backend renders | Independent of the browser, works for list load / on request | Second renderer in Go (borders, shadows, adjustments, texts, fonts, blur …) — large work, will differ from the canvas |
| C. Backend with headless browser | Same renderer | New heavy dependency in the image, against "one small binary" |

Expected: option A. Then the "when" options below apply to the editor.

## When to update (to decide in the grilling)

- **Periodic in the editor:** when the layout changed since the last thumbnail, render + upload at most
  every N seconds (e.g. 60 s), after a successful save. Plus one final update when the editor is left
  (route leave / `visibilitychange`), if changed.
- **On leave only:** render once when the user leaves the editor. Simple, but lost if the tab is closed.
- **On request / list load (lazy):** server marks the thumbnail as stale (`thumbUpdatedAt < UpdatedAt`).
  With option A the server cannot render it, so the list can only show the stale thumbnail or a
  placeholder; the next editor visit renders it.
- Combination expected: periodic (throttled) + on leave; stale flag as fallback.

## Rough concept (option A)

- Backend: store the thumbnail as a file in the data dir (e.g. `<DATA_DIR>/thumbs/<collageId>.jpg` or
  `.webp`), with `ThumbUpdatedAt` on the collage.
  - `PUT /api/collages/{id}/thumbnail` (owner only, size/type limits, re-encode/validate on the server).
  - `GET /api/collages/{id}/thumbnail` (owner only, cache headers / version param from `ThumbUpdatedAt`).
  - Delete with the collage; copy on duplicate.
  - To decide: counts towards the storage quota or not (small, expected: not).
- Frontend:
  - Editor: throttled thumbnail job (render with `page-image-renderer` at a fixed max edge, e.g. 400 px,
    JPEG), not part of undo/redo, does not block the editor, errors only logged.
  - Collage list: show the thumbnail (placeholder when none), URL with version to bust the cache.
- Existing collages: no thumbnail until opened in the editor once (or a one-time generation — to decide).

## Open questions

- Confirm option A (frontend render) vs. backend render.
- Update trigger(s) and interval.
- Thumbnail size and format; aspect (page aspect or fixed box with letterbox/crop in the list)?
- Quota: count or not?
- Encrypted collages (see `encrypted-photos.md`): no thumbnail, or encrypted too?
- List layout: thumbnail in the current list or a change to a card/grid view?

## Next step

Grill the developer with the open questions (feature-workflow), then write the detailed plan.
