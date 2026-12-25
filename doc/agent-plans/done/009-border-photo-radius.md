# Border / photo radius

**Ticket/Source:** none (rough idea of the developer, 2026-12-24)
**Branch:** none (developer decision: work on `main`)
**Status:** done (developer test passed 2026-12-25)

## Goal

The user can set a corner radius for photos and their borders, up to 50 % (circle photos and circle
borders). The radius can be set globally (collage default border) and individually per photo (own border).

Developer's original wording: "border / photo radius: set borders / photos radius, up to 50% (so that we
can configure circle photos / borders), both individually per photo and globally"

## Scope

**In scope:**

- One radius per border setting, in % of the shorter frame side or in mm, for the border types `none`,
  `color` and `polaroid`.
- Collage default border (Appearance) and own border of a photo (border popover).
- Photo, border, frosted glass, drop shadow (with spread) and crop mode outline follow the rounded shape.
- Editor canvas, PNG/JPG export and thumbnail (all use `PhotoView`).

**Out of scope:**

- Ovals (elliptic corners), different radii per corner.
- A separate photo radius that the user can set (e.g. a round photo in a square border).
- Radius with photo corners (border type `corners`).
- A change of the radial gradient: To stays at the frame corners.
- Selection box, snapping, arrangements, crop grid: they stay rectangular.
- Geometric shapes ([004-geometric-shapes.md](../004-geometric-shapes.md)).
- Backend changes (settings and props are JSON that the backend does not check in detail).

## Rough Architecture / Concept

- **Model:** `BorderSettings` gets `radius: { sizeMode, sizeMm, sizePercent }`, next to `type`, `color`,
  `polaroid` and `corners`. It is one value for all types, so it stays when the type changes. The existing
  code for default, override, preview, undo and "Apply to all photos" of the border also covers the radius.
- **Geometry (pure, `border-geometry.ts`):** `borderLayout` also returns the outer and the inner radius in
  mm. `PhotoView` only applies them.
  - Outer radius `R` = `sizeMm`, or `sizePercent / 100 × min(frameW, frameH)`, limited to
    0 … `min(frameW, frameH) / 2`. Type `corners`: 0.
  - Inner radius `r` = `max(0, R - d)`, limited to half the shorter side of the inner area. `d` = smallest
    border side: `color` = border width; `polaroid` = minimum of the scaled side and top border; `none` = 0.
- **Drawing (`photo-view.ts`):** the two groups with a clip (`content` = frame, `picture` = inner area)
  get a rounded clip. The border rect and the glass are in `content`, so they need no own radius.
- **Shadow (`rect-shadow.ts`):** the caster becomes a rounded rect with the radius `R + spread`.
- **Why:** one change in `PhotoView` covers canvas, export and thumbnail. The inner radius `R - d` gives a
  border of uniform width, also for a circle. No new library, no migration.

## Context for a new agent

**Sources read (content summary):**

- `AGENTS.md`: Angular 22 (standalone, signals), Angular Material, Konva; no commits without request; no new
  libraries; UI texts English + i18n; no automated tests.
- `doc/architecture.md`, "Data model": photo look, fills, colour transparency, backdrop blur; domain term
  "Drop shadow (photo)".
- [done/photo-border-types.md](photo-border-types.md): border types. The values of all types are kept.
  An own border is a full object, not a per-field override. Photo corners stick out of the frame.
- [done/003-border-gradient-transparency.md](003-border-gradient-transparency.md): `FillSettings`;
  a radial gradient starts at the inner border edge and ends at the frame corners.
- [done/008-shadow-size.md](008-shadow-size.md): shadow-only caster outside the canvas, `spreadMm`.

**Key files** (below `frontend/src/app/`):

| Path | Role |
|---|---|
| `core/models/collage.ts` | `BorderSettings`, `CornerSizeMode`, `CORNER_SIZE_MODES`, `defaultCollageSettings`, `normalizeBorder` |
| `features/editor/photo-border.ts` | `ownBorder` (adds missing values), `sameBorder`, `isBorderSettings` |
| `features/editor/border-geometry.ts` | `BorderLayout`, `borderLayout`, `cornerLegMm` (pattern for mm / %), `polaroidInner` |
| `features/editor/canvas/photo-view.ts` | `showProps` (clip of `content`), `drawBorder` (clip of `picture`), `castShadow`, `imageLayout`, class comment |
| `features/editor/canvas/rect-shadow.ts` | `drawRectShadow` (today `fillRect`) |
| `features/editor/canvas/crop-mode.ts` | `outline` (`KonvaRect`), set in `drawOverlay` |
| `features/editor/fields/border-fields.ts` | `borderFormGroup`, `toBorderFormValue`, `borderFromForm`, component `BorderFields` |
| `features/editor/settings-panel/appearance-settings-section.ts` | Default border form (uses `BorderFields`) |
| `features/editor/photo-panel/photo-border-section.{ts,html}` | Own border form (uses `BorderFields`) |
| `../locale/messages.json`, `../locale/messages.de.json` | Extracted source texts, German texts |

**Existing patterns to follow:**

- Mode select + mm or % field: the photo corners in `border-fields.ts` (`CORNER_SIZE_MODE_OPTIONS`,
  `CORNER_SIZE_LIMITS`, signal `sizeMode`, `app-length-field` / `app-number-field`).
- Missing values of old own borders: `completeValues` in `photo-border.ts`. Photo props are not normalized on
  load. An own border without `radius` must stay a valid own border.

**Konva facts** (10.9.1, read in `frontend/node_modules/konva/lib/`):

- `Container` accepts `clipFunc(context)`; it has priority over the `clip` rect. Konva calls the clip also for
  the hit canvas, so cut-off corners do not take clicks.
- `Context.roundRect(x, y, width, height, radii)` exists. `Rect` has `cornerRadius`.
- `getClientRect` ignores clips: the bounds of the photo group stay the frame.
- A clip of zero size draws the whole image: `drawBorder` hides `picture` in that case. Keep this.

**Commands:**

```sh
cd frontend && npx ng build
cd frontend && npx ng extract-i18n --format json --output-path src/locale   # updates messages.json
make backend-run       # dev container: API on :8080
make frontend-serve    # dev container: http://localhost:4200
```

**Environment:** dev container (`make dev-up && make dev-shell`), a user account, a collage with photos of
different sizes (square, landscape, portrait).

**Domain terms:** *frame* = rectangle of a photo on the page (the border is inside the frame); *inner area* =
frame without the border; *spread* = enlargement of the shadow per side; *glass* = blurred backdrop behind a
transparent border; *own border* = border of one photo that replaces the collage default.

**External references:** none.

## Decision log

- **Radius model:** one visible radius. Without a border the photo gets it. With a border the border gets it,
  and the program calculates the photo corner so that it does not go over the border edge. — *Rationale:*
  developer's decision. *Rejected:* two radii (border and photo); one radius + optional photo radius.
- **Frames that are not square:** % of the shorter side, 50 % = pill shape. — *Rationale:* circular corners at
  all values, uniform border width, same rule as the photo corners. *Rejected:* % of width and height (oval);
  a select for the shape.
- **Border types:** `none`, `color`, `polaroid`. — *Rationale:* photo corners hold square corners and would
  have no contact with a round photo. With `corners` the field is hidden, the value stays stored and the photo
  is rectangular. *Rejected:* `none` and `color` only; all four types.
- **Polaroid:** the card gets the radius; the photo stays square while the radius is not larger than the
  smallest border side.
- **Unit:** % or mm, selectable. — *Rationale:* mm gives equal roundings on photos of different sizes.
  *Rejected:* only %.
- **Location:** part of the border settings. — *Rationale:* uses the existing code. Accepted effect: a photo
  with an own border does not follow a change of the global radius. *Rejected:* separate setting.
- **Radial gradient:** ends at the frame corners, as today. Accepted effect: To is not visible on circle
  borders. *Rejected:* end at the outermost visible point.
- **Limits:** 0-50 %, step 1; 0-100 mm, step 0.5; when drawn, limited to half the shorter frame side.
- **Default:** relative, 0 %, 0 mm (no visible change). Missing in old data = these values.
- **Fields:** "Corner radius" mode (Fixed / Relative to frame) and value, below "Border type".
- **Shadow:** follows the shape; with spread the radius is `R + spread` (uniform outer border). With radius 0
  the shadow keeps its sharp corners, so old collages do not change.
- **Clicks:** a cut-off corner does not select the photo; the click goes to the element below.
- **Crop mode:** the outline follows the radius of the image area; the grid stays rectangular.
- **Resize gesture:** the corners stretch during the drag and are correct after the release, as the border
  width today.
- **Branch:** none, work on `main`.

## Testing strategy

No automated tests (project rule). `cd frontend && npx ng build` after each step, then a manual test by the
developer.

## Steps

### Step 1 — Radius for None, Colour and Polaroid

- **Status:** done (reviewed 2026-12-25)
- **What:**
  - `core/models/collage.ts`: type `RadiusSettings` (`sizeMode: CornerSizeMode`, `sizeMm`, `sizePercent`),
    `BorderSettings.radius`, default, `normalizeBorder` (also the copy without a valid `type`), comments.
  - `photo-border.ts`: `ownBorder` adds a missing or invalid radius (all 0, relative); `sameBorder` compares
    it; `isBorderSettings` does not require it.
  - `border-geometry.ts`: `BorderLayout` gets the outer and inner radius (see concept). A colour border with
    width 0 gives the layout without fill, but with the radius.
  - `photo-view.ts`: rounded clip of `content` and `picture`; with radius 0 the same rect clip as today.
  - `border-fields.ts`: form group `radius`, limits, mode select and value field for all types except
    `corners`. Only the field of the selected mode can block a commit; an invalid hidden value comes from the
    fallback.
  - i18n: extract the texts, add the German texts ("Eckenradius").
- **Acceptance criteria:**
  - Square frame, 50 %: circle photo without a border, circle border of uniform width with a colour border.
    Frame that is not square, 50 %: pill shape.
  - Colour border: the photo is square while the radius is not larger than the width, and round above it.
  - Polaroid: rounded card; the photo never goes over the card edge, also in landscape frames and at 50 %.
  - Mode mm: equal roundings on photos of different sizes. Large values are limited to the round shape.
  - Photo corners: no radius field, rectangular photo. After a change back to another type, the value is there.
  - Collage default, own border, "Apply to all photos", undo/redo, reload and PNG/JPG export work.
  - Gradient, transparent and frosted borders follow the shape. Rotated and mirrored photos too.
  - A click on a cut-off corner selects the element below.
  - Old collages look the same, and own borders of photos are kept.
- **Notes:** Implemented as planned. The calculation of the photo-corner leg and of the radius is one function:
  `cornerLegMm` is now `sizeInFrameMm`. `BorderLayout` has `radiusMm` and `innerRadiusMm`. `PhotoView` sets
  both clips with `clipRounded`. The mode select and the value field are in one row. The owners of the border
  form needed no change. `ng build` passes. Numeric check of `borderLayout` (many frame sizes, radii and
  widths, all Polaroid formats): the inner shape never goes over the outer shape. Developer test passed.

### Step 2 — Shadow and crop outline

- **Status:** done (reviewed 2026-12-25)
- **What:**
  - `rect-shadow.ts`: `drawRectShadow` gets the radius in mm of the frame. It fills a rounded rect with the
    radius `R + spread`, calculated per axis (as `spreadX` / `spreadY`), so the spread stays uniform during a
    resize gesture. With radius 0: `fillRect` as today, also with spread.
  - `photo-view.ts`: `castShadow` gives the outer radius of the layout.
  - `crop-mode.ts`: `cornerRadius` of `outline`: outer radius, or inner radius with a Polaroid (the outline is
    on the image area). `PhotoView` gives this value to the crop mode.
- **Acceptance criteria:**
  - The shadow of circles and rounded photos has the same shape: with blur, offset, spread and rotation.
  - Spread 1 mm, blur 0, offset 0: uniform outer border around a circle.
  - Radius 0: shadow as before, with sharp corners.
  - Export and thumbnail show the same result as the canvas.
  - Crop mode: rounded outline on the image area; pan, zoom and rotation work as before.
- **Notes:** Implemented as planned. `drawRectShadow` has the new parameter `radius`; the crop mode reads
  `PhotoView.imageAreaRadiusMm()`. `ng build` passes. Developer test passed.

### Step 3 — Documentation

- **Status:** done (reviewed 2026-12-25)
- **What:** `doc/architecture.md`: "Photo look" (radius, unit, inner radius, not with photo corners), "Fills"
  (To of a radial gradient is not visible on circles), domain term "Drop shadow (photo)". Set this plan to
  done and move it to `doc/agent-plans/done/`.
- **Acceptance criteria:** the developer reads the changes; the text describes the current state.
- **Notes:** `doc/architecture.md` is updated (new part "Corner radius", radial gradient, domain term).

## Open questions

None.

## Current state / Next action

All steps are done and tested by the developer (2026-12-25). No next action.
