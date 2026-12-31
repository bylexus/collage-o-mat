import { Component, computed, ElementRef, inject, input, output, viewChild } from '@angular/core';
import { TextFieldModule } from '@angular/cdk/text-field';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Photo } from '../../../core/models/photo';
import {
  CollageText,
  TEXT_FONT_FAMILIES,
  TextAlign,
  TextFontFamily,
  TextProps,
} from '../../../core/models/text';
import { limitValidators } from '../../../shared/validators';
import { colorOpacityPercent } from '../fill';
import { NumberField } from '../fields/number-field';
import { textFillAspect } from '../canvas/text-measure';
import { LengthUnit } from '../geometry/length-unit';
import { TEXT_LIMITS } from '../limits';
import { bindElementForm } from '../fields/element-form';
import {
  ElementFillFields,
  elementFillControls,
  ElementFillFormValue,
  toElementFillFormValue,
} from '../fields/element-fill-fields';

/** Font styles of the bold/italic toggle group. */
type FontStyle = 'bold' | 'italic';

/** Values of the edit form: text, font, size, fill, style and alignment. */
interface TextEditFormValue extends ElementFillFormValue {
  text: string;
  fontFamily: TextFontFamily;
  fontSizePt: number;
  styles: FontStyle[];
  align: TextAlign;
}

/**
 * Text, font, size, fill (solid colour, gradient or image), bold/italic, alignment and the blur
 * behind the transparent text (frosted glass; the slider shows only while the fill or the outline
 * colour is not opaque) of the selected text (presentational). The photo of an image fill is
 * selected on the page or in the stash: `pickPhoto` asks the owner for it, after the pending edits
 * are committed.
 * Every edit emits `preview` with the full new props (only if all values are valid); a committed
 * edit (field loses focus, picker closes, select/toggle changes, Escape) emits `propsChange`. The
 * props are built from the committed `text` input, so the other text sections keep their values.
 * The form is reset from the input only when another text is shown or its shown values change,
 * so its own previews do not reset the typing.
 */
@Component({
  selector: 'app-text-edit-section',
  imports: [
    ReactiveFormsModule,
    TextFieldModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    ElementFillFields,
    NumberField,
  ],
  templateUrl: './text-edit-section.html',
  styleUrl: './text-section.scss',
  host: {
    // Escape closes the popover and removes the field before it can emit `change`: commit first.
    '(keydown.escape)': 'commit()',
  },
})
export class TextEditSection {
  /** The selected text with its committed props. */
  readonly text = input.required<CollageText>();
  /** Display unit of the blurs with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** Id of the collage (URL of the fill photo thumbnail). */
  readonly collageId = input.required<number>();
  /** Photos of the collage (the fill photo is one of them). */
  readonly photos = input.required<readonly Photo[]>();

  /** Props while the text is edited (not committed). */
  readonly preview = output<TextProps>();
  readonly propsChange = output<TextProps>();
  /** "Select photo" / "Change photo": the fill photo is to be selected. */
  readonly pickPhoto = output<void>();

  protected readonly limits = TEXT_LIMITS;
  protected readonly fontFamilies = TEXT_FONT_FAMILIES;

  private readonly textArea = viewChild.required<ElementRef<HTMLTextAreaElement>>('textArea');

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    text: [''],
    fontFamily: this.fb.control<TextFontFamily>('Inter'),
    fontSizePt: [0, limitValidators(TEXT_LIMITS.fontSizePt)],
    ...elementFillControls(this.fb),
    styles: this.fb.control<FontStyle[]>([]),
    align: this.fb.control<TextAlign>('center'),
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

  protected readonly fontFamily = computed(() => this.formValue().fontFamily);

  /** Width / height of the area that the fill covers. */
  protected readonly fillAspect = computed(() => {
    // The form is no signal: follow its values.
    this.formValue();
    return textFillAspect(this.validProps() ?? this.text().props);
  });

  /** True if the drawn outline is not opaque. Same test as the glass in `TextView`. */
  protected readonly outlineTransparent = computed(() => {
    const { outline } = this.text().props;
    return outline.enabled && outline.widthMm > 0 && colorOpacityPercent(outline.color) < 100;
  });

  /** Focuses the text area and selects its text (after "Add text" or a double-click on the canvas). */
  focusText(): void {
    const textArea = this.textArea().nativeElement;
    textArea.focus();
    textArea.select();
  }

  /** Commits the pending edits and asks for the fill photo; not while a value is invalid. */
  protected startPickPhoto(): void {
    if (this.commit()) {
      this.pickPhoto.emit();
    }
  }

  /**
   * The committed props of the shown text with the form values; `null` if a value is invalid. An
   * invalid gradient angle counts only while a linear gradient is in use; else its field is hidden
   * and the angle of the shown text stays.
   */
  private validProps(): TextProps | null {
    const { gradient, ...others } = this.form.controls;
    const value = this.form.getRawValue();
    const angleValid = gradient.controls.angleDeg.valid;
    const linear = value.fillType === 'gradient' && value.gradient.kind === 'linear';
    if (Object.values(others).some((control) => control.invalid) || (linear && !angleValid)) {
      return null;
    }
    const base = this.text().props;
    if (!angleValid) {
      value.gradient.angleDeg = base.gradient.angleDeg;
    }
    return applyFormValue(base, value);
  }
}

/** Edit form values of text props. */
function toFormValue(props: TextProps): TextEditFormValue {
  const styles: FontStyle[] = [];
  if (props.bold) {
    styles.push('bold');
  }
  if (props.italic) {
    styles.push('italic');
  }
  return {
    text: props.text,
    fontFamily: props.fontFamily,
    fontSizePt: props.fontSizePt,
    ...toElementFillFormValue(props),
    styles,
    align: props.align,
  };
}

/** `base` with the edit form values (all other props unchanged). */
function applyFormValue(base: TextProps, value: TextEditFormValue): TextProps {
  return {
    ...base,
    text: value.text,
    fontFamily: value.fontFamily,
    fontSizePt: value.fontSizePt,
    fillType: value.fillType,
    color: value.color,
    gradient: value.gradient,
    imageFill: { ...base.imageFill, ...value.imageFill },
    bold: value.styles.includes('bold'),
    italic: value.styles.includes('italic'),
    align: value.align,
    backdropBlurMm: value.backdropBlurMm,
  };
}
