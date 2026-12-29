# Gradient position (page background, texts, shapes)

**Ticket/Source:** none (rough idea of the developer, 2026-12-27)
**Branch:** none (work on `main`, not committed)
**Status:** done
**Builds on:** [page-background.md](page-background.md)

## Goal

The position of a gradient was fixed: a linear gradient covered the full area, a radial gradient had its centre in the
middle of the area. Now the user sets where a linear gradient starts and ends, and where the centre of a radial
gradient is. This applies to the page background, the fill of texts and the fill of shapes.

## Scope

**In scope:**

- Linear: start and end along the gradient line. Radial: horizontal and vertical position of the centre, start and end
  along the radius.
- Page background, text fill, shape fill; editor, export and thumbnail.
- Button "Reset position".

**Out of scope:**

- Photo borders (colour border, Polaroid card) and shape borders: their gradients stay as they are.
- Click, pick mode or drag handle on the canvas.
- Centre outside the area; more than 2 colours.
- Backend changes (none necessary; the settings and props are JSON of the frontend).

## Rough Architecture / Concept

All paths are below `frontend/src/app/`.

- **Data** (`core/models/collage.ts`): `PositionedGradientSettings` = `GradientSettings` + `GradientPosition`. Only
  `BackgroundSettings.gradient` and `ElementFillSettings.gradient` (texts, shapes) use it. `FillSettings` (borders)
  keeps `GradientSettings`. *Why:* a border cannot get a position by accident.

  ```ts
  /** Position of a gradient in the filled area. */
  export interface GradientPosition {
    /** Where the From colour ends, 0..100 % of the gradient line or radius; at most `endPercent`. */
    startPercent: number;
    /** Where the To colour is reached, 0..100 % of the gradient line or radius. */
    endPercent: number;
    /** Radial: centre, 0..100 % of the area width (0 = left edge). */
    xPercent: number;
    /** Radial: centre, 0..100 % of the area height (0 = top edge). */
    yPercent: number;
  }
  export interface PositionedGradientSettings extends GradientSettings, GradientPosition {}
  export function defaultGradientPosition(): GradientPosition; // 0, 100, 50, 50
  export function defaultPositionedGradient(): PositionedGradientSettings;
  export function normalizePositionedGradient(raw: unknown, defaults: PositionedGradientSettings): PositionedGradientSettings;
  ```

- **Linear drawing:** the gradient line stays the full line of the angle; only the colour stops move:
  `[start, from, end, to]`. *Why:* a canvas gradient whose start and end point are equal draws nothing, so a hard edge
  (start = end) would fail with a shorter line. Two stops at the same offset give a hard edge.
- **Radial drawing:** `radialGradientCircle(rect, xPercent, yPercent)`: the centre is in the rect, the radius goes to
  the farthest corner (CSS `farthest-corner`). The colour stops move as for linear.
- **Shared code:** `fillAttrs` and `fillPaint` (`features/editor/canvas/fill-attrs.ts`) read the optional position; a
  gradient without one (borders) uses the default. Editor, export and the frosted glass (`glassFade` copies the
  gradient with its position) use the same code.
- **UI:** `positionedGradientFormGroup` (`features/editor/fields/gradient-fields.ts`) = the controls of
  `gradientFormGroup` + 4 position controls. `GradientFields` shows the position controls only if its group has them, so
  the borders do not change.

## Context for a new agent

- **Sources read:** `doc/agent-plans/done/page-background.md` (first version; it rejected an adjustable centre),
  `doc/architecture.md` section "Fills".
- **Key files:**
  - `core/models/collage.ts`: types, defaults, `normalizeGradient`, `normalizeBackground`, `normalizeElementFill`.
  - `features/editor/geometry/gradient.ts`: gradient line and circle. `features/editor/canvas/fill-attrs.ts`: Konva
    attributes and canvas paint.
  - `features/editor/fill.ts`: `sameGradient`, `sameElementFill`, `glassFade`.
  - `features/editor/text-props.ts`, `features/editor/shape-props.ts`: defaults and normalization.
  - `features/editor/fields/gradient-fields.ts`: form group and fields.
  - `features/editor/settings-panel/background-settings-section.ts`,
    `features/editor/text-panel/text-edit-section.ts`, `features/editor/shape-panel/shape-edit-section.ts`: owners.
- **Existing patterns to follow:** sliders with label, live preview and commit on release in
  `features/editor/fields/image-fill-fields.ts`; `controlValue` for signals of controls.
- **Commands:** `cd frontend && npx ng build`. Manual test: `make backend-run` (:8080) and `make frontend-serve` (:4200)
  in the dev container.
- **Versions:** Angular Material 22.2.6 (range slider: `matSliderStartThumb`, `matSliderEndThumb`), Konva 10.9.1.
- **Domain terms:** *gradient line* = the line of a linear gradient through the centre of the area, as in CSS; *From* /
  *To* = the two colours; *area* = page, visible text lines, or box of the shape.

## Decision log

- **Scope:** page background, texts and shape fills. *Rationale:* choice of the developer. Rejected: page only; all
  gradients (the radial gradient of a border starts at the inner border edge and needs a centred circle).
- **Input:** sliders. *Rationale:* same control in all places, works when photos cover the page. Rejected: click on the
  canvas (new mode, coordinate conversion for rotated elements), drag handle (most work).
- **Linear values:** start and end along the gradient line; the angle field stays. *Rationale:* only a movement along
  the direction is visible, so one of two horizontal/vertical sliders would have no effect at 0°, 90°, 180° and 270°.
  Rejected: start only; horizontal + vertical.
- **Start and end UI:** one range slider with two thumbs. *Rationale:* the thumbs cannot cross. Start = end is allowed
  (hard edge). Rejected: two sliders.
- **Radial values:** centre, start and end (range slider as for linear). First decision: centre only; changed by the
  developer in the review on 2026-12-29. Both kinds share the values `startPercent` and `endPercent`, so they stay when
  the kind changes. 100 % = radius to the farthest corner.
- **Range of the centre:** 0..100 % of the area. Rejected: -50..150 %.
- **Unit:** % of the area. *Rationale:* follows a size change.
- **Reset:** button "Reset position", resets the values of the gradient kind in use, one undo step, disabled at the
  default. Rejected: no control.
- **Old data:** missing values = defaults, so old collages look the same. No migration.
- **Kind change:** the values of the other kind are kept (existing rule for fills).
- **Process:** the developer approved the plan on 2026-12-29 and asked for the implementation of all steps with parallel
  sub-agents. The manual review is at the end.

## Testing strategy

No automated tests. `npx ng build` must pass; manual test by the developer.

## Landing page

No change: the texts on `site` do not mention gradients or backgrounds.

## Steps

### Step 1 — Model and drawing
- **Status:** done (reviewed 2026-12-29)
- **What:** types, defaults, normalization, comparison, geometry, `fillAttrs` / `fillPaint`.
- **Acceptance criteria:** old collages, photo borders and shape borders look the same.
- **Notes:** as planned. In addition, the type `PaintFill` (`core/models/collage.ts`): a `FillSettings` whose gradient can
  have a position; used by `fillAttrs`, `fillPaint`, `fillWithoutImage` and `glassFade`. `normalizePositionedGradient`
  limits the values to 0..100 and sets the end to at least the start.

### Step 2 — Controls in the page background, text and shape panels
- **Status:** done (reviewed 2026-12-29)
- **What:** `positionedGradientFormGroup`, range slider, two centre sliders, reset button; the three owners use the new
  group.
- **Acceptance criteria:** live preview while a slider moves, one undo step on release; start = end gives a hard edge;
  undo/redo and a change of the selected element set both thumbs correctly; reload keeps the values; the export is equal
  to the canvas; also correct with rotated elements and with transparent colours and backdrop blur.
- **Notes:** the controls are in the internal component `GradientPositionFields` (`fields/gradient-fields.ts`). The two
  native inputs of a range slider limit each other: if both values change from outside (undo, other element), the
  `[value]` binding cuts a start above the old end. An `afterRenderEffect` sets the start thumb again. This comes from
  the source of Angular Material, not from a browser test. Texts added to `src/locale/messages.json` (extracted) and
  `messages.de.json`.

### Step 3 — Documentation
- **Status:** done (reviewed 2026-12-29)
- **What:** section "Fills" in `doc/architecture.md`.
- **Notes:** done as planned.

## Open questions

None.

## Current state / Next action

Feature done: all steps are implemented, tested and approved by the developer (2026-12-29). No open step.
