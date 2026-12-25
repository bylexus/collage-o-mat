# Frame ratio

**Ticket/Source:** none (rough idea of the developer, 2026-12-25)
**Branch:** none (work on `main`)
**Status:** done (tested by the developer 2026-12-25)

## Goal

The user can give the frame of one photo, or of all photos, a predefined or custom ratio with one action.

Developer's original wording: "set photo frame sizes from predefined relation sets: 1:1, 2:3, 3:4, 16:9,
16:10, 4:5, custom (both in individual photo / globally)". Later change by the developer: the ratio is not a
collage setting. It is applied one time to all photos, and Re-arrange can overwrite it.

## Scope

**In scope:**

- Ratios: Original, 1:1, 2:3, 3:4, 4:5, 16:9, 16:10, Custom (width : height).
- Orientation: Auto / Landscape / Portrait for the presets (not for Original, 1:1 and Custom).
- One photo: popover of the selection toolbar. All photos: part in the collage settings panel.

**Out of scope:**

- Stored ratios (collage or photo), and a lock of the ratio for the edge handles.
- Changes to the arrangement modes, also the ratio setting of Random heap (`HeapAspect`).
- Ratio of the visible photo inside a border.
- Backend changes, DB or settings migration.

## Rough Architecture / Concept

- **Pure ratio module** (new, `geometry/frame-ratio.ts`): types, presets, target ratio of a photo, new props of
  a photo with a ratio, and detection of the current ratio.
- **Shared form fields** (new, `fields/frame-ratio-fields.ts`), used by the popover section and by the settings
  panel part.
- **Store:** `setPhotoFrameRatio(id, ratio)` and `applyFrameRatioToAll(ratio)`. They write normal photo props
  (`widthMm`, `heightMm`, `crop`).
- **Why:** the result is a normal frame, so canvas, export, thumbnail, undo, auto-save and arrangements need no
  change. No new library.

**Calculation** for a placed photo with the frame `w` × `h`:

1. Image size as it looks in the frame: `turnedImageSize(photo, imageOrientation(props).rotationDeg)`.
2. Target ratio `r` (width / height):
   - Original: width / height of the turned image.
   - Preset with the long : short value `p` (1:1 = 1): landscape `p`, portrait `1 / p`. Auto: landscape if
     the turned image has width >= height, else portrait.
   - Custom: entered width / entered height, exactly as entered.
3. If `w / h` is equal to `r` (small tolerance): no change, no undo step.
4. New size with the same area `A = w × h`: width = `sqrt(A × r)`, height = `sqrt(A / r)`.
5. `applyFrameBox(props, { cxMm, cyMm, widthMm, heightMm, rotationDeg }, photo image size, false)`. It keeps
   centre and rotation, applies the minimum side of 1 mm, and makes a new cover crop around the current crop
   centre. The other props (border, shadow, adjustment, image rotation, mirror, z) stay.

## Context for a new agent

**Sources read (content summary):**

- `AGENTS.md`: Angular 22 (standalone, signals), Angular Material, Konva; no commits without request; no new
  libraries; UI texts English + i18n; no automated tests.
- `doc/architecture.md`, "Data model": photo look, image rotation and mirror in the frame, domain terms.
- Code of the arrangements: Grid, Masonry and the lanes of Center make frames that fill their cells or lines, so
  they set the ratio of each frame. Random heap has its own ratio setting (`full`, `3:2`, `4:3`, `1:1`, `5:4`).

**Key files** (below `frontend/src/app/features/editor/`):

| Path | Role |
|---|---|
| `geometry/transform.ts` | `applyFrameBox`, `FrameBox`, `ImageSize` |
| `geometry/crop.ts` | `coverCrop`, `imageAspect` |
| `geometry/image-orientation.ts` | `turnedImageSize` |
| `editor.store.ts` | `editPlacedPhoto` (one photo: edit, `markManualChange`, `commit`), `applyFrames`, `applyDefaultBorderToAll` (pattern for all photos) |
| `toolbar/selection-toolbar.{ts,html}` | `ToolbarPopoverId`, popover buttons, `@switch` of the popover sections, outputs |
| `photo-panel/` | Popover sections of a photo (new: `photo-frame-ratio-section.ts`) |
| `fields/` | Shared form fields (`number-field.ts`, `control-value.ts`, `sync-from-input.ts`) |
| `settings-panel/collage-settings-panel.{ts,html}` | Panel with the parts Page, Appearance, Arrangement; outputs `applyBorderToAll`, `applyShadowToAll` |
| `editor.page.html` | Connects the toolbar and the panel to the store |
| `../../../locale/messages.json`, `messages.de.json` | Extracted source texts, German texts |

**Existing patterns to follow:**

- Popover: button, `ToolbarPopoverId`, section and output of `photoShadow` (`PhotoShadowSection`).
- Shared fields with an owner-made form group: `fields/border-fields.ts` (`borderFormGroup`, limits,
  `limitValidators` from `shared/number-limits`).
- "Apply to all photos": `applyBorderToAll` from `appearance-settings-section.ts` to the store.

**Commands:**

```sh
cd frontend && npx ng build
cd frontend && npx ng extract-i18n --format json --output-path src/locale   # updates messages.json
make backend-run       # dev container: API on :8080
make frontend-serve    # dev container: http://localhost:4200
```

**Environment:** dev container (`make dev-up && make dev-shell`), a user account, a collage with square,
landscape and portrait photos.

**Domain terms:** *frame* = rectangle of a photo on the page (the border is inside the frame); *placed photo* =
photo with a frame on the page (`isPlaced`); *cover crop* = largest part of the photo that fills the frame;
*Re-arrange* = an arrangement mode sets all frames again.

**Related:** [009-border-photo-radius.md](009-border-photo-radius.md) (corner radius) also changes the editor.
It is committed (`d28f4c5`).

**External references:** none.

## Decision log

- **Global ratio:** one-time action on all photos, nothing is stored. — *Rationale:* developer's decision.
  Accepted effect: Re-arrange sets the ratios again as the layout needs them. *Rejected:* a collage setting with
  an own ratio per photo (first selected, then withdrawn by the developer); a setting per arrangement mode.
- **Orientation:** Auto (follows the photo) with an override Landscape / Portrait. — *Rejected:* always
  automatic; ratios exactly as written with both directions in the list.
- **Apply:** reshape in place: centre, rotation and area stay. Accepted effect: frames can overlap or have new
  gaps. — *Rationale:* a layout made by hand is kept. *Rejected:* re-arrange immediately.
- **Original:** extra entry with the ratio of the photo. — *Rationale:* the way back after a ratio was applied.
- **Custom:** two numbers, used exactly as entered; the orientation select is hidden. — *Rejected:* orientation
  as for the presets.
- **Borders:** the ratio is that of the outer frame, with the border. Accepted effect: with a Polaroid the
  visible photo has a different ratio, and Original still crops it a little. *Rejected:* ratio of the visible photo.
- **Location:** one photo = popover of the selection toolbar; all photos = part "Frame ratio" in the settings
  panel. — *Rejected:* "Apply to all photos" in the popover; both places.
- **Popover behaviour:** a selection applies immediately, without an Apply button. A custom number applies when
  it is committed (as the other number fields). When it opens, it shows the entry that agrees with the frame.
- **Panel behaviour:** the fields change nothing; only the button "Apply to all photos" does. No confirmation,
  because undo is available. The button is disabled without placed photos or with invalid custom numbers.
- **Custom limits:** 0.1 to 100 for each number, decimals allowed.
- **Crop:** cover crop around the current crop centre; the crop zoom goes back to the minimum.
- **Undo:** one step per action, also for all photos.
- **Branch:** none, work on `main`.

## Testing strategy

No automated tests (project rule). `cd frontend && npx ng build` after each step, then a manual test by the
developer.

## Steps

### Step 1 — Ratio of one photo

- **Status:** done (reviewed 2026-12-25)
- **What:**
  - `geometry/frame-ratio.ts`: types, presets, limits, target ratio, new props (see calculation), detection of
    the current ratio with a tolerance. Order of the detection: Original, then the presets with their
    orientation (Auto if Auto gives the same result), else Custom with the values of the frame (rounded).
  - `fields/frame-ratio-fields.ts`: select "Ratio", select "Orientation" (only for presets, not 1:1), two number
    fields for Custom.
  - `photo-panel/photo-frame-ratio-section.ts` and a toolbar button "Frame ratio" with its popover.
  - `editor.store.ts`: `setPhotoFrameRatio`, connected in `editor.page.html`.
  - i18n: extract the texts, add the German texts ("Seitenverhältnis").
- **Acceptance criteria:**
  - Each preset gives the exact ratio. Centre, rotation and area of the frame stay, and the photo is not distorted.
  - Auto: a landscape photo gets a landscape frame, a portrait photo a portrait frame. A photo turned by 90° in
    its frame counts as it looks. Landscape / Portrait force the direction.
  - Original shows the whole photo (without a border and without a fine image rotation).
  - Custom 5 : 7 is portrait, 7 : 5 is landscape. Invalid numbers change nothing.
  - The popover shows the current ratio when it opens, also after a change with the edge handles.
  - Border, shadow, adjustment, image rotation and mirror stay. Undo/redo and reload work.
  - The same ratio again gives no new undo step.
- **Notes:** Implemented as planned. Details decided during the step:
    - While the popover is open, the selection of the user stays if the frame agrees with it (Custom 3 : 4 does not
      jump to the preset 3:4, Landscape does not jump to Auto).
    - A detected custom ratio is shown with the shorter side = 1 (e.g. 1.304 : 1), because the frame size in mm can
      be above the limit of 100. A switch to Custom starts with the current frame ratio and changes nothing.
    - Tolerance for "same ratio": 0.1 %. If a side would be below 1 mm, both sides grow, so the ratio stays exact.
    - `fields/control-value.ts` does not follow a selection by the user (only model changes), so the fields use
      `valueChanges` for the ratio kind.
    - Agent test in the browser: presets, orientation, custom, invalid number, Escape, undo, edge handle, photo
      turned by 90°. Not tested in the browser: turned frame, own border / shadow / adjustment / mirror, export.

### Step 2 — Ratio of all photos

- **Status:** done (reviewed 2026-12-25)
- **What:**
  - Part "Frame ratio" in the settings panel below "Arrangement", with the shared fields and the button "Apply to
    all photos". Start values: Original, Auto.
  - `editor.store.ts`: `applyFrameRatioToAll` for all placed photos: one commit, marked as a manual change.
  - i18n as in step 1.
- **Acceptance criteria:**
  - A change of the fields alone changes no photo. The button changes all placed photos, in one undo step.
  - Auto: each frame follows its photo. Custom: all frames get the same shape.
  - Re-arrange sets the frames as before this feature, and asks first after "Apply to all photos".
  - The button is disabled without placed photos or with invalid custom numbers.
- **Notes:** Implemented as planned (`settings-panel/frame-ratio-settings-section.ts`). Agent test in the browser:
    fields alone change nothing, one undo step, redo, custom, disabled button with an invalid number, Re-arrange asks
    first. Not tested in the browser: collage without placed photos.

### Step 3 — Documentation

- **Status:** done (reviewed 2026-12-25)
- **What:** `doc/architecture.md`: new part "Frame ratio" in "Data model" (action, nothing stored, outer frame,
  area stays), tables of the frontend folders if necessary. Set this plan to done and move it to
  `doc/agent-plans/done/` after the developer test.
- **Acceptance criteria:** the developer reads the changes; the text describes the current state.
- **Notes:** `doc/architecture.md` is updated. The plan is moved to `done/`.

## Open questions

- None.

## Current state / Next action

All steps are done and tested by the developer. No open work.
