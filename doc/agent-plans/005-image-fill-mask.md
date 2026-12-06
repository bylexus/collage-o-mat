# Image fill for text and shapes (mask)

**Ticket/Source:** none (rough idea of the developer, 2026-12-06)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

Text and geometric shapes (see [004-geometric-shapes.md](004-geometric-shapes.md)) can use an image as fill
(background). The text or shape acts as a mask: only the image area inside the text/shape is visible (for
example letters filled with a photo). The image fill supports transparency (opacity of the image).

Developer's original wording: "text / geometry shapes (see geometry plan file) should support an image as
background, so that the text/shape acts as a mask (e.g. letters filled with the image). including
transparency of the image"

## Related

- [004-geometric-shapes.md](004-geometric-shapes.md): shapes with fill (solid, gradient); image fill is an
  additional fill type.
- [001-fill-border-alpha.md](done/001-fill-border-alpha.md): transparency of fill colours.

## Next step

Research the current text and photo rendering (Konva) and export, grill the developer (feature-workflow),
then write the detailed plan.
