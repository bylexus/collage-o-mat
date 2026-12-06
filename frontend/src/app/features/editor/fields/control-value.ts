import { effect, linkedSignal, Signal, WritableSignal } from '@angular/core';
import { FormControl } from '@angular/forms';

/**
 * Signal with the current value of the `FormControl` in `control`. It follows every model change
 * of the control (`setValue`, `patchValue`, `reset`, also with `emitEvent: false`) and a new control
 * instance, independent of change detection. The owner can also write to the signal (`set`) when the
 * field itself writes the control.
 *
 * It uses `FormControl.registerOnChange`, which `setValue` calls for every model-to-view update
 * (only `emitModelToViewChange: false` skips it). There is no public way to unregister, so the
 * callback stays on the control. This is acceptable: a control lives as long as its owner form and
 * the callback only sets a signal. A callback of a control that is no longer the input is ignored.
 *
 * Must be called in an injection context (e.g. a field initializer of a component).
 */
export function controlValue(control: Signal<FormControl<string>>): WritableSignal<string> {
  const value = linkedSignal(() => control().value);
  const registered = new WeakSet<FormControl<string>>();
  effect(() => {
    const current = control();
    if (!registered.has(current)) {
      registered.add(current);
      current.registerOnChange((next: string) => {
        if (control() === current) {
          value.set(next);
        }
      });
    }
    // The control may have changed between the first read and this effect.
    value.set(current.value);
  });
  return value;
}
