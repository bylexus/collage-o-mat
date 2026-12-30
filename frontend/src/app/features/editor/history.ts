import { signal } from '@angular/core';

/** Maximum number of undo steps. */
const HISTORY_LIMIT = 100;

/**
 * Linear undo/redo history of immutable snapshots. `reset(initial)` starts a new history; `push(state)`
 * records the state AFTER a committed change (and clears the redo steps); `undo()`/`redo()` return the
 * state to show, or `null` if there is nothing to undo/redo. `canUndo`/`canRedo` are signals for the
 * toolbar buttons and the keyboard shortcuts.
 *
 * The history keeps at most `HISTORY_LIMIT + 1` snapshots (the oldest reachable state plus
 * `HISTORY_LIMIT` changes); older ones are dropped.
 *
 * States are stored as given (no copy); the caller passes immutable snapshots. A `push` before the first
 * `reset` makes that state the initial entry (nothing to undo yet).
 */
export class UndoHistory<T> {
  /** Snapshots from oldest to newest. */
  private entries: T[] = [];
  /** Index of the current snapshot in `entries`; -1 = empty history. */
  private cursor = -1;
  private readonly canUndoSignal = signal(false);
  private readonly canRedoSignal = signal(false);

  readonly canUndo = this.canUndoSignal.asReadonly();
  readonly canRedo = this.canRedoSignal.asReadonly();

  /** Starts a new history with `initial` as the only (current) snapshot. */
  reset(initial: T): void {
    this.entries = [initial];
    this.moveTo(0);
  }

  /** Records `state` as the new current snapshot and drops all redo snapshots. */
  push(state: T): void {
    const kept = [...this.entries.slice(0, this.cursor + 1), state];
    this.entries = kept.slice(-(HISTORY_LIMIT + 1));
    this.moveTo(this.entries.length - 1);
  }

  /** Moves one step back and returns that snapshot, or `null` if there is nothing to undo. */
  undo(): T | null {
    return this.canUndo() ? this.moveTo(this.cursor - 1) : null;
  }

  /** Moves one step forward and returns that snapshot, or `null` if there is nothing to redo. */
  redo(): T | null {
    return this.canRedo() ? this.moveTo(this.cursor + 1) : null;
  }

  private moveTo(cursor: number): T {
    this.cursor = cursor;
    this.canUndoSignal.set(cursor > 0);
    this.canRedoSignal.set(cursor < this.entries.length - 1);
    return this.entries[cursor];
  }
}
