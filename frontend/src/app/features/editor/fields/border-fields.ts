import { Component, computed, input, output, Signal } from '@angular/core';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import type {
  BorderSettings,
  BorderType,
  CornerSizeMode,
  FillType,
  PolaroidFormat,
} from '../../../core/models/collage';
import { limitValidators } from '../../../shared/validators';
import { isFillTransparent } from '../fill';
import { LengthUnit } from '../geometry/length-unit';
import { BackdropBlurField } from './backdrop-blur-field';
import { ColorField } from './color-field';
import { controlValue } from './form-signals';
import { fillOption, FillOption, FillSelect } from './fill-select';
import { GradientFields, GradientFormGroup, gradientFormGroup } from './gradient-fields';
import { LengthField } from './length-field';
import { NumberField } from './number-field';
import { OpacityField } from './opacity-field';
import {
  CORNER_SIZE_MODE_OPTIONS,
  RadiusFields,
  RadiusFormGroup,
  radiusFormGroup,
} from './radius-fields';
import { BACKDROP_BLUR_LIMITS, BORDER_WIDTH_LIMITS, CORNER_SIZE_LIMITS } from '../limits';

/** Options of the "Border type" select, in display order. */
const BORDER_TYPE_OPTIONS: readonly { value: BorderType; label: string }[] = [
  { value: 'none', label: $localize`:@@editor.border.typeNone:None` },
  { value: 'color', label: $localize`:@@editor.border.typeColor:Colour` },
  { value: 'polaroid', label: $localize`:@@editor.border.typePolaroid:Polaroid` },
  { value: 'corners', label: $localize`:@@editor.border.typeCorners:Photo corners` },
];

/** Options of the Polaroid "Format" select, in display order. */
const POLAROID_FORMAT_OPTIONS: readonly { value: PolaroidFormat; label: string }[] = [
  { value: 'p600', label: $localize`:@@editor.border.polaroidP600:Polaroid 600 / i-Type` },
  { value: 'go', label: $localize`:@@editor.border.polaroidGo:Polaroid Go` },
  { value: 'spectra', label: $localize`:@@editor.border.polaroidSpectra:Polaroid Spectra` },
];

/** Controls which the colour border and the Polaroid card have in common. */
interface FillControls {
  fillType: FormControl<FillType>;
  color: FormControl<string>;
  gradient: GradientFormGroup;
  backdropBlurMm: FormControl<number>;
}

/** Size mode and sizes of the corner radius and the photo corners. */
interface SizeControls {
  sizeMode: FormControl<CornerSizeMode>;
  sizeMm: FormControl<number>;
  sizePercent: FormControl<number>;
}

/**
 * Form group of the border fields (see `borderFormGroup`): the type, the radius and one sub-group per
 * type.
 */
type BorderFormGroup = FormGroup<{
  type: FormControl<BorderType>;
  radius: RadiusFormGroup;
  color: FormGroup<{ widthMm: FormControl<number> } & FillControls>;
  polaroid: FormGroup<{ format: FormControl<PolaroidFormat> } & FillControls>;
  corners: FormGroup<{ color: FormControl<string> } & SizeControls>;
}>;

/** A border form group with the limit validators, filled with `border`. */
export function borderFormGroup(
  fb: NonNullableFormBuilder,
  border: BorderSettings,
): BorderFormGroup {
  return fb.group({
    type: [border.type],
    radius: radiusFormGroup(fb, border.radius),
    color: fb.group({
      widthMm: [border.color.widthMm, limitValidators(BORDER_WIDTH_LIMITS)],
      fillType: [border.color.fillType],
      color: [border.color.color],
      gradient: gradientFormGroup(fb, border.color.gradient),
      backdropBlurMm: [border.color.backdropBlurMm, limitValidators(BACKDROP_BLUR_LIMITS)],
    }),
    polaroid: fb.group({
      format: [border.polaroid.format],
      fillType: [border.polaroid.fillType],
      color: [border.polaroid.color],
      gradient: gradientFormGroup(fb, border.polaroid.gradient),
      backdropBlurMm: [border.polaroid.backdropBlurMm, limitValidators(BACKDROP_BLUR_LIMITS)],
    }),
    corners: fb.group({
      color: [border.corners.color],
      sizeMode: [border.corners.sizeMode],
      sizeMm: [border.corners.sizeMm, limitValidators(CORNER_SIZE_LIMITS.sizeMm)],
      sizePercent: [border.corners.sizePercent, limitValidators(CORNER_SIZE_LIMITS.sizePercent)],
    }),
  });
}

/**
 * The border of the form, or `null` if a field in use of the selected type is invalid. The invalid
 * values of hidden fields (other type or size mode, angle without a linear gradient) are taken from
 * `fallback`.
 */
export function borderFromForm(
  group: BorderFormGroup,
  fallback: BorderSettings,
): BorderSettings | null {
  const invalid = fieldsInUse(group).some((control) => control.invalid);
  return invalid ? null : validValue(group, fallback);
}

/** The fields of the selected type that can be invalid (the selects and colours cannot). */
function fieldsInUse(group: BorderFormGroup): FormControl<number>[] {
  const { type, radius, color, polaroid, corners } = group.controls;
  switch (type.value) {
    case 'none':
      return [sizeInUse(radius.controls)];
    case 'color':
      return [
        sizeInUse(radius.controls),
        color.controls.widthMm,
        ...fillFieldsInUse(color.controls),
      ];
    case 'polaroid':
      return [sizeInUse(radius.controls), ...fillFieldsInUse(polaroid.controls)];
    case 'corners':
      return [sizeInUse(corners.controls)];
  }
}

/** The size field of the selected size mode. */
function sizeInUse({ sizeMode, sizeMm, sizePercent }: SizeControls): FormControl<number> {
  return sizeMode.value === 'fixed' ? sizeMm : sizePercent;
}

/** The blur, and the angle of a linear gradient fill. */
function fillFieldsInUse({
  fillType,
  gradient,
  backdropBlurMm,
}: FillControls): FormControl<number>[] {
  const { kind, angleDeg } = gradient.controls;
  const linear = fillType.value === 'gradient' && kind.value === 'linear';
  return linear ? [backdropBlurMm, angleDeg] : [backdropBlurMm];
}

/**
 * The value of a control or group; each invalid value in it is taken from the same place in
 * `fallback`.
 */
function validValue<T>(control: AbstractControl, fallback: T): T {
  if (!(control instanceof FormGroup)) {
    return control.valid ? (control.value as T) : fallback;
  }
  const values = Object.entries(control.controls).map(([key, child]) => [
    key,
    validValue(child, (fallback as Record<string, unknown>)[key]),
  ]);
  return Object.fromEntries(values) as T;
}

/**
 * The border of the form with `color` as the solid colour of the selected type (a colour preview),
 * or `null` if the fields in use of the selected type are invalid.
 */
export function borderWithPreviewColor(
  group: BorderFormGroup,
  fallback: BorderSettings,
  color: string,
): BorderSettings | null {
  const border = borderFromForm(group, fallback);
  if (!border) {
    return null;
  }
  switch (border.type) {
    case 'none':
      return border;
    case 'color':
      return { ...border, color: { ...border.color, color } };
    case 'polaroid':
      return { ...border, polaroid: { ...border.polaroid, color } };
    case 'corners':
      return { ...border, corners: { ...border.corners, color } };
  }
}

/**
 * "Border type" select (None / Colour / Polaroid / Photo corners). Below it, for all types except
 * photo corners, the corner radius: mode select and the radius of that mode (length in the display
 * unit, or % of the shorter frame side). Then only the fields of the selected type: Colour = width
 * (in the display unit, the form in mm); Polaroid = format;
 * both then the fill select (Colour / Linear gradient / Radial gradient) with the colour and its
 * opacity slider, or the gradient fields, and, while the fill in use is transparent, a backdrop
 * blur slider. Photo corners = colour, size mode and the size of that mode (length in the display
 * unit, or % of the shorter frame side). The owner creates the form group (e.g. with
 * `borderFormGroup`); `committed` is emitted when the type or the fill changes or a field is
 * committed, `colorPreview` while a solid colour is changed in the picker or the opacity slider,
 * `previewed` while a gradient colour, its opacity or the blur slider changes.
 */
@Component({
  selector: 'app-border-fields',
  imports: [
    ReactiveFormsModule,
    MatFormFieldModule,
    MatSelectModule,
    BackdropBlurField,
    ColorField,
    FillSelect,
    GradientFields,
    LengthField,
    NumberField,
    OpacityField,
    RadiusFields,
  ],
  template: `
    @let border = group().controls;
    <mat-form-field subscriptSizing="dynamic">
      <mat-label i18n="@@editor.border.type">Border type</mat-label>
      <mat-select [formControl]="border.type" (selectionChange)="committed.emit()">
        @for (option of typeOptions; track option.value) {
          <mat-option [value]="option.value">{{ option.label }}</mat-option>
        }
      </mat-select>
    </mat-form-field>
    @if (type() !== 'corners') {
      <app-radius-fields
        [group]="border.radius"
        [lengthUnit]="lengthUnit()"
        (committed)="committed.emit()"
      />
    }
    @switch (type()) {
      @case ('color') {
        <app-length-field
          [control]="border.color.controls.widthMm"
          [limits]="limits"
          [lengthUnit]="lengthUnit()"
          i18n-label="@@editor.border.width"
          label="Width"
          (committed)="committed.emit()"
        />
      }
      @case ('polaroid') {
        <mat-form-field subscriptSizing="dynamic">
          <mat-label i18n="@@editor.border.polaroidFormat">Format</mat-label>
          <mat-select
            [formControl]="border.polaroid.controls.format"
            (selectionChange)="committed.emit()"
          >
            @for (option of formatOptions; track option.value) {
              <mat-option [value]="option.value">{{ option.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }
      @case ('corners') {
        @let corners = border.corners.controls;
        <div class="field-row">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label i18n="@@editor.border.cornerSizeMode">Size mode</mat-label>
            <mat-select [formControl]="corners.sizeMode" (selectionChange)="committed.emit()">
              @for (option of sizeModeOptions; track option.value) {
                <mat-option [value]="option.value">{{ option.label }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <app-color-field
            class="color-cell"
            [control]="corners.color"
            i18n-label="@@editor.border.cornerColor"
            label="Colour"
            (previewed)="colorPreview.emit($event)"
            (committed)="committed.emit()"
          />
        </div>
        @if (sizeMode() === 'fixed') {
          <app-length-field
            [control]="corners.sizeMm"
            [limits]="cornerLimits.sizeMm"
            [lengthUnit]="lengthUnit()"
            i18n-label="@@editor.border.cornerSize"
            label="Size"
            (committed)="committed.emit()"
          />
        } @else {
          <app-number-field
            [control]="corners.sizePercent"
            [limits]="cornerLimits.sizePercent"
            i18n-label="@@editor.border.cornerSizePercent"
            label="Size (%)"
            (committed)="committed.emit()"
          />
        }
      }
    }
    @if (type() === 'color' || type() === 'polaroid') {
      @let values = type() === 'color' ? border.color.controls : border.polaroid.controls;
      @let state = type() === 'color' ? colorFill() : polaroidFill();
      <app-fill-select
        [value]="state.option"
        i18n-label="@@editor.fill.label"
        label="Fill"
        (selected)="selectFill(values, $event)"
      />
      @if (state.option === 'color') {
        @if (type() === 'color') {
          <app-color-field
            [control]="values.color"
            i18n-label="@@editor.border.color"
            label="Colour"
            (previewed)="colorPreview.emit($event)"
            (committed)="committed.emit()"
          />
        } @else {
          <app-color-field
            [control]="values.color"
            i18n-label="@@editor.border.polaroidColor"
            label="Card colour"
            (previewed)="colorPreview.emit($event)"
            (committed)="committed.emit()"
          />
        }
        <app-opacity-field
          [control]="values.color"
          (previewed)="colorPreview.emit($event)"
          (committed)="committed.emit()"
        />
      } @else {
        <app-gradient-fields
          [group]="values.gradient"
          [withOpacity]="true"
          (previewed)="previewed.emit()"
          (committed)="committed.emit()"
        />
      }
      @if (state.transparent) {
        <app-backdrop-blur-field
          [control]="values.backdropBlurMm"
          [lengthUnit]="lengthUnit()"
          (previewed)="previewed.emit()"
          (committed)="committed.emit()"
        />
      }
    }
  `,
  styleUrl: './panel-section.scss',
  styles: `
    .color-cell {
      align-self: center;
    }
  `,
})
export class BorderFields {
  readonly group = input.required<BorderFormGroup>();
  /** Display unit of the length fields with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  readonly committed = output<void>();
  /** The solid colour of the selected type while it is changed (not committed yet). */
  readonly colorPreview = output<string>();
  /**
   * A value of the selected type changed live in the form (a gradient colour, its opacity or the
   * blur slider; not committed yet). The owner previews the border of the form.
   */
  readonly previewed = output<void>();

  protected readonly limits = BORDER_WIDTH_LIMITS;
  protected readonly typeOptions = BORDER_TYPE_OPTIONS;
  protected readonly formatOptions = POLAROID_FORMAT_OPTIONS;
  protected readonly cornerLimits = CORNER_SIZE_LIMITS;
  protected readonly sizeModeOptions = CORNER_SIZE_MODE_OPTIONS;

  /** Value of the `type` control (see `controlValue`). */
  protected readonly type = controlValue(computed(() => this.group().controls.type));

  /** Fill option and transparency of the colour border and the Polaroid card (see `fillState`). */
  protected readonly colorFill = fillState(computed(() => this.group().controls.color.controls));
  protected readonly polaroidFill = fillState(
    computed(() => this.group().controls.polaroid.controls),
  );

  /** Value of the corners `sizeMode` control. */
  protected readonly sizeMode = controlValue(
    computed(() => this.group().controls.corners.controls.sizeMode),
  );

  /** Writes the selected option to the fill type (and gradient kind) controls and commits. */
  protected selectFill({ fillType, gradient }: FillControls, option: FillOption): void {
    if (option === 'linear' || option === 'radial') {
      gradient.controls.kind.setValue(option);
      fillType.setValue('gradient');
    } else {
      fillType.setValue('color');
    }
    this.committed.emit();
  }
}

/**
 * The option of the fill select and whether the fill in use is transparent (the blur slider is shown
 * only then; the stored blur is kept while hidden). `controlValue` follows every model change
 * (picker, opacity slider, select, reset), also without events. Must be called in an injection
 * context.
 */
function fillState(
  controls: Signal<FillControls>,
): Signal<{ option: FillOption; transparent: boolean }> {
  const fillType = controlValue(computed(() => controls().fillType));
  const color = controlValue(computed(() => controls().color));
  const kind = controlValue(computed(() => controls().gradient.controls.kind));
  const from = controlValue(computed(() => controls().gradient.controls.from));
  const to = controlValue(computed(() => controls().gradient.controls.to));
  return computed(() => ({
    option: fillOption(fillType(), kind()),
    transparent: isFillTransparent({
      fillType: fillType(),
      color: color(),
      // The angle does not change the transparency.
      gradient: { kind: kind(), from: from(), to: to(), angleDeg: 0 },
    }),
  }));
}
