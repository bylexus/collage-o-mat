import { computed, DestroyRef, inject, OutputEmitterRef, Signal, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { FormGroup } from '@angular/forms';
import { sameData } from '../../../shared/helpers';
import { syncFromInput } from './form-signals';

/** Id of the shown text or shape and its form values. */
interface ShownElement<V> {
  id: string;
  value: V;
}

/** What `bindElementForm` connects. */
interface ElementFormOptions<V, P> {
  /** The form; its raw value is a `V`. */
  form: FormGroup;
  /** The selected element (reads the input signal). */
  shown: () => ShownElement<V>;
  /** The committed props with the form values; `null` if a value in use is invalid. */
  validProps: () => P | null;
  preview: OutputEmitterRef<P>;
  propsChange: OutputEmitterRef<P>;
}

/** Result of `bindElementForm`. */
interface ElementForm<V> {
  /** Current form values (also after a reset from the input). */
  readonly value: Signal<V>;
  /**
   * Emits the form values as committed props; invalid values show their error instead. `true` if the
   * values were valid.
   */
  readonly commit: () => boolean;
}

/**
 * Connects the form of a text or shape section with its element: every edit emits `preview` with the
 * full new props (only if all values in use are valid), `commit` emits `propsChange`. The form is
 * reset only when another element is shown or its shown values change (not on a move), so its own
 * previews do not reset the typing.
 *
 * Must be called in an injection context, after the form and the outputs are created.
 */
export function bindElementForm<V, P>(options: ElementFormOptions<V, P>): ElementForm<V> {
  const { form, validProps, preview, propsChange } = options;
  const value = signal<V>(form.getRawValue());

  syncFromInput(computed(options.shown, { equal: sameData }), (shown) => {
    // No valueChanges event: a reset is no user edit and must not emit a preview.
    form.reset(shown.value, { emitEvent: false });
    value.set(form.getRawValue());
  });
  form.valueChanges.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(() => {
    value.set(form.getRawValue());
    const props = validProps();
    if (props) {
      preview.emit(props);
    }
  });

  const commit = () => {
    const props = validProps();
    if (props) {
      propsChange.emit(props);
    } else {
      form.markAllAsTouched();
    }
    return props !== null;
  };
  return { value: value.asReadonly(), commit };
}
