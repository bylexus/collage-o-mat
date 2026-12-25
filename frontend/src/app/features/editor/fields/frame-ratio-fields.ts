import { Component, computed, input, output } from '@angular/core';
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
import { limitValidators } from '../../../shared/number-limits';
import {
  CUSTOM_RATIO_LIMITS,
  defaultFrameRatio,
  FRAME_RATIO_KINDS,
  FrameOrientation,
  FrameRatio,
  FrameRatioKind,
  hasOrientation,
} from '../geometry/frame-ratio';
import { NumberField } from './number-field';

/** Options of the "Ratio" select, in display order (the presets are not translated). */
const RATIO_OPTIONS: readonly { value: FrameRatioKind; label: string }[] = FRAME_RATIO_KINDS.map(
  (kind) => ({ value: kind, label: ratioLabel(kind) }),
);

/** Options of the "Orientation" select, in display order. */
const ORIENTATION_OPTIONS: readonly { value: FrameOrientation; label: string }[] = [
  { value: 'auto', label: $localize`:@@editor.frameRatio.auto:Auto` },
  { value: 'landscape', label: $localize`:@@editor.frameRatio.landscape:Landscape` },
  { value: 'portrait', label: $localize`:@@editor.frameRatio.portrait:Portrait` },
];

/** Form group of the frame ratio fields (see `frameRatioFormGroup`). */
export type FrameRatioFormGroup = FormGroup<{
  kind: FormControl<FrameRatioKind>;
  orientation: FormControl<FrameOrientation>;
  customWidth: FormControl<number>;
  customHeight: FormControl<number>;
}>;

/** A frame ratio form group with the limit validators, filled with `ratio`. */
export function frameRatioFormGroup(
  fb: NonNullableFormBuilder,
  ratio: FrameRatio,
): FrameRatioFormGroup {
  return fb.group({
    kind: [ratio.kind],
    orientation: [ratio.orientation],
    customWidth: [ratio.customWidth, limitValidators(CUSTOM_RATIO_LIMITS)],
    customHeight: [ratio.customHeight, limitValidators(CUSTOM_RATIO_LIMITS)],
  });
}

/**
 * The frame ratio of the form, or `null` if the kind is custom and a custom number is invalid. With
 * an other kind, invalid (hidden) custom numbers are replaced by the default ones.
 */
export function frameRatioFromForm(group: FrameRatioFormGroup): FrameRatio | null {
  const { kind, orientation, customWidth, customHeight } = group.controls;
  if (kind.value === 'custom' && (customWidth.invalid || customHeight.invalid)) {
    return null;
  }
  const fallback = defaultFrameRatio();
  return {
    kind: kind.value,
    orientation: orientation.value,
    customWidth: customWidth.valid ? customWidth.value : fallback.customWidth,
    customHeight: customHeight.valid ? customHeight.value : fallback.customHeight,
  };
}

/**
 * Fields of a frame ratio (presentational): ratio, orientation (only for ratios which have one) and
 * the two numbers of a custom ratio. The owner makes the form group and gets `committed` after each
 * selection and each committed number.
 */
@Component({
  selector: 'app-frame-ratio-fields',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatSelectModule, NumberField],
  template: `
    <mat-form-field subscriptSizing="dynamic">
      <mat-label i18n="@@editor.frameRatio.ratio">Ratio</mat-label>
      <mat-select [formControl]="group().controls.kind" (selectionChange)="committed.emit()">
        @for (option of ratioOptions; track option.value) {
          <mat-option [value]="option.value">{{ option.label }}</mat-option>
        }
      </mat-select>
    </mat-form-field>
    @if (withOrientation()) {
      <mat-form-field subscriptSizing="dynamic">
        <mat-label i18n="@@editor.frameRatio.orientation">Orientation</mat-label>
        <mat-select
          [formControl]="group().controls.orientation"
          (selectionChange)="committed.emit()"
        >
          @for (option of orientationOptions; track option.value) {
            <mat-option [value]="option.value">{{ option.label }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
    }
    @if (kind() === 'custom') {
      <div class="field-row">
        <app-number-field
          [control]="group().controls.customWidth"
          [limits]="limits"
          i18n-label="@@editor.frameRatio.width"
          label="Width"
          (committed)="committed.emit()"
        />
        <app-number-field
          [control]="group().controls.customHeight"
          [limits]="limits"
          i18n-label="@@editor.frameRatio.height"
          label="Height"
          (committed)="committed.emit()"
        />
      </div>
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
  `,
})
export class FrameRatioFields {
  readonly group = input.required<FrameRatioFormGroup>();
  readonly committed = output<void>();

  protected readonly limits = CUSTOM_RATIO_LIMITS;
  protected readonly ratioOptions = RATIO_OPTIONS;
  protected readonly orientationOptions = ORIENTATION_OPTIONS;

  /** Value of the `kind` control (selections and resets); follows a new group instance. */
  protected readonly kind = toSignal(
    toObservable(this.group).pipe(
      switchMap(({ controls: { kind } }) => kind.valueChanges.pipe(startWith(kind.value))),
    ),
    { initialValue: 'original' as FrameRatioKind },
  );
  protected readonly withOrientation = computed(() => hasOrientation(this.kind()));
}

/** Label of a ratio kind in the "Ratio" select. */
function ratioLabel(kind: FrameRatioKind): string {
  switch (kind) {
    case 'original':
      return $localize`:@@editor.frameRatio.original:Original`;
    case 'custom':
      return $localize`:@@editor.frameRatio.custom:Custom`;
    default:
      return kind;
  }
}
