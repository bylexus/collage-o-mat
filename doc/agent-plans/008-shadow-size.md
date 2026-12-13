# Shadow size

**Ticket/Source:** none (rough idea of the developer, 2026-12-19)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

A Photo with a white border on a white background is indistinguishable from the background.
We can use a shadow, but the shadow is sometimes almost hidden behind the photo, especially if a small blur radius is chosen.
So we need to make the size (scale) of the shadow object (a square the same size as the photo as of today) configurable,
by defining a scale (default: 1.0, same as today) or a fixed point value (default: 0, same as today, or > 0 to enlarge the shadow object by n points on each side). This way, we achieve 2 things:

1. the shadow box can be larger that the photo, to make it more prominent
2. it allows to configure a small, blur-less border: if the shadow is configured slightly larger than the photo, with no blur,
   it acts as an additional, "outer border".

## Next step

Research the current shadow rendering, grill the developer (feature-workflow), then write the detailed
plan.
