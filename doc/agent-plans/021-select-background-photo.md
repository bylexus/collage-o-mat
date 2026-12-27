# Select the background photo with a click (canvas and stash)

**Ticket/Source:** none (feature description of the developer, 2026-12-27)
**Branch:** none
**Status:** planning (draft from the description and the code; grilling not done)
**Builds on:** [done/page-background.md](done/page-background.md),
[done/005-image-fill-mask.md](done/005-image-fill-mask.md), [done/018-photo-stash.md](done/018-photo-stash.md)

## Goal

1. **"Select photo" button for the page background.** Today, the user must select a photo on the canvas and click
   "Use as background" in its toolbar. In the future, the background section of the side panel also shows a "Select
   photo" button if no background photo is set. It works like "Select photo" of the text fill: click the button, then
   click a photo on the canvas.
2. **Photos of the stash as click targets.** During the photo selection for the page background or for a text fill, the
   user can also click a photo in the stash (tab "Photos").

Developer's original wording: "select background photo: today, only a selected photo can be marked as background. as
the "select photo" for the text background, the left-side background menu should also show a "select photo" button, if
none is set (if one is set, there is already a "remove" button"), working the same way: select a photo by clicking on
it on the canvas. in addition, photo selection for backgrounds should also be possible in the photo stash: the click
target of a photo to select as background / text background can also be a photo from the stash."

"Text background" is the image fill of a text (`imageFill`, the photo in the letters).

## Scope

**In scope:**
- Button "Select photo" in the background section (type "Image", no photo set).
- Pick mode for the page background, with cancel by Esc and by a second click on the button.
- Stash photos as targets of the pick mode, for page background and text fill; photos on the canvas and photos that are
  only in the stash.

**Out of scope (proposal):** changes to "Use as background" in the photo toolbar (it stays), pick from the stash for the
swap mode or the centre photo, backend changes, new libraries.

## Context for a new agent

Paths below `frontend/src/app/features/editor/`:

- **Pick mode today (text fill only):**
  - `editor.page.ts`: `pickTextId`, `picking` (true only while the text of the mode is selected), auto-end effect,
    `togglePickPhoto`, `pickFillPhoto`, `endModeOnEscape`, `endPick` (opens the "Edit text" popover again).
  - `editor.page.html`: `[pickMode]` and `(pickTarget)` of `app-editor-canvas`.
  - `canvas/collage-renderer.ts`: `setPickMode`, `onPickClick` (reports the photo id). It does not depend on a text.
  - `toolbar/selection-toolbar.html`: in pick mode a selected text shows only the active button.
- **Page background:**
  - `settings-panel/background-settings-section.ts`: type `image` shows the thumbnail with "Remove image", or, without a
    photo, the hint `@@editor.settings.backgroundImageHint` ("Select a photo on the page and click "Use as
    background"."). Its parent is `settings-panel/collage-settings-panel`.
  - `editor.store.ts`: `useAsBackground(photoId)` sets type and photo in one undo step.
- **Text fill:** `editor.store.ts`: `setTextFillPhoto(id, photoId)`.
- **Stash:** `photo-stash/photo-stash.ts` / `.html` (presentational). Photos on the canvas have a button that covers the
  cell (`selectPhoto`). Photos that are not on the canvas have no click action: only drag, "Add to canvas" and delete.
- **Side panel:** tabs "Settings" and "Photos" (`sidebarTab` in `editor.page.ts`); both contents stay in the DOM.
- **Not placed photos:** page background and text fill use a photo id and also work with a photo that is not on the
  canvas (decision log of `018-photo-stash.md`, where the stash as a source was out of scope).
- **Rules:** UI texts English with i18n ids `@@editor.*`, German text in `frontend/src/locale/messages.de.json` (Swiss
  spelling); extraction command in `doc/development.md`.

## Rough Architecture / Concept (proposal)

- **One pick mode with a target:** replace `pickTextId` with a pick target, `{ kind: 'text'; id }` or
  `{ kind: 'background' }`. A picked photo id, from the canvas or the stash, goes to one handler, which calls
  `setTextFillPhoto` or `useAsBackground` and ends the mode.
- **End of the mode:** text target: as today (the text is no longer selected). Background target: photo picked, Esc,
  second click on the button, or the background type is no longer "Image" (e.g. undo).
- **Conflicts:** swap mode and pick mode were never on together, because they need different selections. The background
  target needs no selection, so the start must end the swap mode, and the other way round.
- **Stash:** new input `pickMode`. When it is on, each cell is one button that emits `pickPhoto`; drag, add and delete
  are off, and the cells are highlighted as targets.

## Open questions (for the grilling)

1. Does the start of the pick mode change to the tab "Photos" automatically, or does the user change the tab? Does the
   tab "Settings" come back after the pick?
2. Is a "Select photo" button (replace) also necessary if a photo is set, or only "Remove image" as today?
3. Does the hint text stay below the button, with a new text?
4. How does the user see that the pick mode is on: only the active button, or also a hint on the canvas? The button is
   not visible while the tab "Photos" is open.
5. Does the current selection on the canvas stay when the pick mode for the background starts?
6. What occurs if the collage has no photos: is the button disabled?

## Steps (draft)

### Step 1: Pick mode with a target, button in the background section
- **Status:** todo
- **What:** pick target in `editor.page.ts`; "Select photo" button in the background section; Esc, second click and
  auto-end; swap mode and pick mode exclude each other.
- **Acceptance criteria:** a click on a canvas photo sets the page background in one undo step; cancel changes nothing;
  the photo selection of the text fill works as before.

### Step 2: Stash photos as targets
- **Status:** todo
- **What:** pick mode of the stash for both targets.
- **Acceptance criteria:** a photo that is only in the stash can become page background and text fill and stays in the
  stash; a photo on the canvas can also be picked in the stash; no drag, add or delete during the pick mode; keyboard
  operation is possible.

### Step 3: Texts and documentation
- **Status:** todo
- **What:** German translations; update `doc/architecture.md` if it describes the pick mode or the stash.
- **Acceptance criteria:** `npx ng build` passes without missing translations.

## Testing strategy

No automated tests (project rule). After each step `cd frontend && npx ng build` must pass; then the developer tests
manually.

## Current state / Next action

Draft written, no code changed. Next: grill the developer about the open questions (feature-workflow), then finalize
the concept and the steps.
