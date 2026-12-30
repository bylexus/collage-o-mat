// Placement of a toolbar popover beside the selected element. Pure geometry in window px.

/** Side of the selected element where the popover is shown. */
export type PopoverSide = 'below' | 'right' | 'left';

export interface Size {
  width: number;
  height: number;
}

/** Edges of a rectangle (a `DOMRect` fits). */
export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PopoverPlacement {
  side: PopoverSide;
  left: number;
  top: number;
}

export interface PopoverPlacementInput {
  /** Size of the popover. The placement never changes it. */
  popover: Size;
  window: Size;
  /** The toolbar button that opened the popover. */
  button: Edges;
  /** The toolbar; it is below the element. */
  toolbar: Edges;
  /** Bounding box of the selected element. */
  element: Edges;
}

/** Gap to the element and to the toolbar, and preferred distance to the window edges. */
const GAP = 8;
/** Visible part that counts as fully visible (less than 1 because of rounding errors). */
const FULLY_VISIBLE_PART = 0.999;
/** A side with this visible part of the popover is good enough if the popover fits nowhere. */
const GOOD_VISIBLE_PART = 0.75;
/** Part of the popover that always stays in the window (with the grip bar, to drag it). */
const MIN_VISIBLE: Size = { width: 200, height: 120 };

/**
 * Finds the place of the popover: the first side (below, right, left) where it is fully visible,
 * else the first one where most of it is visible, else the one that shows the most. The popover
 * keeps its size and can go out of the window. No side covers the element; only if almost nothing
 * of the popover is visible at any side (the element fills the window), it is moved back into the
 * window as far as necessary to reach it.
 */
export function choosePopoverPlacement(input: PopoverPlacementInput): PopoverPlacement {
  const candidates = [placeBelow(input), placeRight(input), placeLeft(input)].map((placement) => ({
    placement,
    visible: visiblePart(placement, input),
  }));
  const best =
    candidates.find(({ visible }) => visible >= FULLY_VISIBLE_PART) ??
    candidates.find(({ visible }) => visible >= GOOD_VISIBLE_PART) ??
    candidates.reduce((a, b) => (b.visible > a.visible ? b : a));
  return keepReachable(best.placement, input);
}

/**
 * The place at a given side, so that an open popover does not change its side at each update.
 * `null` if too little of it is visible there.
 */
export function popoverPlacementAt(
  side: PopoverSide,
  input: PopoverPlacementInput,
): PopoverPlacement | null {
  const place = { below: placeBelow, right: placeRight, left: placeLeft }[side];
  const placement = place(input);
  return visiblePart(placement, input) >= GOOD_VISIBLE_PART
    ? keepReachable(placement, input)
    : null;
}

/** Below the toolbar, centred on the button, horizontally inside the window. */
function placeBelow({ popover, window, button, toolbar }: PopoverPlacementInput): PopoverPlacement {
  const centred = (button.left + button.right - popover.width) / 2;
  return {
    side: 'below',
    left: clamp(centred, GAP, window.width - GAP - popover.width),
    top: toolbar.bottom + GAP,
  };
}

function placeRight(input: PopoverPlacementInput): PopoverPlacement {
  const { top, coversToolbar } = besideTop(input);
  const edge = coversToolbar
    ? Math.max(input.element.right, input.toolbar.right)
    : input.element.right;
  return { side: 'right', left: edge + GAP, top };
}

function placeLeft(input: PopoverPlacementInput): PopoverPlacement {
  const { top, coversToolbar } = besideTop(input);
  const edge = coversToolbar
    ? Math.min(input.element.left, input.toolbar.left)
    : input.element.left;
  return { side: 'left', left: edge - GAP - input.popover.width, top };
}

/**
 * Beside the element, the popover ends at the bottom of the element (or of the window), thus above
 * the toolbar, which can be wider than the element. If there is not enough height for that, it
 * starts at the top of the window and must also be beside the toolbar (`coversToolbar`).
 */
function besideTop({ popover, window, toolbar, element }: PopoverPlacementInput): {
  top: number;
  coversToolbar: boolean;
} {
  const bottom = Math.min(element.bottom, window.height - GAP);
  const top = Math.max(GAP, bottom - popover.height);
  return { top, coversToolbar: top + popover.height > toolbar.top };
}

/** Visible part of the popover area (0 to 1). */
function visiblePart(
  { left, top }: PopoverPlacement,
  { popover, window }: PopoverPlacementInput,
): number {
  const width = Math.min(left + popover.width, window.width) - Math.max(left, 0);
  const height = Math.min(top + popover.height, window.height) - Math.max(top, 0);
  const area = popover.width * popover.height;
  return area > 0 ? (Math.max(0, width) * Math.max(0, height)) / area : 0;
}

function keepReachable(
  placement: PopoverPlacement,
  { popover, window }: PopoverPlacementInput,
): PopoverPlacement {
  const width = Math.min(popover.width, MIN_VISIBLE.width);
  const height = Math.min(popover.height, MIN_VISIBLE.height);
  return {
    side: placement.side,
    left: clamp(placement.left, width - popover.width, window.width - width),
    // The grip bar is at the top: never above the window.
    top: clamp(placement.top, GAP, window.height - height),
  };
}

/** `min` wins if the range is empty. */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}
