import { UndoHistory } from './history';

describe('UndoHistory', () => {
  let history: UndoHistory<number>;

  beforeEach(() => {
    history = new UndoHistory<number>();
    history.reset(0);
  });

  /** All states that undo gives, until there is none left. */
  function undoAll(): number[] {
    const states: number[] = [];
    for (let state = history.undo(); state !== null; state = history.undo()) {
      states.push(state);
    }
    return states;
  }

  it('has nothing to undo or redo at the start', () => {
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();
  });

  it('goes back and forward one step at a time and stops at both ends', () => {
    history.push(1);
    history.push(2);
    expect(history.canRedo()).toBe(false);

    expect(history.undo()).toBe(1);
    expect([history.canUndo(), history.canRedo()]).toEqual([true, true]);
    expect(history.undo()).toBe(0);
    expect([history.canUndo(), history.canRedo()]).toEqual([false, true]);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBe(1);
    expect(history.redo()).toBe(2);
    expect([history.canUndo(), history.canRedo()]).toEqual([true, false]);
    expect(history.redo()).toBeNull();
    expect(history.undo()).toBe(1);
  });

  it('removes the redo steps with a new change', () => {
    history.push(1);
    history.push(2);
    history.undo();
    history.undo();
    history.push(3);

    expect(history.canRedo()).toBe(false);
    expect(history.redo()).toBeNull();
    expect(undoAll()).toEqual([0]);
  });

  it('starts again after a reset', () => {
    history.push(1);
    history.push(2);
    history.undo();
    history.reset(9);

    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);
    history.push(10);
    expect(history.undo()).toBe(9);
  });

  it('keeps 100 undo steps', () => {
    for (let state = 1; state <= 100; state++) {
      history.push(state);
    }
    expect(undoAll()).toHaveLength(100);
  });

  it('drops the oldest state at the 101st step', () => {
    for (let state = 1; state <= 101; state++) {
      history.push(state);
    }
    const states = undoAll();

    expect(states).toHaveLength(100);
    expect(states[0]).toBe(100);
    expect(states[99]).toBe(1);
    expect(history.redo()).toBe(2);
  });

  it('uses the first state as start without a reset', () => {
    const empty = new UndoHistory<number>();
    expect(empty.undo()).toBeNull();
    empty.push(1);

    expect(empty.canUndo()).toBe(false);
    empty.push(2);
    expect(empty.undo()).toBe(1);
  });
});
