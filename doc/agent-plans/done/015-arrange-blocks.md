# Arrangement mode "Blocks"

**Ticket/Source:** none (request of the developer, 2026-12-25)
**Branch:** none (work on `main`, uncommitted)
**Status:** done

## Goal

The Center mode has a layout "Blocks": a slicing tree (nested horizontal and vertical cuts that follow the image
aspects, little crop, similar photo sizes). The developer wants the same algorithm as its own arrangement mode
for the full page, without a centre photo, beside `grid`, `center`, `heap` and `masonry`. The user can set how
many photos are used (default: all); the algorithm does the rest.

## Scope

**In scope:** mode `blocks` with settings, defaults, normalizer; shared search module; dialog fields and mode
option (English, German); snap grid margin; `README.md`, `doc/architecture.md`.

**Out of scope:** backend changes (the `settings` JSON is owned by the frontend), a size variation setting,
automated tests, new libraries, a change of the results of the Center layout "Blocks".

## Rough Architecture / Concept

Same pattern as the mode `masonry`: one entry in `STRATEGIES` (`arrange/arrange.ts`) plus its settings.
The search moves from `arrange/center-blocks.ts` to the shared module `arrange/blocks.ts`. The Center layout
calls it with up to four areas, the new mode with one area (the content area = page minus margin).

*Why:* the search already works on a list of areas, so one full-page area needs no new algorithm (DRY).

`BlocksSettings { count: number | null; gapMm; marginMm; randomOrder }`:
- `count`: number of photos on the page; `null` = all; larger than the photo count = all.
- Selection: the first `count` photos of the input order. The input is in id (= import) order, or shuffled before
  the strategy if `randomOrder` is on (`RANDOM_ORDER` in `arrange.ts`), so a re-roll then selects other photos.
- The other photos go beside the page with `placeBesidePage` (as in grid and center).
- `randomOrder` off: fixed seed, always the same result.

## Context for a new agent

- **Sources read:** `AGENTS.md`, `doc/agent-plans/done/014-center-layouts.md` (algorithm, parameters, checks),
  `doc/agent-plans/done/arrange-masonry.md` (all places that a new mode touches).
- **Key files** (below `frontend/src/app/`): `core/models/collage.ts`; `features/editor/arrange/{arrange,
  center-blocks,beside-page}.ts`; `features/editor/geometry/snap-grid.ts` (`MODE_MARGIN_MM`);
  `features/editor/settings-panel/arrangement-settings-{dialog,section}.{ts,html}`, `settings-limits.ts`;
  `features/editor/editor.page.ts` (`openArrangement`); `frontend/src/locale/messages{,.de}.json`.
- **Commands:** `cd frontend && npx ng build`;
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale`.
- **Domain terms:** *re-roll* = "Re-arrange again with the same settings"; *cover crop* = centred crop that fills
  the frame.

Measurements with the existing search on a full A3 page (margin 10 mm, gap 2 mm, 10 random sets): average crop
31 % (2 photos), 8 % (5), 2.4 % (10), 1.2 % (56), 1.7 % (90), 3.1 % (250); time 138 ms (56), 207 ms (90),
542 ms (250).

## Decision log

- **Name:** mode id `blocks`, label "Blocks" / "Blöcke".
- **Photo selection:** the first photos in import order; with random order, a random selection per re-roll.
  *Rejected:* the photos that fit best (the user cannot predict which are missing, the crop is already low).
- **Defaults:** all photos, gap 5 mm, margin 10 mm, random order off. The default mode of new collages stays `grid`.
- **Testing:** no automated tests (project rule); `npx ng build` and a manual test by the developer at the end.

## Steps

### Step 1 — Mode "Blocks"
- **Status:** done (reviewed 2026-12-25)
- **What:** all code changes above.
- **Acceptance criteria:** build passes; Center results unchanged; count, gap, margin and random order work.
- **Notes:** New `arrange/blocks.ts` (`blockFrames(areas, gap, random | null)`, `arrangeBlocks`);
  `center-blocks.ts` deleted, the Center layout calls `blockFrames` directly. Limit `SETTINGS_LIMITS.photoCount`
  1..1000. Comparison with the code before: 1,728 of 1,728 cases identical (center, masonry, grid, heap). Mode
  Blocks: 1,944 cases without a failure.

### Step 2 — Documentation
- **Status:** done (reviewed 2026-12-25)
- **What:** `README.md`, `doc/architecture.md`; move this plan to `done/` after the developer's test.
- **Notes:** feature list in `README.md`; arrange table row and glossary in `doc/architecture.md`.

## Open questions

- Known limit: the search blocks the UI while it runs (about 0.6 s with 250 photos, 2.3 s with 1,000 in Node).

## Current state / Next action

All steps are done and tested by the developer (2026-12-25). No next action, no temporary changes.
