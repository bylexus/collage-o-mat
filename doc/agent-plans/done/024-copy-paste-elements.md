# Duplicate canvas elements

**Ticket/Source:** none (idea of the developer from the planning of
[done/004-geometric-shapes.md](004-geometric-shapes.md), 2026-12-28; planned 2026-12-29)
**Branch:** none (work on `main`, no commits by the agent)
**Status:** done

## Goal

The user duplicates the selected element on the canvas (photo, text or geometric shape) with one action. The duplicate
has the same look and is a little moved, so that it does not cover the original completely. Before, a text or shape
had no copy function, and "Copy photo" in the stash copies a photo without its look.

The file name still says "copy-paste": the first idea was copy and paste, see the decision log.

## Scope

**In scope:** "Duplicate" for the selected photo, text or shape in the same collage: Ctrl/Cmd+D and a button in the
selection toolbar.

**Out of scope:** clipboard, copy and paste, other collages or browser tabs, helper lines, multi-selection, shared files
between photos, changes of "Copy photo" in the stash, backend changes, new libraries.

## Rough Architecture / Concept

Frontend only. A text or shape duplicate is a new element (new UUID) with the same props, a moved centre and a new front
`z`. A photo is on the canvas at most once (one `props` document per photo row), so a photo duplicate needs a new row
and file: the existing endpoint `POST /api/collages/{id}/photos/{photoId}/copy` makes them (it returns the photo with
`props = {}`), then the store places the copy with the full props of the original. Reason: smallest change, uses the
existing data model, undo and save path.

## Context for a new agent

- **Paths** (below `frontend/src/app/features/editor/` if not absolute):
  - `editor.store.ts`: `addText`, `addShape` (pattern for a new element), `copyPhoto` (HTTP copy, `copyingPhoto`
    signal, "Photo copied" message, used by the stash), `placeOnCanvas` (pattern for placing a photo), `addToStash`,
    `applyFrames`, `markManualChange`, `commit`, `zValues`; `z-order.ts`: `nextFrontZ`.
  - `editor.page.ts`: `handleKey`, `handleDeleteKey`, `deleteSelectedElement` (pattern for the shortcut and its
    conditions; `toolbarAnchor() === null` during a drag, rotation, resize and in crop mode); `editor.page.html`:
    three `<app-selection-toolbar>` blocks (photo, text, shape).
  - `delete-shortcut.ts`, `undo-shortcut.ts`, `platform.ts`: shortcut functions, labels, `primaryModifierKey()`.
  - `toolbar/selection-toolbar.{ts,html}`: buttons, outputs and labels.
  - `canvas/editor-canvas.ts`, `canvas/collage-renderer.ts`: `clientToPage`; the stage scale is px per mm.
  - `frontend/src/locale/messages.json` (extracted) and `messages.de.json` (German by hand).
- **Commands:** in `frontend/`: `npx ng build`; `npx ng extract-i18n --format json --output-path src/locale`.
- **Rules:** `AGENTS.md`, `doc/architecture.md`. UI texts English with i18n ids; German with Swiss spelling (no "ß").
- **Domain terms:** *stash* = side panel list of all photos of the collage; *placed* = the photo is on the canvas.

## Decision log

- **Function:** one action "Duplicate" (developer, 2026-12-29) — *Rationale:* there is no other real use of copy and
  paste. Rejected: Ctrl/Cmd+C and V, Copy and Paste buttons, paste into other collages or tabs.
- **Controls:** Ctrl/Cmd+D and an icon button (`content_copy`) in the selection toolbar, shortcut in the tooltip.
- **Offset:** 20 screen px right and down, converted to mm with the current zoom — *Rationale:* looks the same at each
  zoom and page size. Rejected: fixed mm; page px (1.7 mm at 300 DPI, too small).
- **Stacking:** in front of all elements, and selected. Rejected: directly above the original (needs new z values for
  other elements, and the duplicate can be hidden).
- **Undo of a photo duplicate:** the new photo stays in the stash; redo places it again. This is the current behaviour of
  the undo history. Rejected: delete of the row and file on undo.
- **Roles:** a duplicated text or shape uses the same fill photo (no file copy). The duplicate of the background or
  centre photo does not take over that role.
- **During a photo copy:** the button is disabled, a second shortcut does nothing. A held key (`event.repeat`) makes no
  further duplicate. The look and position are those at the time of the command.
- **Errors:** the existing error message (e.g. storage limit, 409); the canvas does not change. No success message.
- **Shortcut not active:** in form fields, dialogs, the side panel and popovers, during a drag, and in crop, swap and pick
  mode. The browser default (add bookmark) is blocked for this key, except in form fields and dialogs.
- **Re-arrange:** a photo duplicate is a manual change (the next re-arrange asks first); text and shape are not.
- **Work mode:** implementation in sub-agents; the developer tests once, after all steps (developer, 2026-12-29).

## Testing strategy

No automated tests (project rule). `npx ng build`, then the manual test of the developer.

## Steps

### Step 1 — Duplicate text and shape
- **Status:** done (reviewed 2026-12-29)
- **What:** store method, px to mm conversion in the canvas, toolbar button, shortcut, texts (English, German).
- **Acceptance criteria:** button and Ctrl/Cmd+D make a selected duplicate with the same look, 20 screen px right and
  down at each zoom, in front; one undo step; it is there after a reload; the shortcut follows the rules above.
- **Notes:** `EditorStore.duplicateText` / `duplicateShape` with the helper `movedToFront`; `EditorCanvas.screenToPageLength`;
  new file `duplicate-shortcut.ts`; `EditorPage.handleDuplicateKey` / `duplicateSelected`; i18n id
  `editor.toolbar.duplicate`. `isInControlArea` of `delete-shortcut.ts` is now exported.

### Step 2 — Duplicate photo
- **Status:** done (reviewed 2026-12-29)
- **What:** the same button and shortcut for a placed photo, with file copy, busy state and error case.
- **Acceptance criteria:** size, crop, rotation, mirror, border, shadow and adjustments are the same; the new photo is in
  the stash; undo and redo as in the decision log; over the storage limit an error shows and nothing changes; "Copy
  photo" in the stash works as before.
- **Notes:** `EditorStore.duplicatePhoto`; the HTTP copy, busy flag and error message moved from `copyPhoto` to the private
  `requestPhotoCopy`, used by both. The button is `disabledInteractive`, so its tooltip stays while it is disabled.

### Step 3 — Documentation
- **Status:** done (reviewed 2026-12-29)
- **What:** `doc/architecture.md`.
- **Acceptance criteria:** the documentation describes the final code.
- **Notes:** new entry "Duplicate" after "Copy photo".

## Landing page

No change: a small editor function, not a main feature.

## Open questions

None.

## Current state / Next action

Done. All steps are implemented, and the developer tested them on 2026-12-29. No next action.
