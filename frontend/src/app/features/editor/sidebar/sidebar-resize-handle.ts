import { Component, model, output } from '@angular/core';
import { clampSidebarWidth, SIDEBAR_WIDTH } from './sidebar-layout';

/** Width change per arrow key press in px. */
const KEY_STEP_PX = 10;

/**
 * Handle at the right edge of the side panel (presentational): a drag or the left/right arrow keys
 * change the width, a double-click resets it. `width` follows the pointer; `widthCommit` emits once
 * at the end of a change.
 */
@Component({
  selector: 'app-sidebar-resize-handle',
  template: '',
  styles: `
    /* 1px line; the pointer area is wider and lies over the canvas, not over the scrollbar. */
    :host {
      position: relative;
      z-index: 1;
      flex: none;
      width: 1px;
      background-color: var(--mat-sys-outline-variant);
      cursor: col-resize;
      touch-action: none;
      user-select: none;
      outline: none;
    }

    :host::before {
      content: '';
      position: absolute;
      inset: 0 -8px 0 0;
    }

    @media (pointer: coarse) {
      :host::before {
        right: -20px;
      }
    }

    /* Thicker line while the handle is used. */
    :host::after {
      content: '';
      position: absolute;
      inset: 0 -3px 0 0;
      background-color: var(--mat-sys-primary);
      opacity: 0;
    }

    :host(:hover)::after,
    :host(:focus-visible)::after,
    :host(.dragging)::after {
      opacity: 1;
    }
  `,
  host: {
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    '[attr.aria-label]': 'label',
    '[attr.aria-valuenow]': 'width()',
    '[attr.aria-valuemin]': 'limits.min',
    '[attr.aria-valuemax]': 'limits.max',
    '[class.dragging]': 'drag !== null',
    '(pointerdown)': 'startDrag($event)',
    '(pointermove)': 'moveDrag($event)',
    // Also fires after pointerup and pointercancel (implicit release).
    '(lostpointercapture)': 'endDrag($event)',
    '(dblclick)': 'commit(limits.default)',
    '(keydown.arrowleft)': 'step($event, -1)',
    '(keydown.arrowright)': 'step($event, 1)',
  },
})
export class SidebarResizeHandle {
  /** Side panel width in px. */
  readonly width = model.required<number>();
  /** The width at the end of a drag, key press or reset (to be saved). */
  readonly widthCommit = output<number>();

  protected readonly limits = SIDEBAR_WIDTH;
  protected readonly label = $localize`:@@editor.sidebar.resize:Resize side panel`;

  /** Running drag; `null` if none. */
  protected drag: { pointerId: number; startX: number; startWidth: number } | null = null;

  protected startDrag(event: PointerEvent): void {
    if (event.button !== 0 || this.drag !== null) {
      return;
    }
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: this.width(),
    };
  }

  protected moveDrag(event: PointerEvent): void {
    if (this.drag?.pointerId === event.pointerId) {
      this.width.set(clampSidebarWidth(this.drag.startWidth + event.clientX - this.drag.startX));
    }
  }

  protected endDrag(event: PointerEvent): void {
    if (this.drag?.pointerId !== event.pointerId) {
      return;
    }
    const changed = this.width() !== this.drag.startWidth;
    this.drag = null;
    if (changed) {
      this.widthCommit.emit(this.width());
    }
  }

  /** Arrow key: one step to the left (-1) or to the right (1). */
  protected step(event: Event, direction: -1 | 1): void {
    event.preventDefault();
    this.commit(clampSidebarWidth(this.width() + direction * KEY_STEP_PX));
  }

  protected commit(width: number): void {
    this.width.set(width);
    this.widthCommit.emit(width);
  }
}
