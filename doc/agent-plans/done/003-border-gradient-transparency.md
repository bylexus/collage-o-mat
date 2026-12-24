# Border and text gradients

**Ticket/Source:** none (rough idea of the developer, 2026-12-06, extended with text colours 2026-12-24)
**Branch:** none (work directly on `main`, developer's decision)
**Status:** done

## Goal

The colour border of a photo, the Polaroid card and the text fill can be a two-colour gradient (linear or
radial), in addition to a solid colour. The fill selection is the same everywhere, also for the page
background, which already has gradients.

Developer's original wording:

- 2026-12-06: "borders on photos (and new in geometric shapes) should also support gradients, not only
  solid colors, and transparency. [...]" (transparency is done, see below)
- 2026-12-24: "borders and text colors: in addition to solid fill colors, gradients (linear, radial)
  should be available."

## Scope

**In scope:**
- Gradient fill of the colour border and the Polaroid card, per photo and in the collage default border.
- Gradient fill of texts.
- Opacity per gradient colour; the existing backdrop blur also operates with transparent gradients.
- The page background select changes to one select: Colour / Linear gradient / Radial gradient / Image.

**Out of scope:**
- Text outline, photo corners, geometric shapes ([004-geometric-shapes.md](../004-geometric-shapes.md)).
- More than two colours.
- Configurable centre of radial gradients (page background and borders): wanted by the developer, but in a
  separate later plan.
- Opacity of the page background gradient colours.
- Backend changes (settings and props are JSON that the backend does not check in detail).

## Rough Architecture / Concept

- **Data:** `fillType` (`'color' | 'gradient'`) and `gradient` (`GradientSettings`) are added next to the
  existing `color` in `ColorBorderSettings`, `PolaroidBorderSettings` and `TextProps`. The values of the
  fill that is not selected are kept. Missing values = solid colour + default gradient, set by the
  existing normalize functions: no migration.
- **Drawing:** pure geometry in `geometry/gradient.ts` for any rect; one helper turns a fill into Konva
  attributes. `PageBackgroundView`, `PhotoView` and `TextView` use it. The export and the thumbnail use the
  same views.
- **UI:** shared `FillSelect` and `GradientFields` in `features/editor/fields/`, used by the page
  background, the border fields and the text section.
- **Why:** the model, geometry and controls of the page background gradient exist already. Solid colours
  keep their format, thus old collages do not change. No new library.

## Context for a new agent

- **Sources read:**
  - `AGENTS.md`: Angular 22 (standalone, signals), Angular Material, Konva; no commits without request; no
    new libraries; UI texts English + i18n; no automated tests.
  - [done/001-fill-border-alpha.md](001-fill-border-alpha.md): colours are strings, `#rrggbb` or
    `#rrggbbaa` when not opaque. The photo is clipped to the area inside the border, so it does not show
    through a transparent border. A transparent text with an outline draws the outline in an isolated ring
    group.
  - [done/007-transparency-blur.md](007-transparency-blur.md): backdrop blur (frosted glass), active
    only when a colour is not opaque.
- **Key files** (below `frontend/src/app/`):
  - `core/models/collage.ts`: `GradientSettings`, `GRADIENT_KINDS`, border types, `normalizeGradient`,
    `normalizeBorder`, `defaultCollageSettings`
  - `core/models/text.ts`: `TextProps`
  - `features/editor/geometry/gradient.ts`: gradient line and circle (today only for the page)
  - `features/editor/canvas/page-background-view.ts`: `updateGradient`, sets the Konva gradient attributes
  - `features/editor/border-geometry.ts`: `borderLayout`, `BorderLayout.fill`, `glassBlurMm`
  - `features/editor/canvas/photo-view.ts`: `drawBorder`
  - `features/editor/photo-border.ts`: `ownBorder` (adds missing values), `sameBorder`, validation
  - `features/editor/fields/border-fields.ts`: border form group and fields
  - `features/editor/canvas/text-view.ts`: `showProps`, `relayout`, ring, glass
  - `features/editor/text-props.ts`: `newTextProps`, `normalizeText`, `sameTextProps`
  - `features/editor/text-panel/text-edit-section.ts` / `.html`: text form
  - `features/editor/settings-panel/appearance-settings-section.ts`: page background and default border
  - `features/editor/fields/{color-field,opacity-field,control-value,color-alpha}.ts`: colour controls
  - `frontend/src/locale/messages.json`, `messages.de.json`: translations
- **Konva 10.9.1 facts (read in `node_modules/konva/lib`):**
  - `fillPriority` (`color`, `linear-gradient`, `radial-gradient`) selects the fill. It must be set back to
    `color` for a solid fill.
  - `Text` draws all lines in one coordinate system, so a gradient fill goes across all lines. Its origin
    is the top-left corner of the text box. `textArr[].width` has the width of each line.
  - Strokes support only linear gradients.
- **Commands:**
  - Build: `cd frontend && npx ng build`
  - Extract texts: `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, then add the
    German texts to `src/locale/messages.de.json` (use "ss", not "ß")
  - Run: in the dev container `make backend-run` and `make frontend-serve`, then http://localhost:4200
- **Environment / prerequisites:** a collage with photos, a text and a page background that is not white.
- **Domain terms:** *colour border* = border type `color`; *Polaroid card* = border type `polaroid`;
  *default border* = `settings.defaultBorder`; *glass* / *backdrop blur* = blurred content behind a
  transparent fill; *ring* = isolated outline group of a transparent text.
- **External references:** none.

## Decision log

- **Which colours:** colour border, Polaroid card, text fill. — *Rationale:* outlines are thin and corners
  are small, so a gradient is almost not visible; Konva has no radial stroke. *Rejected:* + outline; +
  photo corners.
- **Number of colours:** two (From, To), as the page background. — *Rationale:* model, geometry and controls
  exist. *Rejected:* optional middle colour; free colour stops (needs a stop editor).
- **Transparency:** one opacity slider per gradient colour. Blur slider visible when one or both are not
  opaque. — *Rationale:* permits a fade-out; alpha stays in
  the colour string. *Rejected:* one opacity for the full gradient; always opaque.
- **Radial gradient of a border:** From starts at the inner border edge (at the point nearest to the frame
  centre), To is at the frame corners. — *Rationale:* the photo hides the centre, so From would never be
  visible. *Rejected:* From at the frame centre. A configurable centre is a separate later plan.
- **Fill selection:** one select Colour / Linear gradient / Radial gradient; the page background gets the
  same select + Image. — *Rationale:* one select less, consistent. *Rejected:* two selects (fill, then
  kind); new border types.
- **Area of a text gradient:** the visible text (leftmost to rightmost line edge, all lines). —
  *Rationale:* a short text in a wide box would show only the middle of the gradient. *Rejected:* full text
  box; one gradient per line.
- **Start values:** fixed, as the page background: linear, `#ffffff` to `#000000`, 180°. — *Rationale:*
  developer's choice. *Rejected:* From = current solid colour.
- **Blur of a gradient (changed 2026-12-24 after the manual test):** the blur fades with the colour: full
  strength at the more opaque colour, at the other one the ratio of both opacities. Same opacities or a solid
  colour: constant blur, as before. — *Rationale:* 0 % opacity must be really invisible. *Rejected:* constant
  blur (first version; the letter shape stayed visible at 0 %).
- **Vertical area of a text gradient (corrected 2026-12-24 after the manual test):** highest to lowest point
  of the drawn glyphs. — *Rationale:* the first version used the full line height, so capitals in Bebas Neue
  had approximately 20 % opacity at the bottom, not 0 %.
- **Process:** all steps are implemented without a review gate between the steps, with sub-agents, steps 2
  and 3 in parallel. — *Rationale:* developer's instruction, 2026-12-24.

## Testing strategy

No automated tests (none in the project). After each step `cd frontend && npx ng build` without errors, then
the manual test of the developer. Check also the PNG export and a page reload.

## Steps

### Step 1 — Shared base and page background
- **Status:** done (reviewed 2026-12-24)
- **What:**
  - `core/models/collage.ts`: `FillType`, `FILL_TYPES`, `FillSettings` (`fillType`, `color`, `gradient`),
    `defaultGradient()`; `normalizeGradient` exported.
  - `geometry/gradient.ts`: functions take a `Rect` instead of the page size.
  - `features/editor/fill.ts` (pure): `isFillTransparent(fill)` (looks only at the colours in use),
    `sameGradient`, `sameFill`.
  - `canvas/fill-attrs.ts`: Konva attributes of a solid or gradient fill for a rect, with an optional start
    radius of the radial gradient. Used by `PageBackgroundView`.
  - `fields/fill-select.ts` (`FillSelect`) and `fields/gradient-fields.ts` (`GradientFields`,
    `gradientFormGroup`): From, To, angle (linear only), optional opacity sliders.
  - `appearance-settings-section.ts`: page background uses both; stored data does not change.
- **Acceptance criteria:** existing backgrounds look the same; the new select changes between all four
  types; live preview, undo and reload operate.
- **Notes:**
  - As planned. `fillAttrs` always sets `fill` to a colour and `fillPriority`, so the change back to a solid
    colour works and hit detection does not depend on the fill.
  - `FillSelect` is presentational: the owner writes `fillType` (or the background `type`) and
    `gradient.kind`. The angle limits moved from `settings-limits.ts` to `gradient-fields.ts`.

### Step 2 — Colour border and Polaroid card
- **Status:** done (reviewed 2026-12-24)
- **What:** `fillType` and `gradient` in both border types: model, defaults, `normalizeBorder`, `ownBorder`,
  `sameBorder`, `borderLayout` (fill + radial start radius), `PhotoView.drawBorder`, `BorderFields` with
  select, gradient fields, opacity and blur; preview in the photo popover and in Appearance.
- **Acceptance criteria:** linear and radial gradients on both border types, for own and default borders;
  radial From is visible at the inner edge; opacity and blur operate; live preview, undo, reload, export;
  old collages look the same.
- **Notes:**
  - `BorderLayout.fill` is now `BorderFill | null` (`settings`, `radialStartRadiusMm`).
  - `BorderFields`: one shared template block for the fill of both types; width and format have their own
    row. Live preview of gradients uses the existing `previewed` output.
  - `borderFromForm` takes invalid hidden values from the fallback value by value (before: the full group).

### Step 3 — Text fill
- **Status:** done (reviewed 2026-12-24)
- **What:** `fillType` and `gradient` in `TextProps`: `newTextProps`, `normalizeText`, `sameTextProps`,
  `TextView` (gradient across the visible text, calculated again in `relayout`; ring and glass use
  `isFillTransparent`), text section with select, gradient fields, opacity and blur.
- **Acceptance criteria:** gradient goes across the visible text for all alignments and for multi-line text;
  font change, resize, rotation, outline, shadow, opacity and blur operate; live preview, undo, reload,
  export; old texts look the same.
- **Notes:**
  - `visibleTextRect` and `applyFill` in `canvas/text-view.ts`; `applyFill` runs after the layout attributes
    are set and in `relayout`.
  - Correction after the manual test: `inkExtent` in `canvas/text-view.ts` (glyph extent), `glassFade` in
    `fill.ts`, gradient masks for the glass in `text-view.ts` (`fadeText`, `fadeEraser`) and `photo-view.ts`
    (`glassMask`). Checked by the agent with a rendered test image of `TextView` and `PhotoView` in Chrome.
  - "Size (pt)" and "Fill" have their own rows (before: size and colour in one row).

### Step 4 — Translations and documentation
- **Status:** done (reviewed 2026-12-24)
- **What:** extract the texts, add the German texts; update `doc/architecture.md`; move this plan to `done/`
  after the approval of the developer.
- **Acceptance criteria:** English and German UI complete; the documentation describes the current state.
- **Notes:**
  - New texts: `editor.fill.label`, `editor.fill.linear`, `editor.fill.radial`; four old background gradient
    texts removed. `messages.de.json` has the key order of `messages.json` again.
  - `doc/architecture.md`: new block "Fills", changed colour transparency and backdrop blur blocks.

## Open questions

None.

## Current state / Next action

Feature done: all steps and both corrections are implemented and approved by the developer (2026-12-24).
Possible follow-up (separate plan): configurable centre of radial gradients (page background and borders).
