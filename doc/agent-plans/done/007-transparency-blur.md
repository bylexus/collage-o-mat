# Blur behind transparent text and borders (frosted glass)

**Ticket/Source:** none (idea of the developer, 2026-12-06, found while testing
[001-fill-border-alpha.md](001-fill-border-alpha.md))
**Branch:** none
**Status:** done

## Goal

Transparent text and transparent borders (colour border, Polaroid card) also support blur: the content
that shows through the transparent area (page background, other photos, texts below) is blurred, like
frosted glass. The user sets a blur radius per text and per border.

Developer's original wording: "transparent text/borders are fine, now they should also support blur
(e.g. if text is transparent, the visible background should be blurred)"

## Scope

**In scope:**
- Blur behind the text letters and the text outline (one value per text).
- Blur behind the colour border ring and the Polaroid card area (one value per border type, per photo
  and in the collage default border).
- Same result in the editor, the PNG/JPG export and the collage thumbnail.

**Out of scope:**
- Blur behind photo corners, shapes (plan [004-geometric-shapes.md](../004-geometric-shapes.md)), page
  background overlay.
- Fixing the other known limitations of 001 when blur = 0 (photo shadow helper rect shows through a
  transparent border; the outline of a transparent text casts no shadow).
- Backend changes (props and settings are stored as JSON without checks).
- Automated tests.

## Rough Architecture / Concept

- **Data:** new number fields (mm, world unit, default 0 = no blur):
  `TextProps.backdropBlurMm`, `ColorBorderSettings.backdropBlurMm`,
  `PolaroidBorderSettings.backdropBlurMm`. Missing values (old collages, old per-photo borders) are read
  as 0 by the existing normalize/merge code → no migration.
- **Rendering ("backdrop blur"):** the editor and the export each draw everything on **one** Konva
  layer, in z-order (`canvas/collage-renderer.ts:90`, `canvas/page-image-renderer.ts:214`). So, when a
  node draws, the layer canvas already holds everything below it. A glass node reads these pixels in its
  area (`getImageData`, device px, plus padding for the blur radius), scales them down so the blur
  radius is ~16 px, blurs them with Konva's stack blur (`konva/lib/filters/Blur`, same as
  `canvas/blurred-image.ts`), and draws the result back, clipped/masked to the shape (letters + outline,
  or the border ring). Then the transparent colour is drawn on top as today. Computed live on every
  draw; skipped completely when the colour is opaque or the blur is 0.
- **Why:** correct at all times (a photo moving below updates the glass), the same code for editor,
  export and thumbnail, independent of zoom/DPI, no new library. `ctx.filter = 'blur()'` is not usable
  (Safari only behind a flag, see `done/background-image-blur.md`).
- **Border + shadow:** the backdrop of a photo border is read **before** the photo's black shadow
  helper rect (`shadowCaster`) is drawn, and the opaque blurred backdrop is drawn into the border ring,
  so the frosted border does not show the black helper rect.

## Context for a new agent

- **Sources read:**
  - `AGENTS.md`: Angular 22 (standalone, signals, **OnPush by default**), Angular Material, Konva; no new
    libraries without approval; UI texts English + i18n (`i18n="@@<feature>.<key>"`, German in
    `src/locale/messages.de.json`); verify with `npx ng build`; no automated tests; no commits unless
    asked.
  - `doc/agent-plans/done/001-fill-border-alpha.md`: colours are `#rrggbb` or `#rrggbbaa`; helpers
    `frontend/src/app/features/editor/fields/color-alpha.ts` (`colorRgb`, `colorOpacityPercent`,
    `joinColorAlpha`); `fields/opacity-field.ts` (`OpacityField`, slider "Opacity: N %");
    `fields/control-value.ts` (`controlValue(control)` → signal of a `FormControl` value, updated through
    `registerOnChange`, needed because of OnPush). Text outline for transparent text: in
    `canvas/text-view.ts` a `ring` group (`isolated: true`) with `outlineText` (stroke) +
    `eraserText` (`destination-out`), drawn on top of `text` (fill + shadow) when the outline is on and
    the text alpha < 100 %.
  - `doc/agent-plans/done/background-image-blur.md`: background image blur uses a small pre-blurred copy
    with Konva stack blur; `ctx.filter` rejected (Safari: only behind a flag, caniuse checked
    2026-11-14); working resolution chosen so the radius is `TARGET_RADIUS_PX` (16) px, radius clamped to
    1..180 (Konva `MAX_RADIUS`); edges clamped. Konva types `Blur` as `Filter`, so it is called as
    `(Blur as FilterFunction).call({ blurRadius: () => r } as never, imageData)`.
- **Key files and directories:**
  - `frontend/src/app/core/models/collage.ts` — `ColorBorderSettings` (~line 66),
    `PolaroidBorderSettings` (~line 75), defaults (~line 416), `normalizeBorder` (~line 543).
  - `frontend/src/app/core/models/photo.ts` — per-photo border; `effectiveBorder` (own or collage
    default) used by `canvas/photo-view.ts`.
  - `frontend/src/app/core/models/text.ts` — `TextProps` (~line 37); defaults in
    `frontend/src/app/features/editor/text-props.ts` (also `sameShown*` compare functions).
  - `frontend/src/app/features/editor/fields/border-fields.ts` — border UI (colour border row
    "Width | Colour" + `OpacityField`; Polaroid row "Format | Card colour" + `OpacityField`); outputs
    `committed`, `colorPreview(string)`. Used by `photo-panel/photo-border-section.*` (per photo) and
    `settings-panel/appearance-settings-section.ts` (collage default border). Preview of non-colour
    values: check how the owners preview (they may preview on form `valueChanges`).
  - `frontend/src/app/features/editor/text-panel/text-edit-section.html/.ts` — text colour + opacity;
    `text-panel/text-outline-section.*` — outline (also in the toolbar popover).
  - `frontend/src/app/features/editor/settings-panel/appearance-settings-section.ts` (~line 160–170,
    ~line 325–385) — background image blur slider "Blur: N" in the display unit (`toDisplayLength`,
    `lengthUnit()`): the pattern for the new slider.
  - `frontend/src/app/features/editor/canvas/photo-view.ts` — node order in the outer `group`:
    `shadowCaster`, `content` (clip = frame: `border` rect of frame size with `layout.fill`, then
    `picture` clipped to `layout.inner`), `corners`. `drawBorder`, `drawShadow`.
  - `frontend/src/app/features/editor/border-geometry.ts` — `borderLayout()` → `fill`, `inner`
    (ring = frame minus `inner`).
  - `frontend/src/app/features/editor/canvas/text-view.ts` — `group` → `text`, `ring`.
  - `frontend/src/app/features/editor/canvas/blurred-image.ts` — existing stack-blur usage to copy.
  - `frontend/src/app/features/editor/canvas/image-cache.ts` — photos load from the app's own `/api`
    URLs (same origin), so `getImageData` on the layer canvas is allowed (`adjusted-image.ts:35` already
    reads photo pixels).
  - `frontend/src/app/features/editor/canvas/crop-mode.ts` — in crop mode a ghost image is drawn below
    the photo on the same layer.
  - `frontend/src/app/features/editor/canvas/selection-transformer.ts` — transformer on the same layer,
    moved to top (drawn after the glass nodes, so not in the backdrop).
- **Existing patterns to follow:** background image blur slider (UI), `blurred-image.ts` (stack blur),
  `OpacityField` + `controlValue` (OnPush-safe field sync), `BorderFields` preview/commit.
- **Commands:**
  - Build check: `cd frontend && npx ng build`
  - i18n: `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, then add German to
    `src/locale/messages.de.json` (use "ss", never "ß", in new German text).
  - Run (dev container): `make backend-run`, `make frontend-serve` → http://localhost:4200
- **Domain terms:** *backdrop* = what is already drawn below a node; *glass node* = the node that draws
  the blurred backdrop; *ring* = border area = frame minus the inner area.
- **External references:**
  - https://caniuse.com/mdn-api_canvasrenderingcontext2d_filter (`ctx.filter`, Safari behind a flag)
  - https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/getImageData
  - Konva 10.9.1 sources in `frontend/node_modules/konva` (`lib/filters/Blur.js`, `lib/Group.js`
    `isolated`, `lib/Shape.js` `sceneFunc`).

## Decision log

- **Scope:** text letters, text outline, colour border, Polaroid card. — *Rationale:* developer's choice.
- **Text setting:** one value per text (`TextProps.backdropBlurMm`) for letters and outline. —
  *Rejected:* two values (letters / outline).
- **Border setting:** per type (`color.backdropBlurMm`, `polaroid.backdropBlurMm`), also in the collage
  default border. — *Rationale:* same pattern as the other per-type values. *Rejected:* one shared value.
- **Control and range:** slider "Blur: N mm" (display unit), 0–10 mm, step 0.5, default 0, below the
  opacity slider; live preview while sliding, commit on release. — *Rejected:* 0–30 mm range; length
  number field.
- **Slider visibility:** only when the colour is not opaque (text: text colour or outline colour < 100 %;
  border: border/card colour < 100 %). The stored value is kept while hidden. — *Rejected:* always
  visible.
- **Rendering:** live on every draw, reduced resolution (radius ~16 px), Konva stack blur; skipped when
  opaque or blur = 0. — *Rejected:* cached backdrop (invalidation when anything below changes is
  complex, stale blur risk); export-only blur (editor would not match the export); `ctx.filter` (Safari).
- **Border backdrop and shadow:** the backdrop is read before the `shadowCaster` draws; the opaque
  blurred backdrop is drawn into the ring, so the black helper rect is not visible in a frosted border.
  The photo's own shadow is then not visible through the frosted ring. Blur = 0: unchanged (001
  limitation stays). — *Rejected:* read at border draw time (frosted border would include the blurred
  black rect).
- **Page edges:** only pixels inside the page are used; edge pixels are repeated (clamp), so the blur does
  not fade at the page edge (same rule as the background blur).
- **Text mask:** the blurred backdrop is masked to letters + full outline stroke; opaque parts drawn on
  top hide it.
- **Text shadow:** drawn after the blurred backdrop (shows on top of the blur through transparent
  letters), same "glass" rule as in 001.
- **Crop mode:** the crop ghost image below the photo is part of the backdrop of a frosted border
  (editor only). Accepted.
- **Same origin:** photos come from the app's own `/api` URLs, so reading the canvas is allowed.
- **Testing:** manual only.
- **Workflow:** the developer approved implementing all steps at once with sub-agents; the developer
  tests at the end.
- **Glass area of a border (agent, step 1, 2026-12-06):** the blurred backdrop is drawn into the
  whole frame clip below the border rect, not clipped to the ring; the image covers the inner area.
  — *Rationale:* same as the existing frame-size border rect, no extra clip path. Effect only for
  photos with transparent pixels.
- **Shared slider component (agent, step 1, 2026-12-06):** `fields/backdrop-blur-field.ts`
  (`BackdropBlurField`, `BACKDROP_BLUR_LIMITS`) for the border and, in step 2, the text.
  `controlValue` is now generic. `BorderFields` has a new output `previewed` for the blur preview.
- **Page clamp in device px (agent, step 1, 2026-12-06):** `PhotoView.update` gets the page size
  (step 2: `TextView` needs the same). The page box is rounded inwards to whole device px.
- **Text props normalized on load (agent, step 2, 2026-12-06):** `TextProps.backdropBlurMm` is a
  required field; `normalizeText` (`text-props.ts`) sets a missing/invalid value to 0 in
  `EditorStore.load` (the only place texts come from the backend). — *Rejected:* optional field with
  `?? 0` at every reader.
- **Text mask technique (agent, step 2, 2026-12-06):** one glass shape (capture + masked draw in the
  same `sceneFunc`), mask = a detached `Konva.Text` with the same layout attributes drawn with
  `drawScene` into a Konva `SceneCanvas` (pixel ratio 1, device px of the capture area) whose
  transform is the glass shape's context transform minus the area origin; the blurred backdrop is
  then drawn into it with `source-in`. — *Rationale:* Konva's own text layout and glyph drawing, so
  the mask lines up exactly with `text`; public API (`SceneCanvas`, `Shape.drawScene`); no Konva
  buffer canvas (opacity 1, no shadow). *Rejected:* `Group.isolated` with a `source-in` child (the
  glass would have to be both a backdrop reader and a child of an isolated buffer, where the layer
  pixels are not available).
- **Glyph overhang margin (agent, step 2, 2026-12-06):** the capture area is the text box + outline
  half-stroke + 0.5 × font size on every side (`GLYPH_OVERHANG_EM`), because glyphs may reach out of
  the Konva box (line height 1, italic/script fonts). Glyph parts beyond it get no glass.
- **Slider reuse (agent, step 2, 2026-12-06):** the text uses `BackdropBlurField` with the existing
  i18n ids (`@@editor.color.backdropBlur`, `@@editor.color.backdropBlurAria` "Blur behind the
  colour"); no new texts.

## Testing strategy

No automated tests. Each step: `cd frontend && npx ng build` without errors or warnings. The developer
runs the manual tests (acceptance criteria) at the end, in the editor, after a reload, in the PNG/JPG
export (high DPI) and in the collage thumbnail.

## Steps

### Step 1 — Shared backdrop blur + border blur
- **Status:** done (reviewed 2026-12-06)
- **What:**
  - New module `frontend/src/app/features/editor/canvas/backdrop-blur.ts`: from a 2D context and an
    area in device px (plus the page area in device px for clamping) and a radius in device px, return a
    blurred canvas of that area (scaled down so the radius is ~16 px, Konva stack blur, edge pixels
    clamped to the page). Device px come from the current context transform (works for zoom, pixel
    ratio and export).
  - Model: `backdropBlurMm` in `ColorBorderSettings` and `PolaroidBorderSettings` (default 0,
    `normalizeBorder`, per-photo border merge → missing = 0).
  - UI: in `BorderFields`, a blur slider (0–10 mm, step 0.5, display unit, label "Blur: N mm", i18n)
    below the opacity slider of the colour border and of the Polaroid card, only visible when that colour
    is not opaque. Live preview + commit on release, OnPush-safe (like `OpacityField`).
  - Rendering in `canvas/photo-view.ts`: for type `color`/`polaroid` with alpha < 100 % and blur > 0,
    read the backdrop before `shadowCaster` draws (e.g. a capture node as the first child of the photo
    group), and draw the blurred backdrop into the ring (frame minus `inner`, rotated with the frame),
    before the transparent border fill. No change when blur = 0.
- **Acceptance criteria:** frosted colour border and Polaroid card on a photo over a busy background:
  the ring shows the blurred page tinted by the border colour; correct when rotated, at every zoom, in a
  high-DPI export and in the thumbnail; with a photo shadow on, no black in the ring; dragging another
  photo below updates the glass; no visible seam at the page edges; blur slider shown only when the
  colour is not opaque; reload keeps values; old collages look unchanged; editor stays responsive with
  a few frosted photos.
- **Notes:**
  - **Files:** new `canvas/backdrop-blur.ts`, new `fields/backdrop-blur-field.ts`; changed
    `core/models/collage.ts`, `photo-border.ts`, `border-geometry.ts`, `canvas/photo-view.ts`,
    `canvas/collage-renderer.ts`, `canvas/page-image-renderer.ts`, `fields/border-fields.ts`,
    `fields/control-value.ts`, `photo-panel/photo-border-section.{ts,html}`,
    `settings-panel/appearance-settings-section.ts`, `src/locale/messages.json` (extracted),
    `src/locale/messages.de.json`.
  - **Model:** `ColorBorderSettings.backdropBlurMm`, `PolaroidBorderSettings.backdropBlurMm` (default 0
    in `defaultCollageSettings`, `normalizeBorder` with `numberOr`). Per-photo borders are not
    normalized on load: `ownBorder` (`photo-border.ts`) returns a copy with 0 for a missing/invalid
    blur (the stored border is returned as is when both values are numbers); `isBorderSettings` does
    not require the field (old borders stay valid). `sameBorder` compares both values.
  - **Layout:** `BorderLayout.backdropBlurMm` (`border-geometry.ts`): the blur of the type in use,
    only if its colour is not opaque (`colorOpacityPercent < 100`, the same test as the slider) and
    blur > 0; else 0 (no fill, opaque fill, type `none`/`corners`, colour width 0).
  - **`canvas/backdrop-blur.ts`:** `blurBackdrop(source, area, clamp, radiusPx, target)` (pure canvas
    code): reads only `area ∩ clamp` of the source canvas with `drawImage` into a small working
    canvas (`willReadFrequently`, reused, resized only when the size changes; `copy` composite),
    scale = min(1, 16 / radius px) so the working radius is ~16 px, fills the rest of the area with
    the edge pixels (`repeatEdges`, `Uint32Array` fill/copyWithin), Konva stack blur (radius clamped
    1..180), `putImageData`. `BackdropBlur` class (Konva glue): `capture(context, node, local, page,
    blurMm)` and `draw(context)`, both called from custom-shape `sceneFunc`s.
    - Device px: `context._context.getTransform()` inside the `sceneFunc` (Konva has applied the
      node's absolute transform and the canvas pixel ratio; Konva itself reads it the same way in
      `SceneCanvas._prepareIsolationCanvas`, Konva 10.9.1). World → device = (context transform) ×
      (node absolute transform)⁻¹ × (layer absolute transform); px per mm = √|det|. So zoom, pan,
      HiDPI, export DPI (stage scale, pixel ratio 1) and the thumbnail work without hooks.
    - Read area = axis-aligned device bounding box of the frame (rotated frames: the box of the 4
      corners, rounded outwards) + radius padding, cut to the canvas bitmap + padding (no huge
      working canvas at high zoom). Clamp area = page (world `0,0,w,h`, rounded inwards so the
      anti-aliased page edge with workspace pixels is not used) ∩ canvas bitmap.
    - `draw` sets the identity transform (the group clip is kept, it is in device space) and draws
      the working canvas scaled back to the area. A capture is used once and then dropped; it is
      only drawn on the same canvas element it was read from.
  - **`canvas/photo-view.ts`:** two custom `Shape`s (no size → Konva skips them in
    `Container.getClientRect`, so bounds, transformer box and toolbar anchor are unchanged;
    `listening: false` → `shouldDrawHit` false, not in the hit canvas; plain shapes without
    shadow/opacity → no Konva buffer canvas, they draw directly on the layer canvas):
    `backdropCapture` = first child of the outer group, before `shadowCaster` (reads the frame area
    in frame-local mm, so rotation and a transformer scale apply); `backdropGlass` = first child of
    `content` (frame clip), below `border`. Both visible only when `layout.backdropBlurMm > 0`.
    `PhotoView.update` has a new `page` parameter (callers: `collage-renderer.ts`,
    `page-image-renderer.ts`).
  - **UI:** `BackdropBlurField` (`app-backdrop-blur-field`, reusable for step 2):
    `FormControl<number>` in mm, `mat-slider` 0–10 step 0.5 (`BACKDROP_BLUR_LIMITS`), label
    "Blur: N <unit>" in the display unit (`toDisplayLength`, like the background blur), outputs
    `previewed(number)` / `committed()`, OnPush-safe via `controlValue` (made generic `<T>`).
    `BorderFields`: `backdropBlurMm` controls (with limit validators) in the `color` and `polaroid`
    groups; slider below the opacity slider, shown only while `colorOpacityPercent(colour) < 100`
    (colour followed with `controlValue`, so picker, opacity slider and resets update it); new output
    `previewed` → owners `previewBorder()` emit `borderFromForm(...)` as preview
    (`photo-border-section`, `appearance-settings-section`). i18n ids `@@editor.color.backdropBlur`
    ("Blur: …", de "Unschärfe: …") and `@@editor.color.backdropBlurAria` ("Blur behind the colour",
    de "Unschärfe hinter der Farbe").
  - **Deviation:** the glass is drawn into the whole frame clip, not only the ring (frame minus
    `inner`). The image (or the placeholder) is drawn on top and covers the inner area, the same way
    the existing border rect is of frame size. Visible difference only for a photo with transparent
    pixels (e.g. a PNG with alpha): there the blurred backdrop shows through, as the border colour
    already does today.
  - **Known effects:** in the editor, a frosted border beside the page shows the repeated page edge
    pixels (opaque glass) instead of the workspace (export/thumbnail: outside the image anyway). A
    frame at the edge of the visible editor canvas repeats the canvas edge pixels for the part out of
    view (only the blur near the view edge differs slightly while panning). Cost per frosted photo
    and draw: one GPU → CPU read of the frame area at reduced resolution + one stack blur of about
    (frame size in px × 16 / radius px)²; not measured.
  - Verified: `cd frontend && npx ng build` OK, no warnings. Prettier OK for the changed files.
    Manual tests NOT done by the agent.

### Step 2 — Text blur
- **Status:** done (reviewed 2026-12-06)
- **What:**
  - Model: `TextProps.backdropBlurMm` (default 0 in `text-props.ts`; missing = 0; include it in the
    `sameShown*` compare).
  - UI: blur slider in `text-panel/text-edit-section` below the text opacity slider, visible when the
    text colour or the outline colour (if the outline is on) is not opaque. Live preview + commit on
    release.
  - Rendering in `canvas/text-view.ts`: a glass node before `text` that reads the backdrop under the text
    bounds (letters + outline), blurs it with `backdrop-blur.ts`, masks it to the letter shapes + full
    outline stroke (offscreen mask, e.g. `source-in`), and draws it. Then `text` (fill + shadow) and
    `ring` as today. Must not change hit area, bounds, selection, transformer, snapping, edit. No change
    when blur = 0 or both colours opaque.
- **Acceptance criteria:** frosted transparent text (with and without outline, with and without shadow)
  over a photo: the letters (and the outline) show the blurred content; sharp edges at every zoom, when
  rotated, in a high-DPI export and in the thumbnail; selection/drag/resize/rotate/edit unchanged;
  opaque texts unchanged.
- **Notes:**
  - **Files:** changed `core/models/text.ts`, `text-props.ts`, `editor.store.ts`,
    `canvas/backdrop-blur.ts`, `canvas/text-view.ts`, `canvas/collage-renderer.ts`,
    `canvas/page-image-renderer.ts`, `text-panel/text-edit-section.{ts,html}`,
    `toolbar/selection-toolbar.html`. No i18n change (extract run: `messages.json` unchanged).
  - **Model:** `TextProps.backdropBlurMm: number` (required), 0 in `newTextProps`. `normalizeText`
    (`text-props.ts`) returns the text unchanged when the value is a finite number, else a copy with
    0; called in `EditorStore.load` for all texts. Undo snapshots, autosave, export and thumbnail
    all use the store texts, so they are normalized. `sameTextProps` compares the value;
    `sameShownText` (edit section) compares it through the JSON of the form value.
  - **`canvas/backdrop-blur.ts`:** new `BackdropBlur.drawMasked(context, drawMask)`: like `draw`, but
    `drawMask(mask)` first draws the shape into a reused Konva `SceneCanvas` (pixel ratio 1, size =
    capture area in device px, resized only when the size changes, cleared each time) whose native
    transform is the current context transform moved by −area origin; then the blurred working
    canvas is drawn into it with `source-in` and the result is drawn at the area with the identity
    transform (the group clip, if any, stays). Same "used once" and same-canvas rules as `draw`.
  - **`canvas/text-view.ts`:** new custom `Shape` `glass` (first child of the group, before `text`;
    `listening: false`, no size → not in the hit graph and skipped by `Container.getClientRect`,
    so selection box, transformer, snapping, toolbar anchor and in-place edit are unchanged; no
    opacity/shadow → no Konva buffer, draws on the layer canvas). Its `sceneFunc` (`drawGlass`)
    calls `capture` with the local rect = text box + margin (see decision log) and then
    `drawMasked` with `maskText.drawScene(mask)`. `maskText` is a detached `Konva.Text` (not in the
    group, `fill`/`stroke` black, `lineJoin: 'round'`, `perfectDrawEnabled: false`) with the same
    `textLayoutAttrs` as `text`, `strokeWidth` = 2 × outline width and `strokeEnabled` = outline
    drawn (enabled and width > 0): so the mask is the letters + the full outline stroke. It has
    x = y = 0 like `text`, and the glass shape has no own transform, so the context transform in
    `drawGlass` is the one `text` is drawn with (zoom, rotation, transformer scale, pixel ratio,
    export scale). `relayout` also measures `maskText`; `destroy` destroys it.
  - **Condition:** `glassBlurMm` = `backdropBlurMm` if > 0 and (text colour alpha < 100 % or
    (outline drawn and outline colour alpha < 100 %)), else 0 → `glass` hidden (no cost). Order of
    drawing: glass, `text` (fill + shadow; stroke when not ringed), `ring` — unchanged otherwise.
  - **Page clamp:** `TextView.update(props, page)` (callers `collage-renderer.ts`,
    `page-image-renderer.ts` `textGroup(text, scene)`), `pageRect(page)` passed to `capture` as for
    photos.
  - **UI:** `TextEditSection` has a new input `lengthUnit` (the toolbar passes `lengthUnit()`), a
    form control `backdropBlurMm` (limit validators `BACKDROP_BLUR_LIMITS`) in the edit form, and
    `<app-backdrop-blur-field>` below the opacity slider inside `@if (seeThrough())`. `seeThrough`
    = text colour from the form value signal (live while the colour/opacity moves) or the outline of
    the `text` input (enabled, width > 0, colour alpha < 100 %). The field sets the control while
    sliding → the form `valueChanges` emits the `preview` props (live canvas preview); release →
    `commit()`. OnPush-safe: the field follows the control with `controlValue`, the section uses
    signals.
  - **Known effects:** glass is opaque blurred page inside the mask (same as the border): where the
    text lies beside the page (editor only), the repeated page edge pixels show. Glyph parts more
    than 0.5 em outside the Konva box get no glass. Cost per frosted text and draw: one read + stack
    blur of the text area at reduced resolution + one mask canvas of the area in device px (full
    resolution, so edges are sharp; at a high-DPI export this canvas can be large for big texts).
    Not measured.
  - Verified: `cd frontend && npx ng build` OK, no warnings; `ng extract-i18n` gives no change.
    Prettier OK for the changed files (`collage-renderer.ts` and `page-image-renderer.ts` already
    had Prettier findings in `HEAD`, not from this step). Manual tests NOT done by the agent.

### Step 3 — Documentation
- **Status:** done (reviewed 2026-12-06)
- **What:** `doc/architecture.md`: backdrop blur concept, data fields, `backdrop-blur.ts`, border capture
  before the shadow, limitations. Set this plan to `done` and move it to `doc/agent-plans/done/` (plain
  `mv`), fix relative links.
- **Acceptance criteria:** docs describe the current state; plan in `done/`.
- **Notes:**
  - `doc/architecture.md`, Data model, new block "Backdrop blur (frosted glass)" after the "Colour
    transparency" block: data fields `backdropBlurMm` (borders, Polaroid card, text; mm; 0 = off; missing
    = 0, normalized), concept (single layer z-order, read back canvas pixels, downscaled stack blur, page
    clamp, live per draw, skipped when opaque or 0), glass shapes (no size, not listening), border capture
    before the shadow caster, text glass mask (letters + full outline), `BackdropBlurField`, 7
    limitations. Frontend table rows `canvas/` and `fields/` extended.
  - Plan moved to `doc/agent-plans/done/`. The link in `done/001-fill-border-alpha.md` now points to the
    same folder. This plan has no other relative links.

## Open questions

None.

## Current state / Next action

Feature done: all steps implemented and manually tested and approved by the developer (2026-12-06).
No feature branch (work on `main`).
