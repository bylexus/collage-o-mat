# Editor sidebar menu

**Ticket/Source:** none (rough idea of the developer, 2026-12-25)
**Branch:** none (work on `main`, commit 892a5de)
**Status:** done (2026-12-26)

## Goal

The sidebar menu of the editor is easier to use:

- On large screens, the sidebar is on the left side.
- The functions are grouped in accordions.
- The top toolbar moves to the left too, or into the sidebar menu.

Developer's original wording: "optimize sidebar menu: better on the left side (for large screens); group
functions in accordions; top toolbar: to the left, too, or inside the menubar"

## Facts from the code (2026-12-25, before the change)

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

- [012-frame-ratio.md](012-frame-ratio.md): adds a part "Frame ratio" to the sidebar, below "Arrangement".

## Result (answers to the open questions)

1. **Top toolbar:** it stays a horizontal bar above the side panel and the canvas. The tool buttons are on the
   left. Upload and import are grouped in a pill.
2. **Collage name, save status, undo / redo:** the back button and the collage name with the page info are in the
   main toolbar (template slots in `frontend/src/app/layout/toolbar-slots.ts`). Undo / redo are at the left of the
   editor toolbar, the save status is at the right.
3. **Screen sizes:** the side panel is on the left at all widths (320 px). There is no separate layout for small
   screens.
4. **Accordion groups, in this order:** Page, Arrangement, Background, Border, Shadow, Frame ratio. "Appearance" is
   split into Background, Border and Shadow (one section component each).
5. **Open groups:** more than one group can be open. Page and Arrangement are open at the start. The app does not
   remember the state.
6. **Collapse the full sidebar:** not implemented.
