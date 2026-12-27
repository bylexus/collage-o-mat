# Background gradient: start and centre position

**Ticket/Source:** none (rough idea of the developer, 2026-12-27)
**Branch:** none
**Status:** idea (not planned yet)
**Builds on:** [done/page-background.md](done/page-background.md)

## Goal

Today, the position of the page background gradient is fixed. In the future, the user can define it, for example with
a click at the position on the page:

- **Linear:** the start of the gradient.
- **Radial:** the centre of the gradient.

Developer's original wording: "background gradients (linear, gradient): define start / center, e.g. by clicking at the
position" ("linear, gradient" is read as "linear, radial", the two gradient kinds of the app)

## Facts from the code (2026-12-27)

Paths below `frontend/src/app/`:

- `GradientSettings` in `core/models/collage.ts` has `kind`, `from`, `to` and `angleDeg`, but no position. Page
  background, borders and texts use the same type; `normalizeGradient` merges stored values with the defaults.
- `features/editor/geometry/gradient.ts` calculates the geometry:
  - `linearGradientLine`: start and end from the angle; the line covers the full area (as in CSS).
  - `radialGradientCircle`: the centre is the centre of the area, the radius goes to the farthest corner.
- `fillAttrs` in `features/editor/canvas/fill-attrs.ts` converts this to Konva attributes. `PageBackgroundView`
  (`canvas/page-background-view.ts`) uses it for the page; borders and texts use it too.
- The page background group does not listen to the pointer (`listening: false`).
- The editor has a pick mode for the photo of a text fill (`setPickMode` in `canvas/collage-renderer.ts`). It is a
  possible model for "click at the position".
- The plan `done/page-background.md` rejected an adjustable centre for the first version.

## Open questions (for the grilling)

1. Input: one click in a pick mode, handles on the canvas that the user drags, number fields, or a combination?
2. Linear: does the user set only the start (the angle stays, the end is calculated), or start and end (the angle
   follows from the two points)?
3. Radial: only the centre, or also the radius?
4. Unit of the stored position: % of the page (follows a page size change) or mm?
5. Can the position be outside the page?
6. Only the page background, or also the gradients of borders and texts?
7. How does the user go back to the default position?

## Next step

Research the current code, grill the developer (feature-workflow), then write the detailed plan.
