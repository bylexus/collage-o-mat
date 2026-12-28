# Geometric shapes

**Ticket/Source:** none (rough idea of the developer, 2026-12-06; planned 2026-12-28)
**Branch:** none (working tree of `main`, not committed)
**Status:** done

## Goal

Besides photos and texts, the user can add geometric shapes to the collage: ovals, polygons and stars. Shapes have a
fill (solid colour, gradient or a photo of the collage), a border and a shadow. The user moves, rotates and resizes them
with the handles of the surrounding box, like photos.

Developer's original wording: "Besides photos, the user can add geometric shapes to the collage: rectangles (squares),
circles (ovals), stars (n-spiked), n-agons [...]. Shapes have same fill options (solid colour or gradient, other
photo), border and shadow settings like photos, and the user can rotate and resize them like photos, too, by dragging
the surrounding selection square's handlers. [...] as a special case, the user should be able to resize them with equal
sizes, to define circles / squares etc, by holding a meta key while resizing."

## Scope

**In scope:** oval, polygon, star; add menu; move, rotate, resize, delete, stacking order, undo / redo; fill (colour,
gradient, photo) with opacity; corner radius; border; shadow; blur behind transparent shapes; export, thumbnail,
collage duplicate; German texts; documentation; landing page.

**Out of scope:** Polaroid and photo-corner borders for shapes; collage defaults for shapes; change of the type of an
existing shape; copy / paste ([024-copy-paste-elements.md](../024-copy-paste-elements.md)); lines, arrows, free paths;
text inside shapes; photos cut to a shape (use the photo fill); new libraries; automated tests.

## Rough Architecture / Concept

A shape is a third kind of canvas element, built like an overlay text: UUID from the frontend, one JSON `props`
document, own table `collage_shapes`, saved as a full list with the layout.

One pure function gives the contour of a shape in its box. Fill, border, shadow, glass and click area all use this
contour, in the editor, the export and the thumbnail. *Why:* one code path, no special cases per type. All elements stay
on **one** Konva layer (the frosted glass reads what is drawn below).

### Data model (contract for all steps)

`frontend/src/app/core/models/shape.ts`:

```ts
export type ShapeForm =
  | { kind: 'oval' }
  | { kind: 'polygon'; corners: number }                      // 3..24, new: 4
  | { kind: 'star'; spikes: number; depthPercent: number };   // 3..50, new: 5; 5..95, new: 38

/** Border inside the contour; its fill spans the box. */
export interface ShapeBorder extends FillSettings { enabled: boolean; widthMm: number }

export interface ShapeProps extends ElementFillSettings {     // fillType, color, gradient, imageFill
  form: ShapeForm;
  radius: RadiusSettings;       // corner radius; not used by ovals
  cxMm: number; cyMm: number; widthMm: number; heightMm: number; rotationDeg: number; z: number;
  border: ShapeBorder;
  shadow: Shadow;
  backdropBlurMm: number;       // one value for fill and border
}
export interface CollageShape { id: string; props: ShapeProps }
```

`ElementFillSettings` is the new, neutral name of `TextFillSettings` in `core/models/collage.ts` (also rename
`TextFillType`, `TEXT_FILL_TYPES`, `normalizeTextFill`, `sameTextFill`, `isTextFillTransparent` in the same way).

API: `GET /api/collages/{id}` returns `shapes: [{id, props}]` (never null). `PUT /api/collages/{id}/layout` accepts
`shapes` as the complete list; if the field is **missing or null, the stored shapes stay** (old browser tab after an
update).

### Contour

- **Oval:** ellipse that fills the box.
- **Polygon:** regular n-gon with a flat bottom edge; its bounding box is stretched to the box. So 4 corners give an
  exact rectangle.
- **Star:** first spike at the top; outer radius 1, inner radius `depthPercent` / 100; the bounding box is stretched to
  the box.
- **Regular ratio:** width / height of the bounding box before the stretch (oval and 4 corners: 1).
- **Corner radius:** `sizeInFrameMm` (mm or % of the shorter side), applied to all corners (also the inner corners of a
  star) after the stretch, limited per corner so that two arcs on one side do not overlap.
- **Border:** the area inside the contour, `widthMm` wide: stroke of double width, clipped to the contour. The fill is
  not visible below a transparent border (as for photos).

## Context for a new agent

Paths below `frontend/src/app/features/editor/` if not absolute from the repository root.

- **Sources read:** `doc/architecture.md`; [005-image-fill-mask.md](005-image-fill-mask.md) (photo fill of
  texts, planned so that shapes can use the same types); [017-text-always-on-top.md](017-text-always-on-top.md)
  (re-arrange puts texts in front, one Konva layer).
- **Pattern to copy:** overlay texts, everywhere: `frontend/src/app/core/models/text.ts`, `text-props.ts`,
  `canvas/text-view.ts`, `text-panel/`, `CollageText` in `backend/internal/collage/`.
- **Backend:** `backend/internal/collage/{model,store,service,handler,duplicate}.go`; `models()` in
  `backend/internal/app/app.go` (AutoMigrate).
- **Frontend state:** `editor.store.ts` (`commit()` is the only path of a change; `zValues` collects all z values),
  `selection.ts`, `layout-snapshot.ts` (undo, missing fill photos), `frontend/src/app/core/models/layout.ts`.
- **Canvas:** `canvas/scene.ts` (`Scene`, `elementsByZ`), `canvas/collage-renderer.ts`, `canvas/editor-canvas.ts`,
  `canvas/page-image-renderer.ts` (export and thumbnail), `canvas/photo-transformer.ts` and
  `canvas/selection-transformer.ts` (handles, snapping), `canvas/rect-shadow.ts`, `canvas/backdrop-blur.ts`,
  `canvas/fill-attrs.ts`.
- **UI:** `editor.page.{ts,html}`, `toolbar/selection-toolbar.{ts,html}`, `fields/` (shared form fields).
- **Commands:** `cd backend && go build ./... && go vet ./...`; `cd frontend && npx ng build`;
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, then add the German texts to
  `frontend/src/locale/messages.de.json` (Swiss spelling `ss`, "du" form).
- **Environment:** dev container (`make dev-up`, `make dev-shell`), UI on port 4200, API on port 8080.
- **Versions:** Konva 10.9.1. Its `Transformer` snaps the rotation to 15° with Shift. On edge handles Shift has no
  effect of its own; the native event is available only in `anchorDragBoundFunc` (see `altPressed`).
- **Rules:** no new library, no commit, UI texts English with `@@editor.shape.*` ids, no automated tests.

## Decision log

- **Border types:** None and Colour (solid or gradient, opacity). *Why:* Polaroid and photo corners need a rectangular
  frame. Rejected: all types for 4 corners only; simple outline as for texts.
- **Defaults:** own values per shape, no collage defaults. *Why:* the default can be a Polaroid, and texts work the same
  way. Rejected: collage defaults; only the shadow default.
- **Resize (photos and shapes, changed 2026-12-28 after the first developer test):** corner handles follow the pointer
  (free), edge handles change one side. Shift = keep the ratio, Cmd (Apple) / Ctrl (others) = regular form (photo: square
  frame), both on all resize handles. *Why these keys:* Shift is the usual key for the ratio; for "regular" there is no
  common key, and Alt is in use (centre, no snapping). Cmd / Ctrl is also the pan key, so a press on a resize handle no
  longer pans. Replaced: corner handles keep the ratio, Shift = regular shape, photos without a change.
- **Regular form:** the regular ratio, not a square box. *Why:* an equilateral triangle has a box of 1 : 0.87. New shapes
  start regular.
- **Star:** number of spikes and depth. Rejected: fixed depth.
- **Corner radius:** polygons and stars. Rejected: polygons only; none.
- **Add:** toolbar menu with Oval, Polygon, Star; defaults circle, 4 corners, 5 spikes. Rejected: menu with common
  shapes; one button.
- **Type:** fixed after the shape is added. Rejected: type select in the popover.
- **Re-arrange:** does not touch shapes; the z-number stays. Rejected: keep the visible position; to the front as texts.
- **Blur behind the shape:** yes, one value for fill and border; the slider is in the edit and in the border popover.
- **Change of corners, spikes or depth:** a regular shape stays regular; all other boxes stay.
- **Copy:** not here, own plan 024.
- **Storage:** own table `collage_shapes`. *Why:* same pattern as texts, no change to existing data.
- **New shape:** page centre, in front, `#9e9e9e`, width 30 % of the shorter page side, no border, no shadow.
- **Toolbar:** Edit shape, Border, Shadow, To front, To back, Delete; double-click opens "Edit shape".
- **Photo fill:** original photo without adjustments, as for texts; shapes do not listen in the pick mode.
- **Corners, spikes or depth changed in the popover (agent decision, to be confirmed in the test):** a shape that is
  regular before the change stays regular (width stays, height follows); all others keep their box. *Why:* a new polygon
  is a square, so a change to 6 corners would else always give a stretched hexagon.
- **Way of working:** the developer allowed all steps without review stops, in parallel sub-agents (Sonnet, Opus only if
  necessary), and tests at the end (2026-12-28).

## Testing strategy

No automated tests (project rule). Each step: builds without errors. The developer tests manually at the end.

## Steps

### Step 1: Backend
- **Status:** done (reviewed 2026-12-28)
- **What:** model `CollageShape` (table `collage_shapes`, FK with cascade), AutoMigrate, list / replace in the store,
  `shapes` in detail and layout save (validation as texts; missing = unchanged), duplicate with new ids and the photo id
  remap of `imageFill.photoId`.
- **Acceptance criteria:** Go build and vet pass; save, load and duplicate keep the shapes; a save without `shapes`
  keeps the stored ones.
- **Notes:** As planned. Texts and shapes share generic helpers in `store.go` and `service.go` (`ElementData`,
  `MaxElementIDLength`, `elementPhotoIDPaths`). Checked with a temporary test on a temporary database (deleted).

### Step 2: Shapes on the canvas
- **Status:** done (reviewed 2026-12-28)
- **What:** models, normalize, defaults, contour geometry, `ShapeView` with the complete look (fill incl. photo, border,
  shadow, glass), scene, renderer (select, drag with snapping, rotate), store (add, update, delete, stacking, undo, fill
  photo), add menu, toolbar with stacking and delete, export, thumbnail.
- **Acceptance criteria:** the three types can be added, moved, rotated, stacked, deleted, undone, saved and exported.
- **Notes:** As planned. New: `core/models/shape.ts`, `shape-props.ts`, `geometry/shape-contour.ts`,
  `canvas/shape-view.ts`, `canvas/shape-transformer.ts`, `canvas/contour-shadow.ts`; shared code moved to
  `canvas/image-pattern.ts` (photo fill, from `text-view.ts`) and `canvas/frame-group.ts` (from `photo-view.ts`).
  Equal z: photos, shapes, texts. Shadow spread and border corners have a miter limit of 10 (very sharp tips are cut
  flat). A bordered shape uses an isolated Konva buffer. Checked: build, contour maths, rendering of `ShapeView` in
  headless Chrome. Not checked: the editor against a backend.

### Step 3: Resize
- **Status:** done (reviewed 2026-12-28)
- **What:** all eight handles, snapping as photos; keys see decision log "Resize" (also for photos).
- **Acceptance criteria:** a corner is free, an edge changes one side, Shift keeps the ratio, Cmd / Ctrl makes an oval a
  circle and a photo square; the opposite side or corner stays in place.
- **Notes:** Pure maths in `geometry/resize-box.ts`; `canvas/frame-transformer.ts` is the shared base of
  `PhotoTransformer` and `ShapeTransformer` (snapping, ratio and regular form). A change of a key has an effect at the next
  pointer movement; after the release on an edge handle, the other side gets its size from before the drag again. A photo
  keeps its crop while the ratio is the same (`PhotoTransformer.keepsAspect`). `StageNavigator.ignoresPanKey` lets Cmd /
  Ctrl presses on resize handles through. Touch has no keys: only free resize there. Checked with simulated gestures in
  the real app (headless Chrome): photo, oval, rotated rectangle, all keys, minimum size, 10 mm snap grid (photo).

### Step 4: "Edit shape" popover
- **Status:** done (reviewed 2026-12-28)
- **What:** corners or spikes, depth, corner radius, fill (colour, gradient, opacity, photo with pick mode), blur.
- **Acceptance criteria:** live preview, one undo step per edit; "Select photo" works; double-click opens the popover.
- **Notes:** `shape-panel/shape-edit-section`, shared `fields/radius-fields.ts`, `withShapeForm` in `shape-props.ts`. The
  pick mode in `editor.page.ts` now has a target `{kind, id}` for texts and shapes.

### Step 5: Border and shadow popovers
- **Status:** done (reviewed 2026-12-28)
- **What:** border (on / off, width, colour or gradient, opacity, blur) and shadow (all fields incl. spread).
- **Acceptance criteria:** border and shadow follow the contour of each type, in the editor and in the export.
- **Notes:** `shape-panel/shape-border-section` and `shape-shadow-section`. The blur slider is in the edit and in the
  border popover (same value), because the user changes the border opacity there. New border: 3 mm white; new shadow:
  the default values of the photo shadow.

### Step 6: Documentation and landing page
- **Status:** done (reviewed 2026-12-28); landing page changed on `site`, not committed
- **What:** `doc/architecture.md`; landing page, see below.
- **Acceptance criteria:** the documentation describes the final code; the landing page shows the new entry in both
  languages.
- **Notes:** `doc/architecture.md`: new part "Geometric shapes". Landing page: texts only, `make check` passes.

## Landing page

Branch `site`, worktree `../collage-o-mat-site`, `web/texts/en.json` and `web/texts/de.json` (the entry `text` stays in
`internal/page/page.go`):

| Key | English | German |
|---|---|---|
| `features.text.title` | Text and shapes | Text und Formen |
| `features.text.text` | 16 fonts, ovals, polygons, stars, photo fill | 16 Schriften, Ovale, Polygone, Sterne, Fotofüllung |

Commit separately on `site`, and publish it only together with the app release.

## Open questions

None. Accepted limitations:

- After a re-arrange with more photos than before, a shape can be behind some photos (its z-number does not change).
- The shadow is visible through a transparent shape, as for transparent photo borders.

## Current state / Next action

All steps are implemented (2026-12-28), nothing is committed (`main` and `site`). Checked in the real app with temporary
data in headless Chrome: drawing of all types, resize with all keys, undo, re-arrange, popovers, photo fill,
save and reload, duplicate, thumbnail, PNG export. Not checked: Safari, desktop app, touch, many bordered shapes (speed).

The developer tested and approved the feature on 2026-12-28. Next: commit `main` and `site` separately, and publish `site`
together with the app release.
