# Border and text transparency (alpha in colour selection)

**Ticket/Source:** none (rough idea of the developer, 2026-12-06)
**Branch:** none
**Status:** done

## Goal

Some colours support transparency: the user sets a colour and an opacity (0–100 %). The colour border
of a photo, the Polaroid card and texts (text colour, outline colour) can then be semi-transparent, so the
page content below (background, other photos) shows through.

Developer's original wording: "support fill / border transparency. simplest solution: today's color
selection should just add an alpha channel"

## Scope

**In scope:**
- Colour border colour (`BorderSettings.color.color`) — per photo and in the collage default border.
- Polaroid card colour (`BorderSettings.polaroid.color`) — per photo and in the collage default border.
- Text colour (`TextProps.color`) and text outline colour (`TextProps.outline.color`).
- Correct drawing of a transparent text with an outline (only the outer half of the outline is visible).

**Out of scope:**
- Photo corners colour, page background colour, gradient from/to, background overlay colour (has its
  own opacity), tint colour (has a strength slider), shadow colour (has its own opacity).
- Geometric shapes (plan [004-geometric-shapes.md](../004-geometric-shapes.md)), border gradients (plan
  [003-border-gradient-transparency.md](../003-border-gradient-transparency.md)).
- Any change of the photo shadow technique (see decision log: known limitation).
- Backend changes (none needed).

## Rough Architecture / Concept

- **Storage:** the existing colour string. Opacity 100 % → `#rrggbb` (unchanged format), below 100 % →
  `#rrggbbaa` (CSS Color 4 8-digit hex). Canvas `fillStyle`/`strokeStyle` and therefore Konva accept
  `#rrggbbaa`, so border and text drawing work without code changes. Old values are 6-digit = opaque:
  no migration. The backend stores props/settings as JSON and does not check colours: no backend change.
  Export (`canvas/page-image-renderer.ts`) renders with the same Konva views: no export change.
- **UI:** the native `<input type="color">` stays for RGB. A new `OpacityField` component (slider
  0–100 %) is bound to the same `FormControl<string>`. `ColorField` is changed so that it does not lose
  the alpha part (the native input accepts only `#rrggbb`).
- **Transparent text with outline:** today the outline is drawn with double width and the opaque fill
  covers the inner half. With a transparent fill the inner half shows through. Fix: only when the text
  alpha < 100 % and the outline is on, the outline is drawn in a cached Konva group where the letter
  shapes are erased (`globalCompositeOperation: 'destination-out'`); the transparent fill is drawn on
  top. The cache isolates the eraser from the layer below.
- **Why:** smallest change that fits the existing code (one string, existing slider pattern of the
  overlay opacity), no new library, no data migration.

## Context for a new agent

- **Sources read:**
  - `AGENTS.md`: stack (Angular 22 standalone + signals, Angular Material, Konva), rules (no commits
    without request, no new libraries without approval, all UI texts English + i18n, verify with
    `npx ng build`, no automated tests).
  - `doc/agent-plans/003-border-gradient-transparency.md`: developer assumed that the border overlaps
    the photo. Code check (below): the photo is clipped to the area inside the border, so the photo does
    **not** show through a transparent border. Only the shadow helper rect shows through (see decision
    log).
  - `doc/agent-plans/done/photo-shadow.md`: why the photo shadow uses a separate caster rect (a clip on
    the content group would cut the shadow off).
  - caniuse `alpha` attribute of `<input type="color">` (https://caniuse.com/wf-input-color-alpha,
    checked 2026-12-06): supported only in Safari 18.4+, not in Chrome/Firefox; the value is CSS
    `color(srgb …)`, not hex. Therefore not used.
- **Key files and directories:**
  - `frontend/src/app/features/editor/fields/color-field.ts` — `ColorField`: native colour picker,
    inputs `control: FormControl<string>`, `label`; outputs `previewed(string)` (native `input` event),
    `committed()` (native `change` event). Today binds `[formControl]` directly to the native input.
  - `frontend/src/app/features/editor/fields/border-fields.ts` — `BorderFields`: border type select and
    per-type fields; colour border row "Width | Colour" (~line 205), Polaroid row "Format | Card colour"
    (~line 226), corners (out of scope). Emits `committed` and `colorPreview(string)`.
  - Users of `BorderFields`: `photo-panel/photo-border-section.html` (per photo, `previewColor`) and
    `settings-panel/appearance-settings-section.ts` (~line 178, collage default border,
    `previewBorderColor`).
  - `frontend/src/app/features/editor/text-panel/text-edit-section.html` — text colour in row
    "Size (pt) | Colour" (no preview binding, only `commit()`).
  - `frontend/src/app/features/editor/text-panel/text-outline-section.html` — outline row
    "Width | Colour" (only `commit()`). Also opened as a popover from the selection toolbar
    (`toolbar/selection-toolbar.html`, `textOutline`).
  - `frontend/src/app/features/editor/canvas/text-view.ts` — `KonvaText` created with
    `{ wrap: 'word', fillAfterStrokeEnabled: true, lineJoin: 'round' }` (~line 77); `showProps` sets
    `fill: props.color`, `stroke: outline.color`, `strokeWidth: outline.widthMm * 2`, `strokeEnabled`,
    shadow attrs (~line 99).
  - `frontend/src/app/features/editor/canvas/photo-view.ts` — `border` rect of frame size filled with
    `layout.fill`, image group clipped to `layout.inner`; `shadowCaster` opaque black rect of frame size
    under everything when a shadow is on (~line 159). No change in this feature.
  - `frontend/src/app/features/editor/border-geometry.ts` — `borderLayout()` gives `fill` (border or
    card colour) and `inner`. No change.
  - `frontend/src/app/features/editor/canvas/adjusted-image.ts:85` — `parseHexColor` accepts only
    `#rrggbb` (tint). Out of scope, but `ColorField` without opacity must keep giving `#rrggbb`.
  - `frontend/src/app/features/editor/settings-panel/appearance-settings-section.ts` (~line 138) —
    existing "Overlay opacity: N %" `mat-slider` row: the visual pattern for the new slider.
  - `frontend/src/locale/messages.json`, `messages.de.json` — i18n (en source, de translation).
- **Existing patterns to follow:** overlay opacity slider in `appearance-settings-section.ts`
  (`mat-slider` + `matSliderThumb`, `(input)` = preview, `(change)` = commit, label with value);
  `ColorField` preview/commit outputs.
- **Commands:**
  - Build check: `cd frontend && npx ng build`
  - i18n extract: `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, then add
    the German text to `src/locale/messages.de.json` (see `doc/development.md`, section Translations).
  - Run: in the dev container `make backend-run` and `make frontend-serve` → http://localhost:4200
- **Environment / prerequisites:** dev container (`make dev-up && make dev-shell`), a collage with
  photos and a text.
- **Domain terms:** *colour border* = border type `color`; *Polaroid card* = border type `polaroid`;
  *collage default border* = `settings.defaultBorder`, used by photos without an own border;
  *outline* = text stroke (`TextProps.outline`).
- **External references:**
  - https://caniuse.com/wf-input-color-alpha (native alpha picker support, 2026-12-06)
  - https://konvajs.org/api/Konva.Node.html#cache (node cache, `pixelRatio`)
  - CSS Color 4 hex notation `#rrggbbaa` (supported by canvas `fillStyle` in current browsers)

## Decision log

- **Scope (which colours):** colour border, Polaroid card, text colour, text outline. — *Rationale:*
  developer's choice. Corners, background, gradient, overlay, tint, shadow are not in scope.
- **UI + storage:** native picker + opacity slider; value stored as one string, `#rrggbbaa` when not
  opaque. — *Rationale:* no migration, no backend change, Konva accepts it. *Rejected:* separate
  `opacity` field per colour in the DTOs (more model and merge code); custom colour picker (much more
  work, a library would need approval); native `alpha` attribute (no Chrome/Firefox support, CSS
  `color()` output).
- **Value format:** opacity 100 % → `#rrggbb`; below → `#rrggbbaa` (lowercase hex). — *Rationale:*
  existing values and comparisons stay unchanged.
- **Photo shadow under a transparent border/card:** no change of the shadow technique. The opaque black
  `shadowCaster` shows through a transparent border, so the border looks darker. Known limitation; the
  user must avoid shadow + transparent border. — *Rationale:* simplest. *Rejected:* (A) shadow-only
  caster (draw the caster off-screen and move only its shadow back; needs per-draw calculation of
  rotation, zoom and export pixel ratio); (B) caster only under the image area when the border is not
  opaque (border casts no shadow). Background info: a canvas shadow takes its colour from `shadowColor`
  but its strength from the alpha of the drawn shape, so a transparent caster casts no shadow.
- **UI hint for that limitation:** no hint. — *Rationale:* the effect is visible on the canvas, a static
  hint adds clutter.
- **Transparent text + outline:** fix it (only the outer half of the outline is visible). — *Rationale:*
  developer's choice.
- **Outline fix technique:** Konva group cache (A): a group with an outline `Konva.Text` (stroke) and an
  eraser `Konva.Text` (same text, fill, `globalCompositeOperation: 'destination-out'`), cached with
  `cache({ pixelRatio })`; the transparent fill text is drawn on top. The cache is rebuilt when the text
  props, the zoom or the export pixel ratio change. Used only when text alpha < 100 % and the outline is
  on; all other texts keep the current single `Konva.Text`. — *Rejected:* (B) custom shape that draws
  into an own off-screen canvas each frame (more own code); using the new drawing for all texts (risk for
  existing texts).
- **Text shadow with transparent text:** the shadow shows through transparent letters (like glass, same
  result with and without outline). — *Rejected:* cut the shadow out under the letters (would need the
  cached drawing also for transparent text without outline).
- **Outline fix: `Group.isolated` instead of `cache()` (agent, step 3, 2026-12-06 — deviation, needs
  the developer's OK):** the ring group uses Konva's `isolated: true` (Konva 10.9.1, public API,
  `GroupConfig.isolated`) instead of `cache({ pixelRatio })`. Same principle (children composited in an
  own buffer, the eraser cannot erase the layer below), but Konva redraws the buffer on every draw at
  the pixel ratio of the target canvas. — *Rationale:* sharp at every zoom and in the export / thumbnail
  without any rebuild hook in `CollageRenderer` or `page-image-renderer.ts`; no resampling of a bitmap
  when rotated; the buffer is limited to the visible canvas area (a cache at high zoom would be a very
  large bitmap, e.g. 200 mm × 40 px/mm = 8000 px wide, over Safari's canvas area limit); hit graph and
  bounds stay normal Konva nodes. *Cost:* one offscreen composite per draw for each such text (only
  semi-transparent texts with an outline). `doc/architecture.md` already avoids `cache()` per zoom/DPI
  for filters for the same reason. *Rejected:* `cache()` as planned (needs rebuild on zoom and in the
  export, bitmap size risk).
- **Shadow of the ring (agent, step 3, 2026-12-06 — limitation, needs the developer's decision):** the
  shadow stays on the fill text only; the outline ring casts no shadow. Reason: a correct "glass"
  shadow needs the shadow of the finished drawing (ring + transparent fill) as one image. Checked in
  Konva 10.9.1 source: groups (also isolated or cached) have no shadow (`Group._drawChildNodes`,
  `Node._drawCachedSceneCanvas` apply only opacity and composite op); only a single shape gets a
  shadow of its own drawing (`Shape.drawScene` buffer path). Checked variants and why not used:
  (1) shadow on the outline text inside the ring group: the eraser also erases the ring shadow under
  the letters (no glass there), and fill shadow + ring shadow overlap and give a darker band;
  (2) shadow on the fill text drawn above the ring: the shadow covers the outline;
  (3) shadow caster + erase its body: the shadow under the letters is lost (= the rejected "cut out");
  (4) caster moved off-canvas with a compensating shadow offset: per-draw calculation of rotation,
  zoom and pixel ratio (rejected already for photos), and the isolation buffer would grow to the whole
  canvas; (5) `cache()` + CSS `drop-shadow` filter: `ctx.filter` is not in Safari (see architecture
  doc), Konva's fallback has no drop-shadow, and cache has the rebuild problems; (6) `Konva.Image` of
  a `toCanvas()` bitmap with shadow: changes the group bounds/transformer box, needs rebuild hooks.
  The only exact technique is own drawing (a `Konva.Shape` with a `sceneFunc` that draws stroke,
  erase and fill of the text lines itself; Konva's buffer path then gives the shadow of the result).
  It must copy Konva's line placement (align, baseline from font metrics) and is more own code
  (rejected option (B) of the outline technique). Open question for the developer.
- **Outline ring technique: `Group.isolated` accepted (developer, 2026-12-06):** the deviation from
  `cache({ pixelRatio })` (entry "Outline fix: `Group.isolated`…") is approved. — *Rationale:* always
  sharp at every zoom and export resolution, no rebuild hooks, no big bitmaps.
- **Outline of a transparent text casts no shadow: accepted (developer, 2026-12-06, option a):** known
  limitation (entry "Shadow of the ring"). — *Rejected:* (b) shadow cut out under the letters; (c) own
  `Konva.Shape` `sceneFunc` drawing (much more code, copies Konva text layout).
- **Opacity control layout:** slider on its own full-width row below the picker row, label
  "Opacity: N %", 0–100 %, step 1. Live preview while sliding, the same as the picker of that field
  (`previewed`); commit on release. — *Rejected:* number field next to the picker (rows already full);
  popover (more UI code).
- **Component split:** new `OpacityField` (`fields/opacity-field.ts`) bound to the same colour control
  and placed after the field row; `ColorField` shows only the RGB part and writes RGB + the existing
  alpha. — *Rationale:* the native input rejects `#rrggbbaa` and would delete the alpha; a separate
  component can be placed below the row.
- **Testing:** manual only.

## Testing strategy

No automated tests (none exist in the project). Each step: `cd frontend && npx ng build` without errors,
then the manual test steps of the step. Check every step also in the PNG export and after a page reload.

## Steps

### Step 1 — Opacity UI + colour border / Polaroid card
- **Status:** done (reviewed 2026-12-06)
- **What:**
  - Helpers in `frontend/src/app/features/editor/fields/color-alpha.ts`: split `#rrggbb[aa]` into RGB
    (`#rrggbb`) and alpha (0–100 %), join RGB + alpha back (100 % → `#rrggbb`).
  - `ColorField`: no direct `[formControl]` binding on the native input any more; shows the RGB part,
    on input/change writes RGB + the existing alpha into the control; `previewed` emits the full value
    (with alpha). Without alpha in the value the output stays `#rrggbb` (tint, background etc. unchanged).
  - New `OpacityField` (`fields/opacity-field.ts`): `mat-slider` 0–100, step 1, label
    "Opacity: N %" (i18n `@@editor.color.opacity`, aria `@@editor.color.opacityAria`), inputs `control`,
    outputs `previewed(string)` (full colour value) and `committed()`; style like the overlay opacity
    slider.
  - `BorderFields`: `OpacityField` below the colour border row and below the Polaroid row; previews via
    the existing `colorPreview` output, commit via `committed`.
  - i18n: extract, add German texts.
- **Acceptance criteria:**
  - Photo panel and collage settings (default border): colour border and Polaroid card show an opacity
    slider; moving it previews live on the canvas, release commits (undo works).
  - 50 % white border on a photo over a coloured background: the background shows through the border;
    the photo does not show through. With a photo shadow on, the border looks darker (known limitation).
  - Changing the RGB colour in the picker keeps the opacity.
  - Reload: values stay. PNG export shows the transparency.
  - Existing collages look unchanged; other colour fields (background, tint, shadow, corners) work as
    before.
- **Notes:**
  - New `fields/color-alpha.ts`: `colorRgb(value)` (`#rrggbb`, lower case), `colorOpacityPercent(value)`
    (0–100, 100 without alpha), `joinColorAlpha(rgb, percent)` (100 % → `#rrggbb`, else `#rrggbbaa`
    lower case, percent clamped and rounded).
  - `fields/color-field.ts`: no `[formControl]` / `ReactiveFormsModule` any more. The native input shows
    `colorRgb(control.value)`; on `input` it writes the picked RGB + the existing alpha part (kept
    byte-exact, not re-rounded) with `control.setValue` + `markAsDirty`, and emits `previewed` with the
    full value. Value without alpha → stays `#rrggbb`. `committed` unchanged (native `change`).
  - New `fields/opacity-field.ts` (`app-opacity-field`): `mat-slider` 0–100 step 1, label
    `@@editor.color.opacity`, aria `@@editor.color.opacityAria`, layout/style like the overlay opacity
    slider. Inputs `control`; outputs `previewed(string)`, `committed()`. On `input` it sets the control
    to RGB + new alpha and emits `previewed`; `change` emits `committed`.
  - Sync from outside (reset, undo, other photo): new `fields/control-value.ts` `controlValue(control)`
    gives a local signal (`linkedSignal` of `control().value`) that `ColorField` and `OpacityField` read
    in their template (angular 22: OnPush by default). An effect registers
    `FormControl.registerOnChange` once per control instance (public API; `setValue`/`reset` call it for
    every model-to-view update, also with `emitEvent: false`; only `emitModelToViewChange: false`
    skips it) and sets the signal; callbacks of a control that is no longer the input are ignored. This
    works independent of change detection of the owner (like the old `[formControl]` value accessor) and
    is needed for step 2 (text sections reset with `emitEvent: false`). Both fields also `set` the
    signal when they write the control themselves. No public unregister exists (`_unregisterOnChange`
    is private); the callback stays on the control, acceptable because a control lives as long as its
    owner form and the callback only sets a signal. Owners (`photo-adjust-section` tint reset, border,
    shadow, text, background sections) are unchanged; none of them disables a colour control (the old
    directive would have disabled the native input).
  - `fields/border-fields.ts`: `<app-opacity-field>` below the colour border row and below the Polaroid
    row; `previewed` → `colorPreview`, `committed` → `committed`. Corners colour has no opacity slider.
  - i18n: `messages.json` extracted; `messages.de.json` has "Deckkraft: {$INTERPOLATION} %" and "Deckkraft".
  - Verified: `cd frontend && npx ng build` OK, no new warnings. Manual tests of the acceptance criteria
    NOT done by the agent.
  - Deviation: none.

### Step 2 — Text colour and outline opacity
- **Status:** done (reviewed 2026-12-06)
- **What:** `OpacityField` below the "Size (pt) | Colour" row in `text-panel/text-edit-section.html` and
  below the outline row in `text-panel/text-outline-section.html` (also used in the toolbar popover).
  Commit on release (these fields have no live preview today; keep that). No drawing change.
- **Acceptance criteria:** text colour and outline colour can be set semi-transparent, in the panel and
  in the toolbar popover; reload and PNG export keep it. Known in this step: with transparent text +
  outline, the inner half of the outline shows through the letters (fixed in step 3).
- **Notes:**
  - `text-edit-section.html`: `<app-opacity-field [control]="form.controls.color" (committed)="commit()" />`
    below the "Size (pt) | Colour" row. `text-outline-section.html`: same with `outline.color`, inside
    `@if (outlineEnabled())`, below the "Width | Colour" row. `OpacityField` added to `imports` of
    `text-edit-section.ts` and `text-outline-section.ts`. No `previewed` binding.
  - The toolbar popover (`toolbar/selection-toolbar.html`, `@case ('textOutline')`) uses the same
    `app-text-outline-section` component, so it has the slider too. Layout: the section host is a flex
    column with `gap: 12px` (`fields/panel-section.scss` via `text-section.scss`) and the slider is
    full width; `.popover-body` has no fixed width. No style change needed.
  - Text props compare (`text-props.ts`: `a.color === b.color`, `a.outline.color === b.outline.color`)
    and the sections' `sameShown*` functions compare plain strings: `#rrggbbaa` works. The sections
    reset their forms with `emitEvent: false`; `OpacityField`/`ColorField` follow that through
    `controlValue` (step 1).
  - Behaviour note: the sections emit `preview` on every form `valueChanges`, and `OpacityField`/
    `ColorField` call `control.setValue` while moving. So the canvas text previews live during the
    slider move, the same as the colour picker does today (no extra binding). Commit on release.
  - No i18n change (reuses `@@editor.color.opacity` / `@@editor.color.opacityAria`).
  - Verified: `cd frontend && npx ng build` OK, no new warnings. Manual tests NOT done by the agent.
  - Deviation: none (only the live-preview note above, which comes from the existing section design).

### Step 3 — Outline fix for transparent text
- **Status:** done (reviewed 2026-12-06); shadow of the outline: limitation
  accepted by the developer (2026-12-06)
- **What:** in `canvas/text-view.ts`, when text alpha < 100 % and the outline is on: draw the outline in
  a cached group (outline `Konva.Text` with stroke + eraser `Konva.Text` with `destination-out`), the
  transparent fill text on top; rebuild the cache on text props change, zoom change and in the export
  with the export pixel ratio. The shadow must show through the transparent letters and also come from
  the outline; check which technique works (shadow on the cached group/its drawing, or on a bitmap of
  it). If no technique works, stop and ask the developer. Selection box, hit area (click selects the
  text) and transformer must behave as before. Other texts keep the current single `Konva.Text`.
- **Acceptance criteria:** transparent text with outline: only the outer outline is visible, the letters
  show the content below in the text colour; sharp at every zoom and in a high-DPI PNG export; text
  shadow visible and shows through the letters; selection, drag, resize, rotate and edit work as before;
  opaque texts look unchanged.
- **Notes:**
  - Only `frontend/src/app/features/editor/canvas/text-view.ts` changed. No change in
    `collage-renderer.ts`, `page-image-renderer.ts` or other `TextView` users; the public API of
    `TextView` is unchanged.
  - Nodes: `group` (name `text`, draggable) → `text` (as before: layout, wrap, box size, hit box,
    shadow) and `ring` (`Konva.Group`, `isolated: true`, `visible: false` by default) →
    `outlineText` (`fillEnabled: false`, stroke = outline colour, `strokeWidth = widthMm * 2`,
    `lineJoin: 'round'`) + `eraserText` (`fill: 'black'`, `globalCompositeOperation:
    'destination-out'`, `listening: false`). Order: `text` first, `ring` on top (the ring and the
    letters do not overlap; the ring covers the fill shadow).
  - `showProps`: `ringed = outline on (enabled, width > 0) && colorOpacityPercent(color) < 100`.
    Not ringed → `text` exactly as before (stroke on it, ring hidden) → no visual change for opaque
    texts or texts without outline. Ringed → `text` has `strokeEnabled: false` (fill + shadow only),
    ring visible, both ring texts get the same layout attributes (new helper `textLayoutAttrs`).
  - Technique: `Group.isolated` instead of `cache()` (deviation, see decision log): no zoom/export hook
    needed. Export (`page-image-renderer.ts`) draws the same views on a layer canvas with pixel ratio
    1 at `dpi / 25.4` px per mm; Konva's isolation buffer takes the target canvas's pixel ratio and the
    current transform (`SceneCanvas._prepareIsolationCanvas`), so the ring is drawn at export
    resolution. Same for the thumbnail. Buffer bounds: `Group.getClientRect({ _forDrawing })` → Text
    `_getSelfRectForDrawing` (lines + 1 em) + stroke padding (`strokeWidth / 2`, round join) → no cut
    off.
  - Hit / bounds: hidden ring → not drawn, no hit, not in `getClientRect` (Konva skips invisible
    children). Ringed: hit = `text` box + `outlineText` box with hit stroke (`hitStrokeWidth` auto =
    stroke width) = same area as the single text with stroke. Box without stroke (transformer with
    `ignoreStroke`, toolbar anchor) = same box. `frameBox`/`textBox`/snapping read `text` as before.
  - `relayout` measures all three texts (hidden ring texts too, else a later `showProps` with the same
    attributes would keep the fallback-font layout).
  - Shadow: on `text` (fill) only. Shows through the transparent letters (canvas shadow strength =
    alpha of the drawn fill), ring drawn on top. **Limitation: the outline casts no shadow** (decided
    "outline must also cast the shadow" is not met; no clean technique, see decision log and Open
    questions).
  - Known small effect: at the inner edge of the ring, the anti-aliased eraser edge and the
    anti-aliased fill edge can leave a faint seam (standard conflation of two anti-aliased edges).
    Not seen by the agent (no visual test).
  - Verified: `cd frontend && npx ng build` OK, no warnings. Export path checked by reading the code
    (no change needed). Manual tests NOT done by the agent.

### Step 4 — Documentation
- **Status:** done (reviewed 2026-12-06)
- **What:** `doc/architecture.md`: colour format `#rrggbb[aa]` for the in-scope colours, `OpacityField`,
  outline drawing for transparent text, known limitations. Set this plan to `done` and move it to
  `doc/agent-plans/done/`.
- **Acceptance criteria:** docs describe the current state; plan in `done/`.
- **Notes:**
  - `doc/architecture.md`: new block "Colour transparency" in the Data model section, after the "Photo look"
    paragraph and before "Photo adjustments": storage format,
    `ColorField`, `OpacityField`, `color-alpha.ts`, `control-value.ts` (why: OnPush default,
    `registerOnChange`), isolated outline ring in `canvas/text-view.ts`, the two known limitations.
    The `fields/` row in the frontend table now lists "opacity".
  - Plan moved to `doc/agent-plans/done/` with plain `mv` (no staging). Relative links fixed. The only
    link to the old path (`005-image-fill-mask.md`) is fixed.
  - No code changed in this step.

## Open questions

None (both questions of step 3 were decided by the developer on 2026-12-06, see the decision log).

## Current state / Next action

Feature done: all steps implemented and manually tested and approved by the developer (2026-12-06).
Follow-up idea: [../007-transparency-blur.md](../007-transparency-blur.md) (blur behind transparent text
and borders).
