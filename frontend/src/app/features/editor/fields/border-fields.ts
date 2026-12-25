import { Component, computed, input, output, Signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { startWith, switchMap } from 'rxjs';
import type {
  BorderSettings,
  BorderType,
  ColorBorderSettings,
  CornerSizeMode,
  CornersBorderSettings,
  FillType,
  PolaroidBorderSettings,
  PolaroidFormat,
  RadiusSettings,
} from '../../../core/models/collage';
import { limitValidators, NumberLimits } from '../../../shared/number-limits';
import { isFillTransparent } from '../fill';
import { LengthUnit } from '../geometry/length-unit';
import { BACKDROP_BLUR_LIMITS, BackdropBlurField } from './backdrop-blur-field';
import { ColorField } from './color-field';
import { controlValue } from './control-value';
import { fillOption, FillOption, FillSelect } from './fill-select';
import { GradientFields, GradientFormGroup, gradientFormGroup } from './gradient-fields';
import { LengthField } from './length-field';
import { NumberField } from './number-field';
import { OpacityField } from './opacity-field';

/** Allowed width in mm of the `color` border type (collage default border and per-photo border). */
export const BORDER_WIDTH_LIMITS = { min: 0, max: 20, step: 0.5 } as const satisfies NumberLimits;

/** Allowed leg length of the photo corners: in mm (mode `fixed`) and in % (mode `relative`). */
export const CORNER_SIZE_LIMITS = {
  sizeMm: { min: 2, max: 40, step: 0.5 },
  sizePercent: { min: 5, max: 40, step: 1 },
} as const satisfies Record<string, NumberLimits>;

/**
 * Allowed corner radius of photo and border (not with photo corners): in mm (mode `fixed`) and in %
 * of the shorter frame side (mode `relative`; 50 % gives a circle or a pill shape).
 */
export const RADIUS_LIMITS = {
  sizeMm: { min: 0, max: 100, step: 0.5 },
  sizePercent: { min: 0, max: 50, step: 1 },
} as const satisfies Record<string, NumberLimits>;

/** Options of the "Border type" select, in display order. */
const BORDER_TYPE_OPTIONS: readonly { value: BorderType; label: string }[] = [
  { value: 'none', label: $localize`:@@editor.border.typeNone:None` },
  { value: 'color', label: $localize`:@@editor.border.typeColor:Colour` },
  { value: 'polaroid', label: $localize`:@@editor.border.typePolaroid:Polaroid` },
  { value: 'corners', label: $localize`:@@editor.border.typeCorners:Photo corners` },
];

/** Options of the "Corner radius" and the photo corners "Size mode" select, in display order. */
const CORNER_SIZE_MODE_OPTIONS: readonly { value: CornerSizeMode; label: string }[] = [
  { value: 'fixed', label: $localize`:@@editor.border.cornerSizeFixed:Fixed` },
  { value: 'relative', label: $localize`:@@editor.border.cornerSizeRelative:Relative to frame` },
];

/** Options of the Polaroid "Format" select, in display order. */
const POLAROID_FORMAT_OPTIONS: readonly { value: PolaroidFormat; label: string }[] = [
  { value: 'p600', label: $localize`:@@editor.border.polaroidP600:Polaroid 600 / i-Type` },
  { value: 'go', label: $localize`:@@editor.border.polaroidGo:Polaroid Go` },
  { value: 'spectra', label: $localize`:@@editor.border.polaroidSpectra:Polaroid Spectra` },
];

/** Values of the border form: the same shape as `BorderSettings`. */
export type BorderFormValue = BorderSettings;

/** Controls which the colour border and the Polaroid card have in common. */
interface FillControls {
  fillType: FormControl<FillType>;
  color: FormControl<string>;
  gradient: GradientFormGroup;
  backdropBlurMm: FormControl<number>;
}

/**
 * Form group of the border fields (see `borderFormGroup`): the type, the radius and one sub-group per
 * type.
 */
export type BorderFormGroup = FormGroup<{
  type: FormControl<BorderType>;
  radius: FormGroup<{
    sizeMode: FormControl<CornerSizeMode>;
    sizeMm: FormControl<number>;
    sizePercent: FormControl<number>;
  }>;
  color: FormGroup<{ widthMm: FormControl<number> } & FillControls>;
  polaroid: FormGroup<{ format: FormControl<PolaroidFormat> } & FillControls>;
  corners: FormGroup<{
    color: FormControl<string>;
    sizeMode: FormControl<CornerSizeMode>;
    sizeMm: FormControl<number>;
    sizePercent: FormControl<number>;
  }>;
}>;

/** A border form group with the limit validators, filled with `border`. */
export function borderFormGroup(
  fb: NonNullableFormBuilder,
  border: BorderSettings,
): BorderFormGroup {
  const value = toBorderFormValue(border);
  return fb.group({
    type: [value.type],
    radius: fb.group({
      sizeMode: [value.radius.sizeMode],
      sizeMm: [value.radius.sizeMm, limitValidators(RADIUS_LIMITS.sizeMm)],
      sizePercent: [value.radius.sizePercent, limitValidators(RADIUS_LIMITS.sizePercent)],
    }),
    color: fb.group({
      widthMm: [value.color.widthMm, limitValidators(BORDER_WIDTH_LIMITS)],
      fillType: [value.color.fillType],
      color: [value.color.color],
      gradient: gradientFormGroup(fb, value.color.gradient),
      backdropBlurMm: [value.color.backdropBlurMm, limitValidators(BACKDROP_BLUR_LIMITS)],
    }),
    polaroid: fb.group({
      format: [value.polaroid.format],
      fillType: [value.polaroid.fillType],
      color: [value.polaroid.color],
      gradient: gradientFormGroup(fb, value.polaroid.gradient),
      backdropBlurMm: [value.polaroid.backdropBlurMm, limitValidators(BACKDROP_BLUR_LIMITS)],
    }),
    corners: fb.group({
      color: [value.corners.color],
      sizeMode: [value.corners.sizeMode],
      sizeMm: [value.corners.sizeMm, limitValidators(CORNER_SIZE_LIMITS.sizeMm)],
      sizePercent: [value.corners.sizePercent, limitValidators(CORNER_SIZE_LIMITS.sizePercent)],
    }),
  });
}

/** Form values of a border. */
export function toBorderFormValue(border: BorderSettings): BorderFormValue {
  return {
    type: border.type,
    radius: { ...border.radius },
    color: { ...border.color },
    polaroid: { ...border.polaroid },
    corners: { ...border.corners },
  };
}

/**
 * The border of the form, or `null` if the fields in use of the selected type are invalid. The
 * invalid values of an other type (e.g. edited and then the type changed) are taken from `fallback`,
 * value by value.
 * Radius (all types except photo corners): only the size field of the selected radius mode counts; an
 * invalid hidden radius value (other mode, or type photo corners) is taken from `fallback`.
 * Colour border and Polaroid card: the gradient angle counts only with a linear gradient fill; else
 * an invalid angle is hidden and is taken from `fallback`.
 * Photo corners: only the size field of the selected size mode counts; an invalid hidden size field
 * is taken from `fallback` (value by value).
 */
export function borderFromForm(
  group: BorderFormGroup,
  fallback: BorderSettings,
): BorderSettings | null {
  const { type, radius, color, polaroid, corners } = group.controls;
  if (type.value !== 'corners') {
    const size = radius.controls.sizeMode.value === 'fixed' ? 'sizeMm' : 'sizePercent';
    if (radius.controls[size].invalid) {
      return null;
    }
  }
  if (type.value === 'corners') {
    const size = corners.controls.sizeMode.value === 'fixed' ? 'sizeMm' : 'sizePercent';
    if (corners.controls.color.invalid || corners.controls[size].invalid) {
      return null;
    }
  } else if (type.value === 'color') {
    if (color.controls.widthMm.invalid || isFillInvalid(color.controls)) {
      return null;
    }
  } else if (type.value === 'polaroid') {
    if (polaroid.controls.format.invalid || isFillInvalid(polaroid.controls)) {
      return null;
    }
  }
  return {
    type: type.value,
    radius: radiusFromForm(group, fallback.radius),
    color: colorFromForm(group, fallback.color),
    polaroid: polaroidFromForm(group, fallback.polaroid),
    corners: cornersFromForm(group, fallback.corners),
  };
}

/** True if a fill or blur field in use is invalid (see `borderFromForm`). */
function isFillInvalid({ fillType, color, gradient, backdropBlurMm }: FillControls): boolean {
  const { kind, from, to, angleDeg } = gradient.controls;
  const linear = fillType.value === 'gradient' && kind.value === 'linear';
  return (
    fillType.invalid ||
    color.invalid ||
    backdropBlurMm.invalid ||
    kind.invalid ||
    from.invalid ||
    to.invalid ||
    (linear && angleDeg.invalid)
  );
}

/** The radius values of the form; each invalid value is taken from `fallback`. */
function radiusFromForm(group: BorderFormGroup, fallback: RadiusSettings): RadiusSettings {
  const { sizeMode, sizeMm, sizePercent } = group.controls.radius.controls;
  return {
    sizeMode: sizeMode.valid ? sizeMode.value : fallback.sizeMode,
    sizeMm: sizeMm.valid ? sizeMm.value : fallback.sizeMm,
    sizePercent: sizePercent.valid ? sizePercent.value : fallback.sizePercent,
  };
}

/** The colour border values of the form; each invalid value is taken from `fallback`. */
function colorFromForm(group: BorderFormGroup, fallback: ColorBorderSettings): ColorBorderSettings {
  const { widthMm, ...fill } = group.controls.color.controls;
  return {
    widthMm: widthMm.valid ? widthMm.value : fallback.widthMm,
    ...fillFromForm(fill, fallback),
  };
}

/** The Polaroid values of the form; each invalid value is taken from `fallback`. */
function polaroidFromForm(
  group: BorderFormGroup,
  fallback: PolaroidBorderSettings,
): PolaroidBorderSettings {
  const { format, ...fill } = group.controls.polaroid.controls;
  return {
    format: format.valid ? format.value : fallback.format,
    ...fillFromForm(fill, fallback),
  };
}

/** The fill and blur values of the form; each invalid value is taken from `fallback`. */
function fillFromForm(
  { fillType, color, gradient, backdropBlurMm }: FillControls,
  fallback: ColorBorderSettings | PolaroidBorderSettings,
): Pick<ColorBorderSettings, keyof FillControls> {
  const { kind, from, to, angleDeg } = gradient.controls;
  return {
    fillType: fillType.valid ? fillType.value : fallback.fillType,
    color: color.valid ? color.value : fallback.color,
    gradient: {
      kind: kind.valid ? kind.value : fallback.gradient.kind,
      from: from.valid ? from.value : fallback.gradient.from,
      to: to.valid ? to.value : fallback.gradient.to,
      angleDeg: angleDeg.valid ? angleDeg.value : fallback.gradient.angleDeg,
    },
    backdropBlurMm: backdropBlurMm.valid ? backdropBlurMm.value : fallback.backdropBlurMm,
  };
}

/** The corner values of the form; each invalid value is taken from `fallback`. */
function cornersFromForm(
  group: BorderFormGroup,
  fallback: CornersBorderSettings,
): CornersBorderSettings {
  const { color, sizeMode, sizeMm, sizePercent } = group.controls.corners.controls;
  return {
    color: color.valid ? color.value : fallback.color,
    sizeMode: sizeMode.valid ? sizeMode.value : fallback.sizeMode,
    sizeMm: sizeMm.valid ? sizeMm.value : fallback.sizeMm,
    sizePercent: sizePercent.valid ? sizePercent.value : fallback.sizePercent,
  };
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
 *
 * The fields follow the `valueChanges` of the `type` and the corners `sizeMode` control. An owner
 * that resets the group with `emitEvent: false` must then emit them for these controls.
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
      @let radius = border.radius.controls;
      <div class="field-row">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label i18n="@@editor.border.radiusMode">Corner radius</mat-label>
          <mat-select [formControl]="radius.sizeMode" (selectionChange)="committed.emit()">
            @for (option of sizeModeOptions; track option.value) {
              <mat-option [value]="option.value">{{ option.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (radiusMode() === 'fixed') {
          <app-length-field
            [control]="radius.sizeMm"
            [limits]="radiusLimits.sizeMm"
            [lengthUnit]="lengthUnit()"
            i18n-label="@@editor.border.radius"
            label="Radius"
            (committed)="committed.emit()"
          />
        } @else {
          <app-number-field
            [control]="radius.sizePercent"
            [limits]="radiusLimits.sizePercent"
            i18n-label="@@editor.border.radiusPercent"
            label="Radius (%)"
            (committed)="committed.emit()"
          />
        }
      </div>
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
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    mat-form-field {
      width: 100%;
    }

    .field-row {
      display: flex;
      align-items: flex-start;
      gap: 12px;

      > * {
        flex: 1;
        min-width: 0;
      }
    }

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
  protected readonly radiusLimits = RADIUS_LIMITS;
  protected readonly typeOptions = BORDER_TYPE_OPTIONS;
  protected readonly formatOptions = POLAROID_FORMAT_OPTIONS;
  protected readonly cornerLimits = CORNER_SIZE_LIMITS;
  protected readonly sizeModeOptions = CORNER_SIZE_MODE_OPTIONS;

  /** Value of the `type` control; follows a new group instance. */
  protected readonly type = toSignal(
    toObservable(this.group).pipe(
      switchMap(({ controls: { type } }) => type.valueChanges.pipe(startWith(type.value))),
    ),
    { initialValue: 'none' as BorderType },
  );

  /** Value of the radius `sizeMode` control (see `controlValue`: also follows without events). */
  protected readonly radiusMode = controlValue(
    computed(() => this.group().controls.radius.controls.sizeMode),
  );

  /** Fill option and transparency of the colour border and the Polaroid card (see `fillState`). */
  protected readonly colorFill = fillState(computed(() => this.group().controls.color.controls));
  protected readonly polaroidFill = fillState(
    computed(() => this.group().controls.polaroid.controls),
  );

  /** Value of the corners `sizeMode` control; follows a new group instance. */
  protected readonly sizeMode = toSignal(
    toObservable(this.group).pipe(
      switchMap(({ controls: { corners } }) => {
        const { sizeMode } = corners.controls;
        return sizeMode.valueChanges.pipe(startWith(sizeMode.value));
      }),
    ),
    { initialValue: 'relative' as CornerSizeMode },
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
