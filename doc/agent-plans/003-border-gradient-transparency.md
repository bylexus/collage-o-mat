# Border gradients and transparency

**Ticket/Source:** none (rough idea of the developer, 2026-12-06)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

Borders of photos (and of the new geometric shapes, see [004-geometric-shapes.md](004-geometric-shapes.md)) support
a gradient fill, not only a solid colour, and transparency (alpha).

Developer's original wording: "borders on photos (and new in geometric shapes) should also support
gradients, not only solid colors, and transparency. The transparency feature may be in conflict with the
today's application: as far as I know (to be confirmed), the border lies / overlaps the photo - but with a
transparent border, the border must be outside the photo so that the underlying surrounding is seen
through (not the photo itself)"

## Possible conflict (to confirm)

- Assumption of the developer (not confirmed yet): today the border lies on / overlaps the photo.
- With a transparent border, the collage content below the border (page background, other photos) must
  show through, not the photo itself. So the border must be outside the photo area (a ring around the
  image), not drawn over it.
- Check together with [transparent-png.md](transparent-png.md) (same question: full-frame fill or only
  the border ring).

## Next step

Research the current border rendering, grill the developer (feature-workflow), then write the detailed
plan.
