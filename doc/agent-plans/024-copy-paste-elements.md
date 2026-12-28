# Copy and paste of canvas elements

**Ticket/Source:** none (idea of the developer from the planning of
[done/004-geometric-shapes.md](done/004-geometric-shapes.md), 2026-12-28)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

The user can copy the selected element on the canvas and paste it as a second element with the same look. This
covers all objects: photos, texts and geometric shapes.

Developer's original wording: "we will implement this in a separate plan as a "copy" / "paste" function, covering all
objects (photos, text, shapes)."

## Known facts (2026-12-28)

- Texts have no copy function.
- Photos have "Copy photo" in the stash menu (`EditorStore.copyPhoto`): a new photo row and file, without the look of
  the original, added to the stash only. It counts for the storage limit and is not an undo step.
- A photo is on the canvas at most once (one `props` document per photo row). So the paste of a photo needs a new photo
  row and file, or a change of the data model.
- Geometric shapes have no collage defaults for border and shadow. Without a copy function, the user sets all values
  again for each shape.

## Depends on

- [done/004-geometric-shapes.md](done/004-geometric-shapes.md) for the shapes.

## Next step

Research the current code, grill the developer (feature-workflow), then write the detailed plan.
