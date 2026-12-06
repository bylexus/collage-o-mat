# Blur behind transparent text and borders

**Ticket/Source:** none (idea of the developer, 2026-12-06, found while testing
[done/001-fill-border-alpha.md](done/001-fill-border-alpha.md))
**Branch:** none
**Status:** idea (not planned yet)

## Goal

Transparent text and transparent borders (colour border, Polaroid card) also support blur: the content
that shows through the transparent area (page background, other photos) is blurred, like frosted glass.

Developer's original wording: "transparent text/borders are fine, now they should also support blur
(e.g. if text is transparent, the visible background should be blurred)"

## Related

- [done/001-fill-border-alpha.md](done/001-fill-border-alpha.md): transparency (`#rrggbbaa`) for colour
  border, Polaroid card, text colour and text outline colour; known limitations there (photo shadow helper
  rect shows through a transparent border; the outline of a transparent text casts no shadow).
- [done/background-image-blur.md](done/background-image-blur.md): existing blur of the page background
  image.

## Open points (to research)

- Konva/canvas has no backdrop blur: the content below a node must be rendered and blurred for the area
  of the transparent text/border. Effect on editor performance and on the export must be checked.
- Interaction with the known limitations of 001 (photo shadow helper rect below a transparent border).

## Next step

Research the rendering options, grill the developer (feature-workflow), then write the detailed plan.
