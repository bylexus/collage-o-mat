# Text always on top of photos

**Ticket/Source:** none (rough idea of the developer, 2026-12-26)
**Branch:** none
**Status:** done (tested by the developer, 2026-12-26)

## Decision (2026-12-26, replaces the idea below)

- Text behind photos stays possible ("Send to back"). The real problem: a re-arrangement can hide a text.
- Solution: each re-arrangement puts all texts in front of all photos; the order of the texts stays.
  Code: `raiseTextsAbovePhotos` in `editor.store.ts` (called by `arrangeAll`), `shiftToFront` in `z-order.ts`.
- Accepted: texts that are behind photos on purpose also come to the front on a re-arrangement.
- Rejected: texts always on top (removes a useful feature); a setting per text (not necessary now).

## Goal

Photos never hide a text. The page has two logical layers: photos below, texts above.

Developer's original wording: "text should always stay on top (e.g. 2 layers, photos, texts). now: text can be
hidden by photos."

## Facts from the code (2026-12-26)

Paths are below `frontend/src/app/features/editor/`.

- Photos and texts share one `z` scale (`z-order.ts`). `elementsByZ` in `canvas/scene.ts` sorts them together by
  `props.z` for drawing. The editor canvas (`canvas/collage-renderer.ts`) and the page images
  (`canvas/page-image-renderer.ts`) both use this function, so one change is sufficient for both.
- **How a text gets hidden:**
  - An arrangement gives the photos new `z` values from 0 up (`arrangeAll` in `editor.store.ts`), but the texts
    keep their old `z`. A text that was added when the collage had few photos can then be behind photos.
  - "Bring to front" on a photo puts it in front of all photos **and** texts (`zValues` returns both).
  - New photos beside the page get a `z` in front of all elements.
- The user can also hide a text on purpose: "Send to back" on a text puts it behind all photos.
- Frosted glass (`canvas/backdrop-blur.ts`) reads what is already drawn below a node. For this, all photos and
  texts must be on **one** Konva layer. So "2 layers" must be a sort order, not two Konva layers.

## Possible solution

- `elementsByZ`: all photos by `z`, then all texts by `z`.
- "Bring to front" and "Send to back" compare only elements of the same type: a photo with photos, a text with
  texts.
- The stored `z` values stay as they are, so no data migration is necessary.

## Open questions (for the grilling)

1. Is a text behind a photo still necessary in some cases, for example as a decoration below a photo with a
   transparent border? If yes: a setting per text (default: on top)?
2. Existing collages: a text that is behind a photo on purpose becomes visible after the change. Is this
   acceptable?
3. Is a rule for the arrangement alone sufficient (texts come to the front after each re-arrange), or must texts
   be on top at all times?

## To check in the research

- Crop mode raises its photo above all elements (`canvas/collage-renderer.ts`). This is probably still correct.
- Selection: a large text box on top can make it more difficult to click the photo below it.
- Thumbnails of existing collages: they show the old order until the editor makes a new one.
- Update the statements about the shared `z` in `doc/architecture.md`.

## Related

- [007-transparency-blur.md](007-transparency-blur.md): frosted glass and the one-layer rule.
- [selection-toolbar.md](selection-toolbar.md): "Bring to front" and "Send to back".
