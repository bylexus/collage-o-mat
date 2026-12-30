# Canvas performance: pan, zoom and backdrop blur

**Ticket/Source:** none (request of the developer, 2026-12-30)
**Branch:** `feature/canvas-performance` (from `main`)
**Status:** done

## Goal

The editor becomes slow when a collage has many photos with shadows or several blurred (frosted) elements. Pan and zoom of
the view, and the drag of single elements, must be fast again. Priority: desktop browsers Chrome and Firefox.

## Scope

**In scope:**
- **A:** during pan and zoom, move the bitmap that is already drawn; draw sharp after a short pause. Includes **E**: no
  drawing of the Konva hit canvas (invisible canvas for click detection) during the movement.
- **B:** backdrop blur with the browser filter (`ctx.filter = 'blur()'`), with the current blur as the fallback.

**Out of scope (on hold, see "Further ideas"):** C, D, F, and a WebGL renderer. No new library, no backend change, no
change of the collage format (`packageFormatVersion` stays), no new UI texts.

## Rough Architecture / Concept

**Cause:** each pan or zoom step draws the full Konva layer again. Each blurred element then copies its backdrop from the
layer canvas to a CPU canvas (`getImageData`) and blurs it in JavaScript (`blurBackdrop`).

**B, `canvas/backdrop-blur.ts`:** `blurBackdrop` keeps its signature and result (scale of `target`, or `null`). If the 2D
context has `filter`, it does the work without `getImageData`:
1. Copy the visible part of the backdrop, scaled down, into a working canvas that is larger than `target` by a margin on
   each side.
2. Repeat the edge pixels of the visible part into the rest and the margin (stretch 1 px strips with `drawImage`). This
   keeps the page clamp: no fade at the page edge, no workspace colour in the glass.
3. Draw it into `target` with `filter = blur(<sigma>px)`. The stack blur radius r is approximately a Gaussian with
   sigma = r / 2.

Without `filter` (Safari and all WebKit), the current code runs. `willReadFrequently` is set only for the fallback,
because it makes a canvas slow for GPU drawing.

**A, new plain class `canvas/view-motion.ts`** (no Angular, like `StageNavigator`), owned by `CollageRenderer`:
- At each real draw of the layer, it remembers the view (scale, x, y) and removes the CSS transform of the layer canvas.
- During continuous navigation (wheel, trackpad, drag pan, 2 fingers), draws requested by the navigation are held back.
  The layer canvas element gets a CSS transform instead: with k = scale / drawnScale, it is
  `translate(x - drawnX * k, y - drawnY * k) scale(k)`, origin 0 0.
- 150 ms after the last step, it draws once: sharp, and with a correct hit canvas.
- Nothing is drawn during the movement. New areas at the edge stay empty until the movement stops (see step 4).
- A draw that is not caused by the navigation (image loaded, element drag, new scene) is a real draw as before.
- A press (`pointerdown`, `mousedown`, `touchstart`, capture phase, before all other listeners) draws first if a draw is held
  back, because the hit canvas must fit the visible view.
- Zoom buttons, "zoom to fit" and a resize of the stage draw at once, as before.

*Why a CSS transform:* no second bitmap in memory, and no canvas drawing in each step.

## Context for a new agent

Paths are below `frontend/src/app/features/editor/` if not given in full.

- **Sources read:** `AGENTS.md`; `doc/architecture.md` ("Backdrop blur"); `doc/agent-plans/done/007-transparency-blur.md`
  (rejected `ctx.filter` because of Safari and a cached backdrop because of a stale blur).
- **Key files:** `canvas/backdrop-blur.ts` (glass); `canvas/stage-navigator.ts` (`apply`, `navigate`, pan and zoom);
  `canvas/collage-renderer.ts` (owns stage and layer); `canvas/viewport.ts` (`ViewTransform`); `canvas/rect-shadow.ts`;
  `canvas/page-image-renderer.ts` (export and thumbnail, uses the same `BackdropBlur`).
- **Konva 10.9.1 facts:** Canvas 2D only, no WebGL. `Konva.autoDrawEnabled` is on: each attribute change (also of the stage
  scale and position) calls `batchDraw` of the layer. `Layer.drawScene` fires `draw`. Konva skips the hit canvas itself
  during a drag or transform. A new stage size clears the canvas. Pointer positions use the stage content element, not the
  layer canvas, so a CSS transform of the canvas does not change them.
- **Commands:** `cd frontend && npx ng build`. Dev app: `make backend-run`, `make frontend-serve` (port 4200).
- **Domain terms:** glass = blurred backdrop of a transparent element; view = scale and position of the stage.
- **External references:** [caniuse, canvas filter](https://caniuse.com/mdn-api_canvasrenderingcontext2d_filter),
  [WebKit bug 198416](https://bugs.webkit.org/show_bug.cgi?id=198416). Measured on 2026-12-30: the WebKit of macOS 27.2
  (`WKWebView`) has no `ctx.filter`.

### Measurements before the change

M1 Max, real `CollageRenderer`, 40 generated photos, canvas 1500 × 950 CSS px. Median ms per frame, with 1 px read back so
that the GPU work is included. Chrome and WebKit at 2x, Firefox headless at 1x. "Mixed" = shadows, 20 blurred borders, 8
blurred shapes. "Drag" = full draw without the hit canvas. Values for A and B are from prototypes.

| Case | Chrome | Firefox | WebKit |
|---|---|---|---|
| Pan, photos only | 3.5 | 17 | 8 |
| Pan, mixed, now | 77 | 69 | 180 |
| Pan, mixed, bitmap (A) | 1 | 4 | 4 |
| Drag, mixed, now | 79 | 70 | not measured |
| Drag, mixed, B | 9 | 31 | no effect |
| Drag, mixed, B + D | 9 | 27 | no effect |
| Drag, no blurred elements | 3 | 23 | 5 |

## Decision log

- **Options:** only A (with E) and B; C, D and F are on hold (developer, 2026-12-30).
- **Zoom that is not sharp during the movement:** accepted.
- **Drag of elements must also become faster:** yes, thus B. *Known limit:* the prototype of B needs 31 ms per frame in
  Firefox for the mixed scene, which is more than the 16.7 ms for 60 fps.
- **Target:** desktop, Chrome and Firefox. Safari and the macOS app get A only.
- **Blur can look slightly different between browsers:** accepted. The export uses the same blur as the editor, so both look
  the same in one browser.
- **WebGL:** rejected. Konva has no WebGL support. WebGL only for the blur was slower than `ctx.filter` in the prototype
  (8 blurred shapes: Chrome 11 against 5 ms, Firefox 41 against 19 ms), because of the copies between the canvases.
- **Blur by scaling down and up:** rejected, visible blocks.
- **Smaller copies of the photos:** rejected, no clear gain in Chrome.
- **Review:** implementation with sub-agents without a stop after each step; the developer tests at the end.

## Testing strategy

No automated frontend tests (the project has none). `npx ng build` after each step, a benchmark of the real renderer
before and after, a visual comparison of both blur methods, then manual tests by the developer in Chrome and Firefox.

## Landing page

No change: no new feature, only speed.

## Steps

### Step 1 — B: backdrop blur with the browser filter
- **Status:** done (reviewed 2026-12-30)
- **What:** as in the concept, only in `canvas/backdrop-blur.ts`.
- **Acceptance criteria:** blurred borders, shapes and texts look as before, also at the page edge, rotated, zoomed in, and in
  the export. The drag of an element is clearly faster.
- **Notes:** The working canvas is one per `target` (`WeakMap`), so its size does not change in each draw. The edges are
  strips from the source canvas (`drawEdges`), not from the working canvas: a canvas drawn onto itself was slow in Chrome
  (mixed scene 21 ms against 10 ms). Mean difference between the old and new image: below 0.3 %.

### Step 2 — A: move the bitmap during pan and zoom
- **Status:** done (reviewed 2026-12-30)
- **What:** as in the concept: `canvas/view-motion.ts`, used by `StageNavigator` and `CollageRenderer`.
- **Acceptance criteria:** pan and zoom are smooth and become sharp after the pause. Click, selection, handles, helper lines,
  toolbar, crop mode and resize of the window work as before, also directly after a pan or zoom.
- **Notes:** `ViewLayer` (Konva layer that can ignore `batchDraw`) and `ViewMotion` in `canvas/view-motion.ts`; pure
  function `viewChange` in `canvas/viewport.ts`. The first version also drew during the movement; step 4 removed that.

### Step 3 — Benchmark, architecture documentation
- **Status:** done (reviewed 2026-12-30)
- **What:** measure again, write the results here, update `doc/architecture.md`.
- **Notes:** `doc/architecture.md`: new section "Pan and zoom", "Backdrop blur" updated. Real renderer, same scenes as above:

  | Case (ms per full draw, median) | Chrome before | Chrome after | Firefox before | Firefox after |
  |---|---|---|---|---|
  | Drag, mixed | 82 | 10 | 67 | 32 |
  | Drag, mixed, zoomed in 4x | 18 | 7 | 30 | 26 |
  | Drag, 8 blurred shapes | 45 | 6 | 41 | 20 |

  60 wheel steps in the mixed scene: 60 draws before, now 1 after the movement (step 4).

  Tested by script in Chrome, Firefox and WebKit with synthetic events: image after the movement = full draw, moved bitmap
  fits the real view, click directly after a pan selects the right photo, photo drag with a wheel pan in between, pan in
  crop mode, zoom button, destroy during a movement. Not tested: real collages, export, touch devices, weaker computers.

### Step 4 — Start of the 2-finger pan on the iPad
- **Status:** done (reviewed 2026-12-30)
- **Why:** test of the developer on an iPad: in a heavy collage, a 2-finger pan started only after 1 to 2 s. Cause: the
  second finger always requested a full draw (`CollageRenderer.cancelPress`), and WebKit has no fast blur.
- **What:** (1) no draw at the second finger if there is nothing to restore; (2) no draws during a movement; (3) a draw after
  a pan or zoom uses the last blurs again (`ViewLayer.drawsViewOnly`, `BackdropBlur.kept`). Each other draw makes new blurs.
- **Acceptance criteria:** the pan and the zoom with 2 fingers start at once. After a change of an element, the blur above it
  is correct. A drag of an element is still cancelled by the second finger.
- **Notes:** Mixed scene, draw after a pan: WebKit 179 to 8 ms, Chrome 10 to 4 ms, Firefox 36 to 27 ms. Difference between a kept
  and a new blur: below 0.1 %. A blurred element that is cut by the canvas edge gets a new blur in each draw, so the gain is
  smaller when zoomed in. Tested by script in WebKit (macOS), Chrome and Firefox, not on an iPad.

### Step 5 — Drag, rotate and resize of one element
- **Status:** done (reviewed 2026-12-30)
- **Why:** test of the developer on an iPad: the move of a single photo is very slow, also without own effects. Cause: each step
  draws the full page with all blurs. Measured per step (mixed scene; now / blurs kept / only bitmap, photo, bitmap):
  WebKit 171 / 3.8 / 0.6 ms, Chrome 9 / 1.7 / 0.4 ms, Firefox 34 / 23 / 1.2 ms.
- **What:**
  1. **Bitmaps:** at the first step of a drag, rotation (handle or 2 fingers) or resize of a photo, text or shape, make one
     bitmap of all below the element and one of all above it. Each step draws only: bitmap, element, bitmap, overlays (helper
     lines, handles). No hit canvas in the steps. New bitmaps if the view or other content changes during the gesture. The
     memory is released at the end.
  2. **Blur above the moved element** (decision of the developer): *exact* with `ctx.filter` (Chrome, Firefox): if the element
     touches a blurred element above it, at the start or now, the elements above are drawn live, and only the touched blurs
     are calculated. *Simple* without it (Safari, iPad): the blurs above do not change until the end of the gesture.
  3. **Known changes:** a draw knows which parts of the page changed. A blur is kept if no change below it touches its
     backdrop, and a new blur counts as a change for those above it. All causes that are not known give new blurs everywhere.
     So the draw at the end calculates only the touched blurs, and a selection calculates none.
- **Out of scope:** pan of the image in crop mode, drag of helper lines, sliders in the panels.
- **Acceptance criteria:** drag, rotate and resize start at once, are smooth and end without a block. Stacking order, handles,
  snapping, helper lines, undo, cancel with a second finger and the blur after the release are correct.
- **Risk:** an old blur stays on screen if a change is missed. In doubt, the code must calculate a new blur.
- **Notes:** New files `canvas/view-layer.ts` (`ViewLayer`, moved from `view-motion.ts`), `canvas/element-motion.ts`,
  `canvas/visual-bounds.ts`. Konva requests draws without a cause, so an unreported request means "everything changed".

  | Mixed scene, ms (before → after) | Chrome | Firefox | WebKit |
  |---|---|---|---|
  | Step | 10–11 → 6–8 | 27–29 → 8–23 | 171 → 4–11 |
  | First step | 11 → 7–10 | 29–31 → 28–33 | 172–175 → 12–18 |
  | Release | 19–21 → 7–13 | 60–64 → 26–57 | 348 → 21–73 |
  | Selection | 10 → 3–5 | 30–33 → 23–25 | 175 → 7–9 |

  Tested by script: steps against a complete draw (drag, rotate, resize, 2 fingers); random operations (drag, order, rotation,
  undo, selection, pan, zoom) against a draw with new blurs: 125 in Chrome, 80 in Firefox, 28 in WebKit, worst 16 px tile
  2.9 of 255. With the change detection switched off, the same test fails (89 of 255). Not tested: iPad, real collages,
  export, snapping during a gesture.

## Further ideas (on hold)

- **C: keep the blur result** until something below the element changes. *Done with steps 4 and 5.*
- **D: shadows as small bitmaps.** Firefox: 22 to 19 ms, with 10 mm blur 38 to 25 ms; little effect in Chrome and WebKit.
- **F: bitmap of the elements below** a dragged element. *Done with step 5.*

## Open questions

None.

## Current state / Next action

Done. The developer tested and accepted the solution on 2026-12-30. Nothing is open; option D stays an idea.
