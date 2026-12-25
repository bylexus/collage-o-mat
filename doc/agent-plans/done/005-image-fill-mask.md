# Image fill for text (mask)

**Ticket/Source:** none (rough idea of the developer, 2026-12-06; planned 2026-12-25)
**Branch:** none (working tree of `main`, not committed)
**Status:** done (2026-12-25)

## Goal

The letters of an overlay text can show a photo of the collage instead of a colour or a gradient: the text
is a mask, and only the image area inside the letters is visible. The image has an own opacity.

Developer's original wording: "text / geometry shapes (see geometry plan file) should support an image as
background, so that the text/shape acts as a mask (e.g. letters filled with the image). including
transparency of the image"

## Scope

**In scope:** image fill of overlay texts: select the photo by a click on the page, zoom, position, opacity,
blur behind transparent letters, export, thumbnail, duplicate, undo / redo, German texts.

**Out of scope:** geometric shapes (they do not exist yet; [004-geometric-shapes.md](../004-geometric-shapes.md)
adds the image fill to them later with the same types), photo borders and Polaroid cards, photos that are
hidden from the page, a separate upload for fill images, a crop mode for the letters on the canvas.

## Rough Architecture / Concept

- **Data:** `TextProps` extends `TextFillSettings`: fill type `color | gradient | image` plus an `imageFill`
  object (`ImageFillSettings`). The values of all types are kept. `FillSettings` (borders) stays unchanged,
  so borders cannot get the type `image`. The props are JSON: no database migration; old texts get the
  default values on load (`normalizeText`).
- **Rendering:** `TextView` fills the `Konva.Text` with a pattern (`fillPatternImage`, `fillPriority:
  'pattern'`), scaled so that the image covers the visible text. The opacity is the node opacity of `text`:
  with a transparent fill the outline is drawn by the separate `ring` group, so the opacity changes only the
  fill and its shadow. *Why:* one code path for editor, export and thumbnail, no new library, no image copy.
- **Selection:** a pick mode for photos with the same structure as the swap mode.
- **Backend:** only "Duplicate collage" changes the photo id in the text props.

## Context for a new agent

- **Key files** (frontend paths below `frontend/src/app/`):
  - `core/models/collage.ts` — `FillSettings`, `ImageFillSettings`, `TextFillSettings`, normalizers
  - `core/models/text.ts` — `TextProps`; `features/editor/text-props.ts` — defaults, normalize, compare
  - `features/editor/fill.ts` — pure fill helpers (transparent, compare, glass fade)
  - `features/editor/geometry/image-fill.ts` — crop of the image for the letters, limits
  - `features/editor/canvas/text-view.ts` — Konva nodes of a text; `canvas/scene.ts` — renderer input
  - `features/editor/canvas/collage-renderer.ts`, `canvas/editor-canvas.ts` — editor canvas, image cache,
    swap mode (pattern for the pick mode)
  - `features/editor/canvas/page-image-renderer.ts` — export and thumbnail
  - `features/editor/text-panel/text-edit-section.*` — "Edit text" popover; `toolbar/selection-toolbar.*`
  - `features/editor/editor.page.*`, `editor.store.ts`, `layout-snapshot.ts` (undo)
  - `backend/internal/collage/duplicate.go` — duplicate with photo id remap
- **Pattern to copy:** the page background image (`PageBackgroundView`, `sceneBackground`,
  `loadBackgroundImage`) and the swap mode (`swapSourceId` in `editor.page.ts`, `setSwapMode`).
- **Commands:** `cd backend && go build ./... && go vet ./...`; `cd frontend && npx ng build`;
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, then add the German texts to
  `src/locale/messages.de.json`. The dev app runs in the container `collage-o-mat-dev-1` (UI port 4200).
- **Versions:** Konva 10.9.1. `Shape._setFillPatternTransform` applies pattern position, rotation, scale and
  offset with `CanvasPattern.setTransform`; Konva patterns have no opacity of their own.

## Decision log

- **Scope:** text only — *Rationale:* shapes do not exist yet. Rejected: wait for shapes; also borders.
- **Image source:** a photo of the collage, selected by a click on the page ("Select photo"); the photo stays
  on the page, as with the page background — *Rationale:* developer's decision. Rejected: hidden photos,
  separate fill image.
- **Pick flow:** the button closes the popover and starts the pick mode; a click on a photo sets it and opens
  the popover again; the text stays selected. Texts do not block the click (a photo below a text can be
  selected). Esc or a click on the active toolbar button cancels. A new photo resets zoom and position.
- **Position:** cover, centred at the start, with sliders for zoom and horizontal / vertical position.
  Rejected: fixed centre (no control over the visible part), crop mode on the canvas (much more work).
- **Look:** the original photo without its adjustments, rotation and mirror — as the page background.
- **Opacity:** 0–100 %; the page shows through, the existing blur slider is available below 100 %. Rejected:
  text colour below the image.
- **No image** (none selected, deleted, still loading): the letters show the solid text colour; the type
  stays `image`. Rejected: extra warning at delete, change of the type.
- **Area:** the image covers the full visible text (all lines together), as gradients do.
- **Photo blur** (added by the developer after the first hand-over, 2026-12-25): own slider "Photo blur", 0–10 mm;
  the other slider is named "Blur behind the letters" in the text popover. Rejected: soft letter edges.
- **Slider ranges:** zoom 1–5 (as crop mode), position 0–100 % (50 = centre). A position slider without free
  image space in its direction is disabled.
- **Outline and shadow:** the outline keeps its own colour and opacity. The shadow gets weaker with the image
  opacity, as with transparent colours.
- **Deleted photo:** the reference becomes `null` as part of the delete (no undo step), as the background.
- **Export:** a fill image that cannot load stops the export with the existing `imageLoad` error.
- **Way of working:** all steps without review stops, parallel sub-agents, developer test at the end
  (developer, 2026-12-25).

## Testing strategy

No automated tests. The agent runs the builds and `go vet`; the developer tests manually at the end.

## Steps

### Step 1 — Image in the letters
- **Status:** done (reviewed 2026-12-25)
- **What:** data model, pick mode, cover image in the editor, text colour as fallback, delete and undo.
- **Acceptance criteria:** Fill = "Image" → "Select photo" → click a photo: the letters show it. Esc cancels.
  Delete the photo: the letters show the text colour.
- **Notes:** Shared types and helpers: `normalizeTextFill`, `sameTextFill`, `isTextFillTransparent`,
  `geometry/image-fill.ts`. Glyph measurement moved to `canvas/text-measure.ts`; the image area
  (`imageFillArea`) is a little wider than the gradient area, so overhanging script letters are not empty. One
  `releaseUnusedImages` in `CollageRenderer` for photos, background and texts. Pick mode: `pickTextId` /
  `picking` in `editor.page.ts`, `setPickMode` in the renderer. Undo after a delete: `withoutMissingFillPhotos`
  in `layout-snapshot.ts`. Without a placed photo the button is disabled, with a note.

### Step 2 — Settings
- **Status:** done (reviewed 2026-12-25)
- **What:** sliders for zoom, position and opacity; blur behind the letters below 100 % opacity.
- **Acceptance criteria:** the sliders change the letters live; one undo step per slider change.
- **Notes:** `fields/image-fill-fields.ts` (reusable for shapes). `photoId` is not in the form: it comes from the
  committed props. The colour field is shown while there is no photo.

### Step 3 — Export and thumbnail
- **Status:** done (reviewed 2026-12-25)
- **What:** load and draw the fill images; check the quality of large photos drawn small.
- **Acceptance criteria:** PNG / JPG export and thumbnail look like the editor.
- **Notes:** The fill images of all texts are loaded, also of texts beside the page. No aliasing found in a test with a
  4000 px image, so there is no pre-scaling. Checked: PNG export at 300 DPI and thumbnail look like the editor.

### Step 4 — Duplicate and documentation
- **Status:** done (reviewed 2026-12-25)
- **What:** remap the photo id in the text props on duplicate; update `doc/architecture.md`.
- **Acceptance criteria:** the text of a duplicated collage shows the photo; it still does after the photo or
  the source collage is deleted.
- **Notes:** `remapPhotoIDs` with `settingsPhotoIDPaths` and `textPhotoIDPaths`. Checked with a temporary backend: known id
  remapped, unknown id = `null`, `null` and missing unchanged.

### Step 5 — Photo blur
- **Status:** done (reviewed 2026-12-25)
- **What:** `ImageFillSettings.blurMm` with a slider; clear names for the two blur sliders of a text.
- **Acceptance criteria:** the photo in the letters is blurred, the letter edges stay sharp; export and thumbnail
  look like the editor; old texts have no blur.
- **Notes:** `TextView` uses `blurredImage` (page background) and keeps the last copy. No backend change. Checked in the
  browser: sliders, undo / redo, save, PNG export; the blur of a text 100 mm wide takes about 12 ms per slider step.

## Open questions

None.

## Current state / Next action

Done: all steps are implemented and the developer tested them (2026-12-25). Not tested: touch devices.
