// Screen anchor of a canvas element for HTML overlays (crop controls, selection toolbar, helper line
// popup).
import type Konva from 'konva/lib/Core';
import type { HelperLineState } from './helper-lines-view';
import type { Point } from '../geometry/rect';

/** Bottom centre and bounding-box size of the selected element for its toolbar (container px). */
export interface SelectionToolbarAnchor extends Point {
  elementWidth: number;
  elementHeight: number;
}

/**
 * Bottom centre of the node's bounding box in container px (rotation, pan and zoom included;
 * shadow and stroke not). Works for the group of a `PhotoView` or a `TextView`.
 */
export function bottomCentreOf(node: Konva.Node): Point {
  const box = node.getClientRect({ skipShadow: true, skipStroke: true });
  return { x: box.x + box.width / 2, y: box.y + box.height };
}

/** Selection toolbar anchor with the node's bounding-box size, from the same client rect. */
export function selectionToolbarAnchorOf(node: Konva.Node): SelectionToolbarAnchor {
  const box = node.getClientRect({ skipShadow: true, skipStroke: true });
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height,
    elementWidth: box.width,
    elementHeight: box.height,
  };
}

/** The selected helper line and where it is on screen (for its popup). */
export interface HelperLineAnchor extends HelperLineState {
  /**
   * Container px: x of a vertical line (at the top of the canvas), y of a horizontal line (at the
   * left). Outside the canvas size if the line is not in the view.
   */
  offsetPx: number;
}
