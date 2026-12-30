import { Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder } from '@angular/forms';
import type { Shadow } from '../../../core/models/shadow';
import { LengthUnit } from '../geometry/length-unit';
import { bindElementForm } from './element-form';
import {
  ShadowFields,
  shadowFormGroup,
  shadowFromFormValue,
  toShadowFormValue,
} from './shadow-fields';

/**
 * Shadow of the selected text or shape (presentational). Preview, commit and form reset: see
 * `bindElementForm`. The props are built from the committed `element` input, so the other sections
 * keep their values.
 */
@Component({
  selector: 'app-element-shadow-section',
  imports: [ShadowFields],
  template: `
    <app-shadow-fields
      [group]="form.controls.shadow"
      [lengthUnit]="lengthUnit()"
      [hideSpread]="hideSpread()"
      (committed)="commit()"
    />
  `,
  styleUrl: './panel-section.scss',
  host: {
    // Escape closes the popover and removes the fields before they can commit: commit first.
    '(keydown.escape)': 'commit()',
  },
})
export class ElementShadowSection<P extends { shadow: Shadow }> {
  /** The selected text or shape with its committed props. */
  readonly element = input.required<{ id: string; props: P }>();
  /** Display unit of the blur, spread and offset with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** Hides the spread field (texts have no spread). */
  readonly hideSpread = input(false);

  /** Props while the shadow is edited (not committed). */
  readonly preview = output<P>();
  readonly propsChange = output<P>();

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    shadow: shadowFormGroup(this.fb, {
      enabled: false,
      color: '',
      blurMm: 0,
      offsetXMm: 0,
      offsetYMm: 0,
      opacity: 0,
    }),
  });

  private readonly elementForm = bindElementForm({
    form: this.form,
    shown: () => {
      const { id, props } = this.element();
      return { id, value: { shadow: toShadowFormValue(props.shadow) } };
    },
    validProps: () => this.validProps(),
    preview: this.preview,
    propsChange: this.propsChange,
  });
  protected readonly commit = this.elementForm.commit;

  private validProps(): P | null {
    if (!this.form.valid) {
      return null;
    }
    const shadow = shadowFromFormValue(this.form.controls.shadow.getRawValue());
    return { ...this.element().props, shadow };
  }
}
