import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TextFieldModule } from '@angular/cdk/text-field';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { defaultGradient, FillSettings } from '../../../core/models/collage';
import {
  CollageText,
  TEXT_FONT_FAMILIES,
  TextAlign,
  TextFontFamily,
  TextProps,
} from '../../../core/models/text';
import { limitValidators } from '../../../shared/number-limits';
import { BACKDROP_BLUR_LIMITS, BackdropBlurField } from '../fields/backdrop-blur-field';
import { colorOpacityPercent } from '../fields/color-alpha';
import { ColorField } from '../fields/color-field';
import { FillOption, fillOption, FillSelect } from '../fields/fill-select';
import { GradientFields, gradientFormGroup } from '../fields/gradient-fields';
import { NumberField } from '../fields/number-field';
import { OpacityField } from '../fields/opacity-field';
import { syncFromInput } from '../fields/sync-from-input';
import { isFillTransparent, sameFill } from '../fill';
import { LengthUnit } from '../geometry/length-unit';
import { TEXT_LIMITS } from './text-limits';

/** Font styles of the bold/italic toggle group. */
type FontStyle = 'bold' | 'italic';

/** Values of the edit form: text, font, size, fill, style and alignment. */
interface TextEditFormValue extends FillSettings {
  text: string;
  fontFamily: TextFontFamily;
  fontSizePt: number;
  styles: FontStyle[];
  align: TextAlign;
  backdropBlurMm: number;
}

/** Form values shown for one text. */
interface ShownText {
  id: string;
  value: TextEditFormValue;
}

/**
 * Text, font, size, fill (solid colour or gradient), bold/italic, alignment and the blur behind the
 * transparent text (frosted glass; the slider shows only while a colour of the fill or the outline
 * colour is not opaque) of the selected text (presentational).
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
    ColorField,
    FillSelect,
    GradientFields,
    NumberField,
    OpacityField,
    BackdropBlurField,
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
  /** Display unit of the blur with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();

  /** Props while the text is edited (not committed). */
  readonly preview = output<TextProps>();
  readonly propsChange = output<TextProps>();

  protected readonly limits = TEXT_LIMITS;
  protected readonly fontFamilies = TEXT_FONT_FAMILIES;

  private readonly textArea = viewChild.required<ElementRef<HTMLTextAreaElement>>('textArea');

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    text: [''],
    fontFamily: this.fb.control<TextFontFamily>('Inter'),
    fontSizePt: [0, limitValidators(TEXT_LIMITS.fontSizePt)],
    fillType: this.fb.control<FillSettings['fillType']>('color'),
    color: [''],
    gradient: gradientFormGroup(this.fb, defaultGradient()),
    styles: this.fb.control<FontStyle[]>([]),
    align: this.fb.control<TextAlign>('center'),
    backdropBlurMm: [0, limitValidators(BACKDROP_BLUR_LIMITS)],
  });

  /** Current form values as a signal (also after a reset from the input). */
  private readonly formValue = signal<TextEditFormValue>(this.form.getRawValue());
  protected readonly fontFamily = computed(() => this.formValue().fontFamily);

  /** Option of the fill select: the solid colour, or the kind of the gradient. */
  protected readonly selectedFill = computed<FillOption>(() => {
    const { fillType, gradient } = this.formValue();
    return fillOption(fillType, gradient.kind);
  });

  /**
   * True if something shows through the text: a colour of the fill in use (form value, live while
   * a colour or opacity changes) or the drawn outline colour is not opaque. Same test as the glass
   * in `TextView`; the blur slider is shown only then (its value is kept while hidden).
   */
  protected readonly seeThrough = computed(() => {
    const { outline } = this.text().props;
    const outlined = outline.enabled && outline.widthMm > 0;
    return (
      isFillTransparent(this.formValue()) || (outlined && colorOpacityPercent(outline.color) < 100)
    );
  });

  /** Changes only when another text is shown or the shown values change (not on a move). */
  private readonly shownText = computed<ShownText>(
    () => ({ id: this.text().id, value: toFormValue(this.text().props) }),
    { equal: sameShownText },
  );

  constructor() {
    syncFromInput(this.shownText, ({ value }) => {
      // No valueChanges event: a reset is no user edit and must not emit a preview.
      this.form.reset(value, { emitEvent: false });
      this.formValue.set(this.form.getRawValue());
    });
    this.form.valueChanges.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(() => {
      this.formValue.set(this.form.getRawValue());
      const props = this.validProps();
      if (props) {
        this.preview.emit(props);
      }
    });
  }

  /** Focuses the text area and selects its text (after "Add text" or a double-click on the canvas). */
  focusText(): void {
    const textArea = this.textArea().nativeElement;
    textArea.focus();
    textArea.select();
  }

  /** Writes the selected option to the fill type (and gradient kind) controls and commits. */
  protected selectFill(option: FillOption): void {
    const { fillType, gradient } = this.form.controls;
    if (option === 'linear' || option === 'radial') {
      // No event of its own: the preview follows with the fill type, with both values set.
      gradient.controls.kind.setValue(option, { emitEvent: false });
      fillType.setValue('gradient');
    } else {
      fillType.setValue('color');
    }
    this.commit();
  }

  /** Emits the form values as committed props; invalid values show their error instead. */
  protected commit(): void {
    const props = this.validProps();
    if (props) {
      this.propsChange.emit(props);
    } else {
      this.form.markAllAsTouched();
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
    fillType: props.fillType,
    color: props.color,
    gradient: { ...props.gradient },
    styles,
    align: props.align,
    backdropBlurMm: props.backdropBlurMm,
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
    bold: value.styles.includes('bold'),
    italic: value.styles.includes('italic'),
    align: value.align,
    backdropBlurMm: value.backdropBlurMm,
  };
}

/**
 * True for the same text with the same form values. The values without the fill are compared as
 * JSON: both are built by `toFormValue`, so the key order is the same.
 */
function sameShownText(a: ShownText, b: ShownText): boolean {
  return (
    a.id === b.id &&
    sameFill(a.value, b.value) &&
    JSON.stringify(withoutFill(a.value)) === JSON.stringify(withoutFill(b.value))
  );
}

/** The form value with the fill values left out of its JSON. */
function withoutFill(value: TextEditFormValue) {
  return { ...value, fillType: undefined, color: undefined, gradient: undefined };
}
