# Center mode: layouts "Blocks", "Masonry" and "Grid"

**Ticket/Source:** none (request of the developer, 2026-12-25, with an example collage from another tool)
**Branch:** none (work on `main`, uncommitted)
**Status:** done

## Goal

The arrangement mode "Center" puts one large photo in the middle and the other photos in areas around it.
Before this feature, each area was exactly one line: one row at the top, one column on the left, one column
on the right, one row at the bottom. With many photos, each photo became a narrow strip with a large crop.

The user can now choose in the Center arrangement dialog how the photos are placed in the areas:

- **Blocks:** a *slicing tree* per area. The area is cut horizontally or vertically, and each part can be cut
  again. The cuts follow the image aspects, so there is almost no crop, and the edges do not align as in a grid.
  This is the look of the example collage (areas made of blocks such as `[A / (B|C)]` or `[(A / B) | C | D]`).
- **Masonry:** 1..n justified lines per area; the line count is automatic (least crop).
- **Grid:** the old layout, but with a configurable number of lines per area.

## Scope

**In scope:**
- `CenterSettings.layout` and the line counts per area, defaults, normalizer.
- Dialog fields with English and German texts.
- The three layouts in the four areas (top, left, right, bottom).
- `README.md`, `doc/architecture.md`.

**Out of scope:**
- A movable centre photo; different photo or line counts for left and right.
- A size variation setting for Blocks.
- A line count field for the Masonry layout of the center mode.
- Changes to the separate arrangement mode `masonry`, except to share its functions (same behaviour).
- Backend changes (the `settings` JSON is owned by the frontend; the backend stores it as is).
- Automated tests, new libraries.

## Rough Architecture / Concept

Frontend only. `arrange/center.ts` keeps the centre frame, the four area rectangles and the photo capacity per
area (`laneCapacities`). Then it calls one of three pure layout functions with the areas:

- **Grid** — splits the photos of an area over its lines in order; each line is a `justifiedLineFrames`.
- **Masonry** — line count per area with the split functions of `masonry.ts`, then a swap search over the
  lines of all areas.
- **Blocks** — new module `arrange/blocks.ts`: slicing trees and a simulated annealing search.

*Why:* centre frame, areas and capacities are the same for all layouts, so only the filling of the areas
differs. This follows the existing strategy pattern (pure functions, no Angular, injected `random`).

### Common rules

- Areas: top and bottom use the full content width; left and right have the height of the centre frame.
  Each keeps the gap to the centre frame. An area with a side ≤ 0 is unusable.
- Capacities as before (`topCount`, `middleCount`, `bottomCount`; `null` = by area; middle: left =
  ceil(m / 2), right = floor(m / 2)). They apply to all layouts.
- Photos beyond the total capacity go beside the page (`placeBesidePage`), chosen by input order (the last ones).
- The centre photo keeps its full crop and has the highest z. The others count z up from 0.
- No NaN and no exception for a very small page, a large gap, 0 or 1 photo.

### Grid

- `topLines`, `bottomLines` = number of rows; `middleLines` = number of columns **per side**.
- All lines of an area have the same thickness: `(side − (k − 1) × gap) / k`.
- The photos of an area stay in input order and are divided evenly over the lines (sizes differ by at most 1,
  earlier lines get more). If there are fewer photos than lines, the number of lines used is the photo count
  (no empty lines).
- 1 line = exactly the result before this feature.
- Random order: the photos are shuffled before the strategy (as before).

### Masonry

- Top and bottom use rows, left and right use columns.
- Start: photos assigned to the areas in input order by capacity. Per area, take the auto line count and split
  with the functions of `masonry.ts` (count with the least crop, ties: fewer lines).
- Then swap photos between lines of all areas while the total crop cost drops (first improvement, limited
  passes). A swap between a row and a column must use the natural length of the direction (aspect or 1 / aspect).
  Swaps do not change the photo count per area.
- Random off: deterministic; photos in a line and lines in an area ordered by id. Random on: shuffled input,
  shuffled order in lines and of lines, as in the mode `masonry`.

### Blocks

- **Tree:** a leaf is one photo; an inner node is `row` (side by side) or `column` (one above the other) with
  two children. Combined aspect: row = sum of the child aspects; column = 1 / sum of (1 / child aspect).
- **Frames:** top-down. A row divides `width − gap` in proportion to the child aspects, a column divides
  `height − gap` in proportion to 1 / child aspect. Each leaf gets a `coverFrame`.
- **Start tree:** divide the photo count near the middle with some randomness, the area in proportion to the
  counts; mostly cut across the longer side (85 %).
- **Score (lower is better):** per photo, crop `c = 1 − min(s, 1/s)` with `s` = frame aspect / image aspect:
  `c + 2c² + w × ln(frame area / mean area of the area)²`. Prototype: `w = 0.15`. Invalid sizes = very high.
- **Search:** simulated annealing over all areas together; about 40 % of the steps rebuild a random subtree,
  the others swap two photos (also between areas). Keep the best state. Prototype: 20 000 steps, start
  temperature 0.15, quadratic decrease.
- **Random off:** a small seeded generator with a fixed seed inside the module, so the result is always the
  same. **Random on:** the injected `random`.

Prototype measurements (A3 landscape, centre size 43 %, gap 1 mm, no margin, 6 random sets, deleted code):

| Photos around the centre | Average crop before | Average crop Blocks | Time |
|---|---|---|---|
| 6 | 43 % | 39 % | 5 ms |
| 10 | 36 % | 28 % | 7 ms |
| 20 | 46 % | 1.6 % | 13 ms |
| 56 | 81 % | 0.7 % | 31 ms |
| 90 | 89 % | 0.9 % | 47 ms |

The largest frame had on average 4 to 6 times the area of the smallest (20 photos or more). Step 3 tunes the
size weight to decrease this.

## Context for a new agent

- **Sources read:** `AGENTS.md` (no commits unasked, no new libraries, no automated tests, i18n for all UI
  texts), `doc/architecture.md`, `doc/agent-plans/done/arrange-masonry.md` (pattern of the masonry mode).
- **Key files** (below `frontend/src/app/`):
  - `core/models/collage.ts` — `CenterSettings`, `defaultCollageSettings()`, `normalizeCenter()`; `HEAP_ASPECTS`
    and `oneOf` as the pattern for a list of ids.
  - `features/editor/arrange/center.ts` — `arrangeCenter`, `centerLanes`, `fillOrder`, `lineCapacities`.
  - `features/editor/arrange/arrange.ts` — `STRATEGIES`, `RANDOM_ORDER` (shuffle before the strategy).
  - `features/editor/arrange/{lanes,justified-line,masonry,frame,shuffle,beside-page}.ts` — shared parts.
  - `features/editor/settings-panel/arrangement-settings-dialog.{ts,html}` — `center` form group and fields.
  - `features/editor/settings-panel/settings-limits.ts` — `SETTINGS_LIMITS.gridCount` (1..20, integer).
  - `frontend/src/locale/messages.json` (extracted) and `messages.de.json` (German, Swiss spelling "ss").
- **Commands:** `cd frontend && npx ng build`; texts:
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale` (see `doc/development.md`,
  section "Translations"). Dev: `make dev-up && make dev-shell`, then `make backend-run` and
  `make frontend-serve` (http://localhost:4200).
- **Domain terms:** *content area* = page minus margin; *area* / *lane* = free rectangle next to the centre
  frame; *cover crop* = centred crop that fills the frame; *re-roll* = "Re-arrange again with the same settings".

## Decision log

- **Layouts:** the user selects Blocks, Masonry or Grid in the dialog. *Rejected:* only one new layout; fixed
  block templates of 1-4 photos (only a subset of the slicing tree, more regular look).
- **Old layout:** stays as "Grid" with a line count per area. *Rejected:* remove it; one line count for all areas.
- **Grid cells:** lines + photo count, sizes in a line follow the image aspects. *Rejected:* rows × columns with
  equal cells (more crop, old layout lost).
- **Default:** new collages Blocks; saved collages without `layout` get Grid with 1 line (a re-arrange gives the
  same layout as before). So `normalizeCenter` must not use the default of new collages for a missing `layout`.
- **Block sizes:** no setting, similar sizes preferred. *Rejected:* size variation (%).
- **Photo order:** Blocks and Masonry can swap photos between areas. *Rejected:* only inside an area.
- **Random order:** off = same result each time, on = different good layout for each re-roll.
- **Grid, middle area (developer review 2026-12-25):** new `middleRows` ("Rows per side", `null` = automatic) next
  to `middleLines` (= columns per side). If set (Grid only), the middle photo count is `rows × columns × 2` and
  replaces `middleCount`; the photo field is disabled and shows the result, the saved `middleCount` is kept. If
  `null`, `middleCount` applies, so old collages keep their layout. *Rejected:* rows instead of columns (old
  collages would change).
- **Dialog labels (developer review 2026-12-25):** headings "Rows and columns per area" (Grid only) and "Number of
  photos per area", label "Middle (total)", centre photo size directly below the layout. *Rejected:* new labels only.
- **More fixed places than photos (developer, 2026-12-25):** keep the existing rule: the areas fill in order top,
  left, right, bottom, and later areas can stay empty (for example 10 rows × 3 columns with 24 photos: all on the
  left side). *Rejected:* divide the photos evenly over left and right.
- **Testing:** no automated tests (project rule).
- **Workflow:** work on `main`, all steps in sub-agents without a review stop; the developer tests at the end.

## Testing strategy

No automated tests. `npx ng build` per step, throw-away checks of the pure functions outside the repository,
and a manual test by the developer at the end.

## Steps

### Step 1 — Settings and Grid layout
- **Status:** done (reviewed 2026-12-25)
- **What:** `CenterLayout` + `CENTER_LAYOUTS`, `layout`, `topLines`, `middleLines`, `bottomLines` (default 1) in the
  model, defaults (`grid` until step 3) and normalizer; layout select and line fields (only shown for Grid) in the
  dialog; Grid with more than one line; German texts. The select shows only the layouts that are ready.
- **Acceptance criteria:** build passes; 1 line gives the old result; 2 rows at the top give 2 full rows.
- **Notes:** Implemented 2026-12-25. New `arrange/center-grid.ts`; `center.ts` builds the filled
  areas (`CenterArea` in `types.ts`) and calls one strategy of the record `LAYOUTS` (`CenterLayoutStrategy`).
  A missing `layout` becomes `LEGACY_CENTER_LAYOUT = 'grid'` in `normalizeCenter`. Hidden line fields are
  disabled, so they cannot block another layout. Comparison with `HEAD`: center with 1 line per area identical
  in 12,960 of 12,960 cases.

### Step 2 — Masonry layout
- **Status:** done (reviewed 2026-12-25)
- **What:** `masonry` layout as described; share functions of `masonry.ts` without a change to the mode `masonry`.
- **Acceptance criteria:** build passes; areas filled with justified lines; same result without random order.
- **Notes:** Implemented 2026-12-25. New `arrange/center-masonry.ts`; functions of `masonry.ts`
  exported, line placement shared as `parallelLineFrames`. Mode `masonry` identical to `HEAD` in 8,640 of 8,640
  cases. Average crop: 29 % (5 photos), 13 % (20), 5 % (60).

### Step 3 — Blocks layout
- **Status:** done (reviewed 2026-12-25)
- **What:** `arrange/blocks.ts`, layout `blocks` in the select, default `blocks` for new collages.
- **Acceptance criteria:** build passes; no overlap, areas filled, correct gaps; low crop with 20 photos or more.
- **Notes:** Implemented 2026-12-25. The module is `arrange/center-blocks.ts` (not `blocks.ts`). Final parameters, which
  replace the prototype values above: 40,000 steps, start temperature 0.5, 50 % rebuild steps, size term
  `0.6 × ln(area / mean)⁴` (4th power acts more on very large and very small photos). Checks: no overlap, exact
  gaps, areas covered, each photo once (80 cases per photo count). Average crop / largest-to-smallest area / time:
  10 photos 17.6 % / 3.8 / 21 ms; 20: 3.0 % / 3.9 / 34 ms; 56: 1.8 % / 3.7 / 72 ms; 90: 2.5 % / 3.9 / 105 ms.
  A higher size weight gave at best about 3.3 with more crop.

### Step 4 — Documentation
- **Status:** done (reviewed 2026-12-25)
- **What:** `README.md`, `doc/architecture.md`. Move this plan to `done/` after the developer's test.
- **Acceptance criteria:** docs describe the three layouts.
- **Notes:** `README.md` feature list; `doc/architecture.md` arrange table row and glossary entry "Center layout".

## Open questions

- Known limit: with about 10 photos or fewer, the crop stays high in all layouts, because 1-2 photos fill a
  full area.
- Known limit: a single photo can still have a large crop (worst case in the checks: 54 % with 20 photos).

## Current state / Next action

All steps are done and tested by the developer (2026-12-25). No next action, no temporary changes.
