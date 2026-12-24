# Rotate photo within the frame

**Ticket/Source:** none (rough idea of the developer, 2026-12-06)
**Branch:** none (developer decision: work on `main`, no feature branch)
**Status:** done (2026-12-24)

## Goal

In crop mode (double-click on a photo, or the "Crop" button of the selection toolbar) the user can pan and
zoom the photo inside its frame. This feature adds rotation and mirroring of the photo inside the frame. The
frame itself does not rotate or change its size. Main use case: level the tilted horizon of a landscape
photo.

Original wording of the developer: "in frame edit mode (where the photo can be zoomed within a frame), a
photo should also have the possibility to be rotated (within the frame). useful e.g. if a landscape's
horizon needs to be corrected within the frame. free-form with snapping and h/v helper grid lines". Also
requested: rotate 90/180°, mirror horizontally / vertically.

## Scope

**In scope:**

- Free rotation (slider and degree field), 90° turns, horizontal and vertical mirror, reset, in crop mode.
- Helper grid in crop mode.
- Editor canvas, PNG/JPG export and thumbnail (all use `PhotoView`).
- Correct behaviour of pan, zoom, frame resize, swap photos and re-arrange with a rotated photo.

**Out of scope:**

- Rotation handle on the canvas for the photo inside the frame.
- Empty corners (the photo always fills the frame).
- Change of the frame size or frame aspect on a 90° turn.
- Rotation or mirror of the page background image (it shows the original photo, as for the adjustments).
- Automatic horizon detection, perspective correction.
- Change of the frame rotation and its snapping (`SelectionTransformer`).

## Rough Architecture / Concept

- **Model:** two new optional fields in `PhotoProps` (`core/models/photo.ts`):
  - `imageRotationDeg?: number`: clockwise rotation of the photo in the frame, (-180, 180]. Missing = 0.
  - `mirrored?: boolean`: the photo is mirrored left-right along its own axes **before** the rotation.
    Missing = false.
  - One flag is sufficient: a vertical mirror = horizontal mirror + 180°.
  - Photo props are not normalized on load, so readers must use defaults. The backend stores the JSON only:
    no migration, no backend change.
- **Meaning of `crop` with a rotation:** the centre of `crop` is the image point at the frame centre.
  `crop.width * widthPx` and `crop.height * heightPx` are the visible frame width and height in source px,
  measured along the **frame** axes, turned around that centre. At 0° this is exactly the present meaning.
  With a rotation, `x` / `y` can be negative and `width` / `height` can be greater than 1 (e.g. at 90°).
- **Fill rule:** the frame is always inside the rotated image. "Cover" = the largest crop that obeys this
  rule at the current angle. Zoom value = cover width / crop width (1..5), as now.
- **Drawing:** only `PhotoView` draws photos. The ghost image of crop mode uses the same placement.
- **Why:** the crop rectangle and all code that copies it stay valid, old data needs no change, and one
  drawing place covers editor, export and thumbnail.

### Math

Angle `t` = `imageRotationDeg`, image `W` x `H` px, visible size `w` x `h` in source px (`w / h` = frame
aspect `a`), `c = |cos t|`, `s = |sin t|`.

- Half extent of the frame along the image axes: `ex = (w*c + h*s) / 2`, `ey = (w*s + h*c) / 2`. (The mirror
  does not change it.)
- Fill rule: centre x in `ex..W-ex`, centre y in `ey..H-ey` (source px).
- Cover: `h = min(W / (a*c + s), H / (a*s + c))`, `w = a * h`. At `t = 0` this equals the present
  `coverCrop`.
- Frame vector to source vector: rotate by `-t`, then negate x if mirrored. Pan and the wheel zoom anchor
  must use this conversion.
- Drawing (Konva applies offset, then scale, then rotation): image node at the centre of the image area,
  `offset` = crop centre in source px, `scaleX = mirrored ? -k : k`, `scaleY = k`, `rotation = t`, with
  `k` = image area width in mm / width in source px of the drawn part. No Konva `crop` in this case.
- Polaroid: only the centred part of the crop with the aspect of the inner area is drawn (`coverPart`). It is
  a part of the crop with the same centre, so the fill rule stays valid.
- Mirror as the user sees it (frame axes); the crop centre does not change:
  - horizontal: `t -> -t`, toggle `mirrored`
  - vertical: `t -> 180 - t`, toggle `mirrored`

## Context for a new agent

- **Sources read:** `doc/architecture.md` (data model, photo look, frosted glass), `doc/development.md`
  (verification, translations).
- **Key files** (all below `frontend/src/app/`):

| Path | Role |
|---|---|
| `core/models/photo.ts` | `PhotoProps`, `NormalizedRect` |
| `features/editor/geometry/crop.ts` | `coverCrop`, `fullCrop`, `imageAspect` |
| `features/editor/geometry/transform.ts` | `applyFrameBox` (frame resize), `panCrop`, `zoomCrop`, `normalizeRotationDeg` |
| `features/editor/canvas/photo-view.ts` | Draws a photo: `showProps`, `showCrop`, `applySource`, `drawBorder`; adjusted copy has the source size |
| `features/editor/canvas/crop-mode.ts` | `CropMode`: session, pan, wheel zoom, slider zoom, ghost image, outline, commit |
| `features/editor/canvas/crop-mode-controls.ts` | Panel below the frame (now only the zoom slider) |
| `features/editor/canvas/editor-canvas.ts` | Hosts the panel; its position is clamped for the present panel size (`52px`, `92px`) |
| `features/editor/canvas/collage-renderer.ts` | Passes calls to `CropMode`; `commitFrame`, `syncCropMode` |
| `features/editor/canvas/scene.ts` | `sameGeometry`, `sameCrop` (decide if crop mode ends after undo, and if a change is reported) |
| `features/editor/swap-frames.ts` | `swapFrames`: new cover crop for the other frame |
| `features/editor/editor.store.ts` | `arrangeAll`, `keepLook` (keeps border, shadow, adjust on re-arrange), `updatePhotoProps` |
| `features/editor/arrange/` | Pure arrangement functions; they read only `widthPx` / `heightPx` (`ArrangePhoto`) |
| `features/editor/border-geometry.ts` | `borderLayout`, `coverPart` |
| `src/locale/messages.json`, `messages.de.json` (in `frontend/`) | i18n messages |

- **Existing patterns to follow:** slider with live `...Input` and `...Commit` outputs in
  `crop-mode-controls.ts`; `setZoom` / `commitZoom` in `crop-mode.ts`; optional prop `adjust` in `photo.ts`
  and `keepLook`.
- **Commands:**

```sh
make backend-run        # dev container: API on :8080
make frontend-serve     # dev container: http://localhost:4200
cd frontend && npx ng build                                              # verification
cd frontend && npx ng extract-i18n --format json --output-path src/locale  # after new UI texts
```

- **Environment:** dev container (`make dev-up && make dev-shell`), a user, a collage with landscape and
  portrait photos.
- **Rules:** no commit without a request of the developer. No new libraries. UI texts English with
  `i18n="@@editor.crop.<key>"` or `$localize`, German in `messages.de.json` (`ss`, never `ß`).
- **Domain terms:** frame = rectangle of a photo on the page; crop = visible part of the source image; cover
  = largest crop that fills the frame; ghost = semi-transparent full image around the frame in crop mode.
- **External references:** none used. Konva version: 10.9.1.

## Decision log

- **Empty corners:** the photo always fills the frame. *Rationale:* same rule as now. Rejected: permit empty
  corners (needs a decision about what shows there); fill with an off switch (more UI and state).
- **Zoom while rotating:** the zoom value stays constant; 1 = smallest zoom that fills the frame at the
  current angle. *Rationale:* rotation back to 0° gives the initial zoom without stored state. Rejected: zoom
  in only if necessary (stays zoomed in after a rotation back).
- **Snapping:** 0/90/180/270° within ±0.5°. *Rationale:* the frame rotation snaps within ±4°, which would
  block the usual horizon corrections of 1-3°. This replaces "same snap steps as the frame rotation" of the
  initial idea.
- **Control:** slider -45°..+45° in 0.1° steps plus a degree field. The angle is relative to the current
  quarter turn. *Rationale:* precise, works on touch. Rejected: rotation handle on the canvas, or both.
- **Alt/Option:** held while the slider moves = no snap (developer decision, same as the frame rotation).
  The degree field never snaps.
- **Grid direction:** parallel to the frame edges, also for a frame that is rotated on the page. Rejected:
  parallel to the page edges.
- **Grid look:** fine grid with square cells, approx. 8 cells on the longer side of the image area, thin
  light lines with a dark edge. **Always visible in crop mode** (developer decision). Rejected: only while
  rotating; rule of thirds.
- **Re-arrange:** keeps rotation and mirror, calculates a new crop (centred, zoom 1), and uses the turned
  aspect: nearest quarter turn 90/270° = width and height exchanged. Rejected: original aspect; reset.
- **Buttons:** rotate 90° left, rotate 90° right, mirror horizontally, mirror vertically, reset. Reset sets
  the angle to 0° and removes the mirror; the zoom value stays. 180° = 2 clicks. Rejected: reset that also
  resets zoom and position; no reset.
- **Rotation centre:** the frame centre. The image moves only as far as the fill rule needs.
- **Mirror direction:** along the frame axes, as the user sees the photo. *Rationale:* the angle changes its
  sign, so a corrected horizon stays level.
- **90° turn:** the frame keeps its size and aspect ("the frame itself does not rotate").
- **Swap photos and frame resize:** rotation and mirror stay with the photo; the crop uses the angle.
- **Undo:** one undo step per button click, slider release or degree field entry.
- **Drawing path:** photos at 0° and not mirrored keep the present Konva `crop` path. *Rationale:* existing
  collages and exports do not change.
- **Branch:** work on `main`.
- **Process:** all steps implemented in one go, the developer tests at the end (developer decision
  2026-12-24, replaces the review after each step).

## Testing strategy

No automated tests (project rule). The agent runs `npx ng build` in `frontend/`; the developer tests each
step manually.

## Steps

### Step 1 — Model, crop math, drawing, turn and mirror buttons

- **Status:** done (reviewed 2026-12-24)
- **What:**
  - `PhotoProps.imageRotationDeg`, `PhotoProps.mirrored` and one helper that reads them with defaults.
  - Crop functions with the angle: cover, clamp of the centre, pan, zoom, and "same zoom value at a new
    angle". Results at 0° must be the same as now. `zoomCrop` now assumes that the largest crop has its
    longer normalized side = 1; that is not valid with a rotation, so its limit must come from the cover crop.
  - `applyFrameBox` and `swapFrames` use the angle.
  - `sameGeometry` also compares rotation and mirror, so undo in crop mode ends crop mode as for a crop change.
  - `PhotoView.applySource` draws the rotated / mirrored image (also the adjusted copy). The placeholder of
    an image that is not loaded fills the image area without rotation. `drawBorder` sets position and size of
    the image node now; the node attributes must be correct after each change between both drawing paths.
  - `CropMode`: ghost image, pan and wheel zoom anchor with rotation and mirror; methods for turn, mirror and
    reset; each commits a pending zoom first and is then its own undo step.
  - Panel: zoom slider and the row with 5 icon buttons (tooltip, `aria-label`); adapt the position limits in
    `editor-canvas.ts`. German texts.
- **Acceptance criteria:**
  - Each button works; the frame is always filled and keeps its size; the ghost image lines up with the photo.
  - Pan follows the pointer 1:1 and stops at the image edges, also when turned and mirrored. Wheel zoom keeps
    the point below the pointer.
  - 4x rotate right = initial view. 2x the same mirror = initial view. Reset keeps the zoom value.
  - Undo/redo, page reload, collage duplicate, PNG/JPG export and thumbnail show the same result.
  - Correct with Polaroid border, photo corners, colour border, an adjustment (e.g. tint), a rotated frame,
    an edge resize and a photo swap.
  - Old collages look the same as before.
- **Notes:** `geometry/crop.ts` (`coverCrop` with rotation, `cropInsideImage`, `cosSin`), `geometry/transform.ts`
  (`panCrop`, `zoomCrop`, `cropZoom`, `reorientCrop`), new `geometry/image-orientation.ts`, new
  `canvas/image-placement.ts` (one placement for photo and ghost). The bounds of an oriented photo are fixed to
  the frame (`PhotoGroup.frameBounds`), because Konva ignores clips when it measures. Each rotation is
  calculated from the state after the last pan or zoom (`CropSession.base`), so 4 turns give the initial crop.

### Step 2 — Free rotation: slider and degree field

- **Status:** done (reviewed 2026-12-24)
- **What:**
  - Slider -45°..+45° (0.1° steps) and degree field in the panel, live preview, commit on release / change.
  - Snap to 0° (of the current quarter turn) within ±0.5° while the pointer drags the slider; `Alt`/`Option`
    held = no snap. No snap for keyboard steps on the slider: a 0.1° step from 0° would always go back to 0°.
  - `CropMode` keeps the quarter turn in its session while crop mode runs. Do not derive it from the total
    angle at each step: at ±45° the result is ambiguous and the slider thumb would jump to the other end.
  - Calculate each preview from the crop at the start of the gesture, so the image does not drift.
  - Slider events have no `altKey`: read the key state from pointer and key events.
  - If the slider snaps, the native thumb can be at another value than the state: set it again on release.
  - Degree field: an invalid or out-of-range value is not used; the field shows the last valid value again.
- **Acceptance criteria:**
  - A horizon tilted by 1-3° can be levelled with the slider alone. 0.3° works with `Alt` and with the field.
  - No empty corner at any angle and zoom; the zoom slider does not move while the photo rotates.
  - Slider to 10° and back to 0° gives the initial crop within one gesture.
  - One undo step per slider release. `Esc` ends crop mode and keeps the change.
  - With 90° turns the slider value stays; a mirror changes its sign.
- **Notes:** angles are rounded to 0.1°, also typed ones. The snap is in `CropModeControls`, not in `CropMode`.
  An entry in the degree field that is not confirmed (Enter, Tab, click elsewhere) is lost with `Esc`.

### Step 3 — Helper grid

- **Status:** done (reviewed 2026-12-24)
- **What:** grid lines on the image area (inner area with a Polaroid border) in the crop mode overlay, above
  the photo, parallel to the frame edges. Line width in screen px at each zoom. The lines do not listen, so
  pan and clicks work through them. Look: see the decision log.
- **Acceptance criteria:** visible in the full crop mode on light and dark photos; turns with a rotated frame,
  but not with the photo; hidden after crop mode; never in the export or the thumbnail.
- **Notes:** new `canvas/crop-grid.ts`, part of the `CropMode` overlay.

### Step 4 — Re-arrange

- **Status:** done (reviewed 2026-12-24)
- **What:** `arrangeAll` gives the arrangement functions exchanged `widthPx` / `heightPx` for photos whose
  nearest quarter turn is 90/270° (the functions in `arrange/` do not change). `keepLook` keeps
  `imageRotationDeg` and `mirrored` and calculates the cover crop for the new frame with the real image size
  and the angle. Photos without rotation keep the crop of the arrangement.
- **Acceptance criteria:** in the modes grid, center, heap and masonry, turned photos stay turned, mirrored
  photos stay mirrored, no empty corners; a landscape photo turned by 90° gets a portrait frame in masonry
  and heap (aspect "full"); photos without rotation are arranged as before.
- **Notes:** `asTurned` and `keepLook` in `editor.store.ts`; the functions in `arrange/` did not change.

### Step 5 — Documentation

- **Status:** done (reviewed 2026-12-24)
- **What:** update `doc/architecture.md` (crop meaning, rotation, mirror, crop mode, re-arrange, page
  background); set this plan to done and move it to `doc/agent-plans/done/`.
- **Acceptance criteria:** the developer has read and approved the text.
- **Notes:** `doc/architecture.md` updated, plan moved to `doc/agent-plans/done/`.

## Open questions

- None that block step 1.
- Known risk: a photo turned by 90° in a frame of the original aspect loses a large part of the image. This
  is a result of "the frame does not rotate"; the user can resize the frame or re-arrange.
- Known risk: on Windows and Linux, `Alt` can move the focus to the browser menu. Check in step 2.

## Current state / Next action

All steps are implemented and approved by the developer (2026-12-24). No open work, no temporary changes to
revert.
