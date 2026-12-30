// The helper lines on the editor canvas. Plain class without Angular; owned by `CollageRenderer`.
import Konva from 'konva/lib/Core';
import { Line as KonvaLine } from 'konva/lib/shapes/Line';
import type { HelperLine } from '../../../core/models/collage';
import {
  DRAG_THRESHOLD_PX,
  HELPER_LINE_COARSE_HIT_PX,
  HELPER_LINE_COLOR,
  HELPER_LINE_HIT_PX,
  HELPER_LINE_STROKE_PX,
  SELECTION_COLOR,
  SELECTION_STROKE_PX,
} from './canvas-theme';
import type { Rect } from './viewport';

/** Drag events of the helper lines to their owner. */
export interface HelperLinesViewEvents {
  /**
   * Position (mm) that a dragged line gets, from the position of the pointer. `line` is the line of
   * the scene, i.e. before the drag; `event` is the native event of the drag step (modifier keys).
   */
  dragPosition: (line: HelperLine, positionMm: number, event: Event | undefined) => number;
  /** A drag starts; `cursor` is the cursor for the time of the drag. */
  onDragStart: (id: string, cursor: string) => void;
  /** After each drag step; `lineState` gives the new position. */
  onDragMove: (id: string) => void;
  /** The drag has ended at `positionMm`. */
  onDragEnd: (id: string, positionMm: number) => void;
}

/** What is drawn of a helper line now (during a drag: the live position). */
export interface HelperLineState extends HelperLine {
  /** The user drags the line. */
  dragging: boolean;
}

/** The Konva line of a helper line. */
interface LineEntry {
  /** The line of the last scene. */
  line: HelperLine;
  /** The shape position on the axis of the line is the drawn position (mm); the other axis is 0. */
  shape: KonvaLine;
  /** True while a drag moves the shape; `update` then keeps its position. */
  dragging: boolean;
}

/**
 * One line per helper line, across the whole visible area (also beside the page) and with a constant
 * width on screen; the pointer reacts to a wider strip (`HELPER_LINE_HIT_PX`, with a coarse pointer
 * `HELPER_LINE_COARSE_HIT_PX`). A line is dragged only along its axis. The owner handles the clicks
 * (`lineIdOf`) and switches the pointer input off with `setListening`; clicks and drags then go to
 * what is below.
 */
export class HelperLinesView {
  readonly group = new Konva.Group();
  private readonly entries = new Map<string, LineEntry>();

  constructor(private readonly events: HelperLinesViewEvents) {}

  /**
   * Draws `lines` across `area` (visible part of the canvas, world mm); the selected line has the
   * selection colour. A dragged line keeps its drag position.
   */
  update(lines: readonly HelperLine[], area: Rect, selectedId: string | null): void {
    const ids = new Set(lines.map((line) => line.id));
    for (const [id, entry] of this.entries) {
      if (!ids.has(id)) {
        // Before `destroy`: it ends a running drag, which must not be reported.
        this.entries.delete(id);
        entry.shape.destroy();
      }
    }
    for (const line of lines) {
      const entry = this.entries.get(line.id) ?? this.createEntry(line);
      const { shape } = entry;
      entry.line = line;
      if (!entry.dragging) {
        moveTo(entry, line.positionMm);
      }
      shape.points(
        line.orientation === 'vertical'
          ? [0, area.y, 0, area.y + area.height]
          : [area.x, 0, area.x + area.width, 0],
      );
      const selected = line.id === selectedId;
      shape.stroke(selected ? SELECTION_COLOR : HELPER_LINE_COLOR);
      shape.strokeWidth(selected ? SELECTION_STROKE_PX : HELPER_LINE_STROKE_PX);
    }
  }

  /** Pointer input of the lines on/off (off: no click, no drag, no hover cursor). */
  setListening(on: boolean): void {
    this.group.listening(on);
  }

  /** Id of the helper line that the node draws, or `null`. */
  lineIdOf(node: Konva.Node): string | null {
    return this.entryOf(node)?.line.id ?? null;
  }

  /** Cursor over the helper line that the node draws, or `null` if it draws none. */
  cursorOf(node: Konva.Node): string | null {
    const entry = this.entryOf(node);
    return entry ? resizeCursor(entry.line) : null;
  }

  /** The drawn state of a line, or `null` if there is no such line. */
  lineState(id: string): HelperLineState | null {
    const entry = this.entries.get(id);
    return entry
      ? { ...entry.line, positionMm: drawnPositionMm(entry), dragging: entry.dragging }
      : null;
  }

  private entryOf(node: Konva.Node): LineEntry | undefined {
    return [...this.entries.values()].find((entry) => entry.shape === node);
  }

  private createEntry(line: HelperLine): LineEntry {
    const shape = new KonvaLine({
      // In screen px like the stroke width, because the stroke is not scaled.
      hitStrokeWidth: hitWidthPx(),
      strokeScaleEnabled: false,
      perfectDrawEnabled: false,
      draggable: true,
      dragDistance: DRAG_THRESHOLD_PX,
    });
    const entry: LineEntry = { line, shape, dragging: false };
    shape.on('dragstart', () => {
      entry.dragging = true;
      this.events.onDragStart(line.id, resizeCursor(line));
    });
    shape.on('dragmove', (event) => {
      moveTo(entry, this.events.dragPosition(entry.line, drawnPositionMm(entry), event.evt));
      this.events.onDragMove(line.id);
    });
    shape.on('dragend', () => {
      entry.dragging = false;
      if (this.entries.get(line.id) === entry) {
        this.events.onDragEnd(line.id, drawnPositionMm(entry));
      }
    });
    this.group.add(shape);
    this.entries.set(line.id, entry);
    return entry;
  }
}

/** Width of the hit strip for the primary pointer of the device. */
function hitWidthPx(): number {
  return window.matchMedia('(pointer: coarse)').matches
    ? HELPER_LINE_COARSE_HIT_PX
    : HELPER_LINE_HIT_PX;
}

/** Cursor of the axis on which the line moves. */
function resizeCursor({ orientation }: HelperLine): string {
  return orientation === 'vertical' ? 'ew-resize' : 'ns-resize';
}

function drawnPositionMm({ line, shape }: LineEntry): number {
  return line.orientation === 'vertical' ? shape.x() : shape.y();
}

/** Moves the shape to a position on its axis (and back to 0 on the other one). */
function moveTo({ line, shape }: LineEntry, positionMm: number): void {
  shape.position(
    line.orientation === 'vertical' ? { x: positionMm, y: 0 } : { x: 0, y: positionMm },
  );
}
