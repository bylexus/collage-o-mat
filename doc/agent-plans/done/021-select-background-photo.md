# Select photos with a click on the canvas or in the stash (background, fills, swap)

**Ticket/Source:** none (feature description of the developer, 2026-12-27; scope extended 2026-12-31)
**Branch:** none (work on `main`, decided by the developer)
**Status:** done (2026-12-31)
**Builds on:** [done/page-background.md](page-background.md),
[done/005-image-fill-mask.md](005-image-fill-mask.md), [done/018-photo-stash.md](018-photo-stash.md),
[done/swap-photos.md](swap-photos.md), [done/004-geometric-shapes.md](004-geometric-shapes.md)

## Goal

1. **"Select photo" button for the page background.** Today, the user must select a photo on the canvas and click
   "Use as background" in its toolbar. In the future, the background section of the side panel also shows a "Select
   photo" button if no background photo is set. It works like "Select photo" of the text fill: click the button, then
   click a photo on the canvas.
2. **Photos of the stash as click targets.** Each function that needs a photo selection also accepts a click on a photo
   in the stash (tab "Photos"): page background, text fill, shape fill and photo swap.
3. **Automatic tab change.** The start of such a function opens the tab "Photos" of the side panel.

Developer's original wording: "select background photo: today, only a selected photo can be marked as background. as
the "select photo" for the text background, the left-side background menu should also show a "select photo" button, if
none is set (if one is set, there is already a "remove" button"), working the same way: select a photo by clicking on
it on the canvas. in addition, photo selection for backgrounds should also be possible in the photo stash: the click
target of a photo to select as background / text background can also be a photo from the stash."

Extension of the developer (2026-12-31): "swap a photo with another should also be possible by selecting a target photo
in the stash. in general, all functionalitites that need to select a photo should also include the stash photos. those
functionalities should automatically switch to the stash tab once started / selected."

"Text background" is the image fill of a text (`imageFill`, the photo in the letters).

## Scope

**In scope:**
- Buttons in the background section (type "Image"): "Select photo" without a photo, "Change photo" and "Remove image"
  with a photo.
- Pick mode for the page background, with cancel by Esc and by a second click on the button.
- Stash photos as targets for page background, text fill, shape fill and swap; photos on the canvas and photos that are
  only in the stash.
- Automatic change to the tab "Photos" when one of these functions starts.

**Out of scope:** changes to "Use as background" and "Set as centre" in the photo toolbar (they act on the
selected photo and need no second photo), backend changes, new libraries.

## Context for a new agent

Paths below `frontend/src/app/features/editor/`:

- **Pick mode today (text and shape fill):**
  - `editor.page.ts`: `pickElement` (`{ kind: 'text' | 'shape'; id }`), `picking` (true only while the element of the
    mode is selected), auto-end effect, `togglePickPhoto`, `pickFillPhoto`, `endModeOnEscape`, `endPick` (opens the
    "Edit text" or "Edit shape" popover again).
  - `editor.page.html`: `[pickMode]` and `(pickTarget)` of `app-editor-canvas`.
  - `canvas/collage-renderer.ts`: `setPickMode`, `onPickClick` (reports the photo id). It does not depend on an element.
  - `toolbar/selection-toolbar.html`: in pick mode a selected text or shape shows only the active button.
  - `fields/element-fill-fields.ts`: `canPickPhoto` is true only if a photo is on the canvas; else
    `fields/image-fill-fields.ts` disables the button and shows the hint `@@editor.imageFill.noPlacedPhoto`.
- **Swap mode today:**
  - `editor.page.ts`: `swapSourceId`, `swapping`, `canSwap` (a placed photo is selected and at least 2 photos are on the
    canvas), `swapHint`, `toggleSwap`, `swapWith`.
  - `editor.store.ts`: `swapPhotos` (one undo step; the centre photo setting follows) and `swapPlacedFrames`. Both do
    nothing if one of the photos is not placed.
  - `swap-frames.ts`: each photo gets the frame of the other (centre, size, rotation, z) with a new cover crop. Border,
    image rotation and mirror stay with the photo.

- **Page background:**
  - `settings-panel/background-settings-section.ts`: type `image` shows the thumbnail with "Remove image", or, without a
    photo, the hint `@@editor.settings.backgroundImageHint` ("Select a photo on the page and click "Use as
    background"."). Its parent is `settings-panel/collage-settings-panel`.
  - `editor.store.ts`: `useAsBackground(photoId)` sets type and photo in one undo step.
- **Fills:** `editor.store.ts`: `setTextFillPhoto(id, photoId)`, `setShapeFillPhoto(id, photoId)`.
- **Stash:** `photo-stash/photo-stash.ts` / `.html` (presentational). Photos on the canvas have a button that covers the
  cell (`selectPhoto`). Photos that are not on the canvas have no click action, only drag. Each cell has a menu: "Add to
  canvas" (only if not placed), "Copy photo", "Delete photo". A photo that is not placed has `props = {}`: no frame and
  no look. "Remove from canvas" also sets `props = {}`, so the look is lost (undo restores it).
- **Side panel:** tabs "Settings" and "Photos" (`sidebarTab` in `editor.page.ts`); both contents stay in the DOM.
  The panel can be closed (`sidebarOpen`). On small touch devices it lies over the canvas (`sidebarOverlay`) and is
  closed at the start, so an open panel hides a part of the canvas targets.
- **Not placed photos:** page background, text fill and shape fill use a photo id and also work with a photo that is not on the
  canvas (decision log of `018-photo-stash.md`, where the stash as a source was out of scope).
- **Rules:** UI texts English with i18n ids `@@editor.*`, German text in `frontend/src/locale/messages.de.json` (Swiss
  spelling); extraction command in `doc/development.md`.

## Rough Architecture / Concept

- **Two modes stay in `editor.page.ts`:** pick mode and swap mode. The pick target (`pickElement` today) gets the kind
  `background` in addition to `text` and `shape`. *Why:* the canvas has other click rules for the swap (the source photo
  is no target, texts block the click), so one merged mode would not be simpler.
- **One start and one end function for the side panel, used by all modes:** the start opens the panel and the tab
  "Photos"; the end closes the panel only if it covers the canvas and the start has opened it.
- **Stash:** `PhotoStash` stays presentational. In the selection mode it gets the hint text and the excluded photo (swap
  source) as inputs and emits the picked photo id or the cancel. The page sends the id to the active mode.
- **Swap with a photo that is not placed:** `swapPhotos` in `editor.store.ts` handles it; the frame and crop logic of
  `swap-frames.ts` is used again. No backend change and no new field.

## Decision log

- **Look after a swap with stash photo B:** B gets the frame (centre, size, rotation, z), the own border and the own
  shadow of A, and a cover crop centred on its image. Not copied: colour adjustments, rotation in the frame, mirror.
  *Rationale:* B replaces A in the same design; the other values belong to the image. Rejected: collage defaults, full
  look of A.
- **Photo A after this swap:** only in the stash, `props = {}` (look lost, undo restores it), as "Remove from canvas".
  One undo step. B is selected. *Rationale:* the user can swap again or change the crop. Rejected: no selection.
- **Centre photo:** if A is the centre photo, B becomes the centre photo, as in the swap of two placed photos. A swap
  is a manual layout change.
- **Swap of two placed photos** (target clicked on the canvas or in the stash): as before, A stays selected.
- **Tab:** the start opens "Photos"; it stays open after the selection or cancel. Rejected: restore the old tab.
- **Closed panel:** the start opens it. If it covers the canvas (small touch devices) and was closed before, it closes
  at the end of the mode. The user can close it during the mode; the mode continues. Rejected: stays open, not opened.
- **Hint:** bar at the top of the tab "Photos" with a text for the function (background, letters, shape, swap) and a
  "Cancel" button. Rejected: bar above the canvas, only highlighted photos.
- **Background section with a photo:** "Change photo" and "Remove image", as the fills. Rejected: only "Remove image".
- **Canvas selection at the start of the background selection:** cleared. Rejected: keep it with a hidden toolbar.
- **Stash in the mode:** each photo is a click target, also a placed one; drag and photo menus are off. In the swap
  mode the source photo is no target.
- **Manual change to the tab "Settings":** the mode stays active; a second click on the active button cancels it.
- **End of the background mode:** photo picked, Esc, "Cancel", second click, an element is selected (e.g. "Add text"), or
  the background type is no longer "Image" (e.g. undo).
- **Conflict:** the start of one mode ends the other one.
- **Availability:** background and fills need at least one photo in the collage (else disabled with a hint); swap needs
  a selected placed photo and a second photo in the collage, placed or not.
- **Invalid gradient angle (old problem, fixed on request of the developer):** `commitBackground` in
  `background-settings-section.ts` checks the angle only for the linear gradient. Before, a change to another fill with an
  invalid angle was shown but not committed, so "Select photo" did nothing. The invalid angle is dropped.
- **Accordion of the side panel (found in the test, not part of the feature):** closed groups kept their empty space in
  the desktop app. WebKit of macOS 27.3 gives a grid row of `0fr` the height of its content, and Angular Material 22.2.6
  closes the panels with it. Corrected with `minmax(0, 0fr)` / `minmax(0, 1fr)` in `frontend/src/styles.scss`.
- **Review:** the developer approved all steps in one run and tests at the end (2026-12-31).

## Landing page

No change: this is an improvement of existing functions, no new main feature, photo source or arrangement mode.

## Testing strategy

No automated tests (no backend change; the frontend has none). After each step `cd frontend && npx ng build` must pass
without missing translations. The developer tests manually at the end. The plan is "done" only after this test.

i18n extraction: `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, then add the German texts
to `src/locale/messages.de.json` (each step adds its own texts).

## Steps

### Step 1: Stash as source for the text and shape fill
- **Status:** done (reviewed 2026-12-31)
- **What:** selection mode of `PhotoStash` with the bar; opening of panel and tab; the fill button is available if the
  collage has a photo.
- **Acceptance criteria:** a photo that is only in the stash can become text and shape fill and stays in the stash; a
  placed photo can also be picked in the stash; no drag and no menu in the mode; keyboard operation and "Cancel" work;
  the selection on the canvas works as before.
- **Notes:** `PhotoStash` inputs `selectionHint`, `excludedPhotoId`, outputs `pickPhoto`, `cancelSelection`. `editor.page.ts`:
  `stashSelectionHint`, `openStashForSelection`, `restoreSidebarAfterSelection` (called by an effect when the hint
  becomes `null`, so for each way the mode ends), `cancelMode` (Esc and "Cancel").

### Step 2: Page background
- **Status:** done (reviewed 2026-12-31)
- **What:** pick target `background`; "Select photo" / "Change photo" in the background section with active state and hint.
- **Acceptance criteria:** a click on a photo on the canvas or in the stash sets the background in one undo step; each way
  to cancel changes nothing; no edit popover opens at the end.
- **Notes:** Type `PickTarget`, `togglePickBackground`, `pickingBackground` in `editor.page.ts`. The buttons are one below the other
  beside the thumbnail. The start does nothing if the committed background type is not "Image".

### Step 3: Swap with a stash photo
- **Status:** done (reviewed 2026-12-31)
- **What:** `swapPhotos` for a photo that is not placed; `canSwap` and hints; stash as target of the swap mode.
- **Acceptance criteria:** see the decision log; one undo step restores both photos with the look of A; a swap of two
  placed photos works as before.
- **Notes:** `takeOverFrame` in `swap-frames.ts`, `replaceWithStashPhoto` in `editor.store.ts`, `pickStashPhoto` in
  `editor.page.ts` (sends a stash click to the active mode).

### Step 4: Documentation
- **Status:** done (reviewed 2026-12-31)
- **What:** `doc/architecture.md` (photo stash, image fill, page background, swap); check of all German texts.
- **Acceptance criteria:** the docs agree with the code; build without missing translations.
- **Notes:** New section "Photo selection (pick and swap mode)" in `doc/architecture.md`; other sections link to it.

## Open questions

None.

## Current state / Next action

Done: all steps are implemented and tested by the developer (2026-12-31). No next action.
