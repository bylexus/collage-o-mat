# Fill and border transparency (alpha in colour selection)

**Ticket/Source:** none (rough idea of the developer, 2026-12-06)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

Fill and border colours support transparency. Simplest solution: the current colour selection gets an
alpha channel, so the user selects a colour with opacity (for example RGBA / 8-digit hex) instead of only
an opaque colour.

Developer's original wording: "support fill / border transparency. simplest solution: today's color
selection should just add an alpha channel"

## Related

- [003-border-gradient-transparency.md](003-border-gradient-transparency.md): same transparency topic for borders
  (plus gradients). Open question there: does the border overlap the photo? A transparent border must
  show the content below, not the photo.
- [004-geometric-shapes.md](004-geometric-shapes.md): shapes have fill and border settings too.

## Next step

Research the current colour selection and rendering/export, grill the developer (feature-workflow), then
write the detailed plan.
