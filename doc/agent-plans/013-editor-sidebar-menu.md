# Editor sidebar menu

**Ticket/Source:** none (rough idea of the developer, 2026-12-25)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

The sidebar menu of the editor is easier to use:

- On large screens, the sidebar is on the left side.
- The functions are grouped in accordions.
- The top toolbar moves to the left too, or into the sidebar menu.

Developer's original wording: "optimize sidebar menu: better on the left side (for large screens); group
functions in accordions; top toolbar: to the left, too, or inside the menubar"

## Facts from the code (2026-12-25)

- `frontend/src/app/features/editor/editor.page.html` contains the toolbar (`.editor-toolbar`, full width at the
  top) and below it the canvas and the sidebar (`.editor-panel`).
- The sidebar is on the right side, with a fixed width of 320 px (`editor.page.scss`). The editor has no media
  queries: the layout is the same for all screen sizes.
- The sidebar (`settings-panel/collage-settings-panel.html`) has three sections that are always open: Page,
  Appearance (background, default border, default shadow) and Arrangement.
- The toolbar contains: back, collage name with page info, save status, undo / redo, snap grid (popover),
  export, add text, upload (with progress) and import (menu with the connectors).
- The frontend does not use an accordion today. Angular Material, which is already installed, has one
  (`MatExpansionModule`).
- The selection toolbar (at the selected photo or text) is a separate component and not part of this idea.

## Related

- [012-frame-ratio.md](done/012-frame-ratio.md): adds a part "Frame ratio" to the sidebar, below "Arrangement".

## Open questions (for the grilling)

1. Top toolbar: a vertical icon bar at the left edge, or its functions inside the sidebar menu?
2. Where do the collage name, the save status and undo / redo go?
3. From which width is a screen "large"? What is the layout on smaller screens (sidebar on the right as today,
   at the bottom, or as a drawer)?
4. Which accordion groups are necessary, and in which order? Is "Appearance" split into Background, Border and
   Shadow?
5. Can more than one group be open at the same time? Which groups are open at the start, and does the app
   remember the state?
6. Can the user collapse the full sidebar to get more space for the canvas?

## Next step

Answer the open questions with the developer (feature-workflow), then write the detailed plan.
