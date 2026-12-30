import { Component, computed, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { CollageText, TextProps } from '../../../core/models/text';
import { limitValidators } from '../../../shared/validators';
import { ColorField } from '../fields/color-field';
import { LengthField } from '../fields/length-field';
import { OpacityField } from '../fields/opacity-field';
import { LengthUnit } from '../geometry/length-unit';
import { TEXT_LIMITS } from '../limits';
import { bindElementForm } from '../fields/element-form';

/** Values of the outline form. */
interface OutlineFormValue {
  enabled: boolean;
  color: string;
  widthMm: number;
}

/**
 * Outline of the selected text (presentational): on/off, width and colour. Every edit emits
 * `preview` with the full new props (only if all values are valid); a committed edit (field
 * loses focus, picker closes, checkbox changes, Escape) emits `propsChange`. The props are built
 * from the committed `text` input, so the other text sections keep their values.
 */
@Component({
  selector: 'app-text-outline-section',
  imports: [ReactiveFormsModule, MatCheckboxModule, ColorField, LengthField, OpacityField],
  templateUrl: './text-outline-section.html',
  styleUrl: './text-section.scss',
  host: {
    // Escape closes the popover and removes the fields before they can commit: commit first.
    '(keydown.escape)': 'commit()',
  },
})
export class TextOutlineSection {
  /** The selected text with its committed props. */
  readonly text = input.required<CollageText>();
  /** Display unit of the outline width with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();

  /** Props while the outline is edited (not committed). */
  readonly preview = output<TextProps>();
  readonly propsChange = output<TextProps>();

  protected readonly limits = TEXT_LIMITS;

  protected readonly form = inject(NonNullableFormBuilder).group({
    enabled: [false],
    color: [''],
    widthMm: [0, limitValidators(TEXT_LIMITS.outlineWidthMm)],
  });

  private readonly elementForm = bindElementForm({
    form: this.form,
    shown: () => ({ id: this.text().id, value: toFormValue(this.text().props) }),
    validProps: () => this.validProps(),
    preview: this.preview,
    propsChange: this.propsChange,
  });
  protected readonly formValue = this.elementForm.value;
  protected readonly commit = this.elementForm.commit;

  protected readonly outlineEnabled = computed(() => this.formValue().enabled);

  /** The committed props of the shown text with the form values; `null` if a value is invalid. */
  private validProps(): TextProps | null {
    if (!this.form.valid) {
      return null;
    }
    const { enabled, color, widthMm } = this.form.getRawValue();
    return { ...this.text().props, outline: { enabled, color, widthMm } };
  }
}

/** Outline form values of text props. */
function toFormValue({ outline }: TextProps): OutlineFormValue {
  return { enabled: outline.enabled, color: outline.color, widthMm: outline.widthMm };
}
