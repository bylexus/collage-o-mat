// Connects signals and form controls.

import { effect, Signal, untracked, linkedSignal, WritableSignal } from '@angular/core';
import { FormControl } from '@angular/forms';

/**
 * Calls `apply` with the current value of `source` and again on every change (e.g. to show a new
 * input value in a form). `apply` runs untracked, so the signals it reads are no dependencies.
 *
 * Must be called in an injection context (e.g. a field initializer of a component).
 */
export function syncFromInput<T>(source: Signal<T>, apply: (value: T) => void): void {
  effect(() => {
    const value = source();
    untracked(() => apply(value));
  });
}

/**
 * Signal with the current value of the `FormControl` in `control`. It follows every model change
 * of the control (`setValue`, `patchValue`, `reset`, also with `emitEvent: false`), every edit in a
 * field bound to it, and a new control instance, independent of change detection. The owner can also
 * write to the signal (`set`) when the field itself writes the control.
 *
 * It uses `valueChanges` and `FormControl.registerOnChange`: `valueChanges` misses changes with
 * `emitEvent: false`, and `registerOnChange` misses edits in a field with the `formControl` directive
 * (`emitModelToViewChange: false`). There is no public way to unregister, so the
 * callback stays on the control. This is acceptable: a control lives as long as its owner form and
 * the callback only sets a signal. A callback of a control that is no longer the input is ignored.
 *
 * Must be called in an injection context (e.g. a field initializer of a component).
 */
export function controlValue<T>(control: Signal<FormControl<T>>): WritableSignal<T> {
  const value = linkedSignal(() => control().value);
  const registered = new WeakSet<FormControl<T>>();
  effect((onCleanup) => {
    const current = control();
    if (!registered.has(current)) {
      registered.add(current);
      current.registerOnChange((next: T) => {
        if (control() === current) {
          value.set(next);
        }
      });
    }
    const edits = current.valueChanges.subscribe((next) => value.set(next));
    onCleanup(() => edits.unsubscribe());
    // The control may have changed between the first read and this effect.
    value.set(current.value);
  });
  return value;
}
