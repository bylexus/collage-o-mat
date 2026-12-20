# Shadow size (spread)

**Ticket/Source:** none (rough idea of the developer, 2026-12-19)
**Branch:** none (developer decision: work on `main`, no feature branch)
**Status:** done (2026-12-20)

## Goal

A photo with a white border on a white background cannot be distinguished from the background. A drop
shadow helps, but with a small blur it is almost hidden behind the photo, because the shadow object has
exactly the size of the photo.

New shadow value **Spread** (mm, default 0 = as today): the shadow object becomes larger than the photo by
this length on each side. Two uses:

1. The shadow is larger than the photo and thus more visible.
2. With blur 0 and offset 0, the shadow is a uniform, sharp "outer border" around the photo.

## Scope

**In scope:**

- `spreadMm` in the collage default shadow (`CollageSettings.defaultShadow`) and in the per-photo shadow
  (`PhotoProps.shadow`), with a form field "Spread" (German "Ausdehnung").
- New shadow-only rendering for all photo shadows (the helper rect itself is never visible).
- Editor canvas, PNG/JPG export and thumbnail (all use `PhotoView`).

**Out of scope:**

- Scale factor (relative size) for the shadow; negative spread (shadow smaller than the photo).
- Spread for text shadows (the text shadow form stays as it is).
- The fixed shadow of the photo corners (`CORNER_SHADOW`), rounded corners of the shadow.
- Change of the frosted glass (`backdropCapture` / `backdropGlass`).

## Rough Architecture / Concept

- **Model:** the shared type `Shadow` gets `spreadMm?: number` (mm per side). Missing = 0. Photos are not
  normalized on load, so readers use `?? 0`. No DB migration and no backend change (the backend stores the
  JSON only).
- **Rendering:** today `shadowCaster` is an opaque black `Konva.Rect` of frame size below the photo, and
  the canvas adds the shadow. Only a larger rect is **not** sufficient: its own black fill would show
  around the photo (shadow colour and opacity without effect there), and the selection box would grow
  (`Container.getClientRect` measures the children). So `shadowCaster` becomes a custom Konva `Shape`
  with a `sceneFunc` that draws the rect fully outside the canvas, with a shadow offset in device px that
  puts only the shadow at the correct position.
- **Why:** canvas 2D has no spread parameter; a canvas shadow needs an opaque shape that casts it
  (shadow strength = alpha of the shape). Canvas shadow offset and blur are in device px and are not
  changed by the transform, so the compensation is a plain translation. The project already works with
  device px in `sceneFunc` (`canvas/backdrop-blur.ts`).
- No new dependencies.

## Context for a new agent

**Sources read (content summary):**

- `doc/architecture.md`, sections "Data model" (photo look, colour transparency, backdrop blur) and
  "Domain terms" ("Drop shadow (photo)"). Known limitation 1 of the colour transparency: the opaque black
  helper rect shows through a transparent colour border or Polaroid card. Backdrop blur limitation 2: the
  frosted ring hides the photo's own drop shadow.
- `doc/agent-plans/done/photo-shadow.md`: the shadow is a full object per photo (missing or `null` =
  collage default, no per-field inheritance); the shadow offset is in world direction (not rotated with
  the photo); two-group structure because a clip would cut the shadow.
- `doc/agent-plans/done/001-fill-border-alpha.md`: there, a shadow-only caster was rejected as too much
  work for that feature. This plan replaces that decision.

**Key files** (below `frontend/src/app/`):

| Path | Role |
|---|---|
| `core/models/shadow.ts` | `Shadow` type (`enabled`, `color`, `blurMm`, `offsetXMm`, `offsetYMm`, `opacity` 0..1) |
| `core/models/collage.ts` | `defaultCollageSettings().defaultShadow`, `normalizeShadow` |
| `core/models/photo.ts`, `core/models/text.ts` | `PhotoProps.shadow?: Shadow \| null`; `TextShadow` = alias of `Shadow` |
| `features/editor/shadow.ts` | `sameShadow` (used for no-op checks and form sync) |
| `features/editor/photo-shadow.ts` | `effectiveShadow`, `hasShadowOverride` |
| `features/editor/fields/shadow-fields.ts` | `SHADOW_LIMITS`, `ShadowFormValue`, `shadowFormGroup`, `toShadowFormValue`, `shadowFromFormValue`, component `ShadowFields` |
| `features/editor/settings-panel/appearance-settings-section.ts` | Collage default shadow form (uses `ShadowFields`) |
| `features/editor/photo-panel/photo-shadow-section.{ts,html}` | Per-photo shadow form (uses `ShadowFields`) |
| `features/editor/text-panel/text-shadow-section.{ts,html}` | Text shadow form (uses `ShadowFields`) |
| `features/editor/canvas/photo-view.ts` | `shadowCaster`, `drawShadow`, class comment |
| `features/editor/canvas/backdrop-blur.ts` | Pattern for device px: `capture` (world → device matrix), `outerBox`, `draw` (`setTransform`) |
| `features/editor/canvas/element-anchor.ts` | Toolbar anchor from `getClientRect({ skipShadow, skipStroke })` |
| `../locale/messages.json`, `../locale/messages.de.json` | Extracted source texts, German texts |

**Existing patterns to follow:**

- Custom shape without size, `listening: false`, `visible: false` at start: `backdropCapture` and
  `backdropGlass` in `photo-view.ts`. Zero-size children are skipped by `Container.getClientRect` and are
  not in the hit graph.
- Length field with display unit (mm/px): `app-length-field` in `shadow-fields.ts`.

**Konva facts** (10.9.1, read in `frontend/node_modules/konva/lib/`): `Context._applyShadow` sets shadow
blur and offset as mm × absolute scale × pixel ratio. The native context is `context._context`.

**Commands:**

```sh
cd frontend && npx ng build
cd frontend && npx ng extract-i18n --format json --output-path src/locale   # updates messages.json
make backend-run       # dev container: API on :8080
make frontend-serve    # dev container: http://localhost:4200
COLLAGEOMAT_DEV_FRONTEND_URL=http://localhost:4200 make desktop-run   # macOS host, desktop app
```

**Environment:** dev container (`make dev-up && make dev-shell`), a user account, a collage with photos.

**Domain terms:** *frame* = rectangle of a photo on the page (the border is inside the frame);
*caster* = the shape that casts the shadow; *spread* = enlargement of the shadow per side.

**External references:** none.

## Decision log

- **Size model:** fixed length per side. — *Rationale:* uniform outer border on all photos. *Rejected:*
  scale factor (1.05 on 150 × 100 mm gives 3.75 mm and 2.5 mm; thicker on larger photos); both with a mode
  select (more UI and code).
- **Texts:** no spread. — *Rationale:* needs a different technique (stroked shadow copy), and texts have an
  outline. *Rejected:* spread for texts.
- **Rendering:** shadow-only caster for **all** photo shadows, also with spread 0. — *Rationale:* one code
  path; the black rect no longer shows through transparent borders. Accepted effect: existing collages
  with shadow + transparent border (blur 0), or with photos that have transparent pixels, look lighter
  there. *Rejected:* only for spread > 0 (two code paths, look jumps between 0 and a small value).
- **Limits:** 0-20 mm, spinner step 0.1, default 0. — *Rationale:* same maximum as blur and border width;
  fine step for thin outer borders. *Rejected:* step 0.5; negative values.
- **Label:** "Spread" / "Ausdehnung", field `spreadMm`. — *Rationale:* usual design term; "Size" with 0
  looks like "no shadow". *Rejected:* "Size" / "Grösse", "Enlarge by" / "Vergrössern um".
- **Position of the field:** in one row with "Blur" (`Blur | Spread`), above `Offset X | Offset Y`.
- **Rotation:** the spread rotates with the photo; the offset stays in world direction (as today).
- **Branch:** none, work on `main`.
- **Process:** all steps implemented in parallel by sub-agents, one developer test at the end (developer
  decision, 2026-12-20).

## Testing strategy

No automated tests (project rule). `npx ng build` after each step, then a manual test by the developer.

## Steps

### Step 1 — Shadow-only rendering (spread still 0)

- **Status:** done (reviewed 2026-12-20)
- **What:** only `features/editor/canvas/photo-view.ts` (a small helper module in `canvas/` is allowed).
  - `shadowCaster` becomes a custom `Shape` without size (`listening: false`), at the same place in the
    outer group (after `backdropCapture`, before `content`). `drawShadow` stores the effective shadow and
    sets `visible`.
  - `sceneFunc`, on the native context between `save()` and `restore()`:
    1. Read the node → device matrix (`getTransform()`) and calculate the world → device scale as in
       `BackdropBlur.capture`, so that a transformer scale on the group does not change blur and offset.
    2. Calculate the device bounding box of the rect. Select a shift to the left that puts the box
       fully outside the canvas (right edge < 0, with the blur as margin).
    3. Set `shadowColor` = shadow colour, `globalAlpha` = opacity, `shadowBlur` = `blurMm` × scale,
       `shadowOffsetX` = `offsetXMm` × scale + shift, `shadowOffsetY` = `offsetYMm` × scale.
    4. Set the shifted matrix and fill the rect with an opaque colour.
  - Update the comments that describe the old caster (class comment, `SHADOW_CASTER_FILL`).
- **Acceptance criteria:**
  - Opaque photos with shadow look as before: at different zooms, rotated, during drag and resize, in the
    PNG and JPG export and in the thumbnail.
  - Colour border or Polaroid card with opacity < 100 % and blur 0: no black below the border, only the
    shadow in its colour and opacity.
  - Selection box, snapping and toolbar position are unchanged.
  - The shadow is visible in Chrome, Safari and the desktop app (see risk in "Open questions").
- **Notes:** new helper `canvas/rect-shadow.ts` (`drawRectShadow`); `shadowCaster` is a `Shape` without
  size and without Konva shadow attributes. Compared with the old code in headless Chromium 151 and
  WebKit 26.5: not rotated = same; rotated = differences at the frame edge (the black rect is no longer in
  the edge pixels), and in WebKit with blur 4 mm also a few pixels (122) farther away with a small colour
  difference (cause not examined). During a resize gesture, blur and offset now keep their mm size (the old
  code scaled them). Not checked: Firefox, installed Chrome and Safari, desktop app, real export files.

### Step 2 — Spread: model, form, drawing

- **Status:** done (reviewed 2026-12-20)
- **What:**
  - `core/models/shadow.ts`: `spreadMm?: number` (mm per side, missing = 0, not used by texts).
  - `core/models/collage.ts`: default 0 in `defaultCollageSettings` (also its comment), `normalizeShadow`.
  - `features/editor/shadow.ts`: `sameShadow` compares `(a.spreadMm ?? 0) === (b.spreadMm ?? 0)`.
  - `fields/shadow-fields.ts`: `SHADOW_LIMITS.spreadMm = { min: 0, max: 20, step: 0.1 }`, form value,
    form group and both mappings; `app-length-field` "Spread" (`@@editor.shadow.spread`) in one row with
    Blur; a boolean input that hides the field (Blur then has the full width). `text-shadow-section.html`
    hides it.
  - `canvas/photo-view.ts`: the caster rect is the frame enlarged by `spreadMm` on each side. Check the
    resize gesture: the spread must not be stretched visibly; if it is, report it to the developer.
  - i18n: run the extraction, add `editor.shadow.spread` = "Ausdehnung" to `messages.de.json`.
- **Acceptance criteria:**
  - Spread 1 mm, blur 0, offset 0, opacity 100 %: uniform sharp outer border of 1 mm in the shadow
    colour, also on rotated photos, in the export and in the thumbnail.
  - Spread with blur: larger soft shadow. Spread 0: same look as after step 1.
  - Works for the collage default and for an own photo shadow; "Apply to all photos", undo/redo, reload
    and re-arrange keep or reset the value correctly. Old collages open with spread 0.
  - The field follows the display unit (mm/px). Values outside 0-20 mm show the range error.
  - The selection box and the toolbar position do not change with the spread.
  - The text shadow form has no Spread field, and text shadows are unchanged. The German label is correct.
- **Notes:** as planned. The spread is calculated in `drawRectShadow` (needs the device scale) and stays
  uniform during a resize gesture. The input that hides the field is `ShadowFields.hideSpread`. An edited
  text shadow is saved with `spreadMm: 0` (no effect).

### Step 3 — Documentation

- **Status:** done (reviewed 2026-12-20)
- **What:** `doc/architecture.md`: domain term "Drop shadow (photo)" (shadow-only caster, spread),
  "Photo look" (spread, photos only), known limitation 1 of the colour transparency (now: the shadow in its
  own colour shows through, not a black rect), the mentions of the black helper rect in "Backdrop blur".
  Set this plan to done and move it to `doc/agent-plans/done/`.
- **Acceptance criteria:** the developer reads the changes; no text describes the old black helper rect as
  the current state.
- **Notes:** `doc/architecture.md` updated. Plan moved to `doc/agent-plans/done/`.

## Open questions

None. The developer tested the feature on 2026-12-20 and approved it. Firefox was not checked separately: if
a browser skips the caster outside the canvas, its shadow is missing (fallback idea: draw the shadow in an
own buffer canvas).

## Current state / Next action

All steps are done and approved. Nothing is open. The changes are not committed yet (the developer decides).
