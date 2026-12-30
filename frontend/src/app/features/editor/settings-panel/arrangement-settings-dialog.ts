import { Component, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidatorFn,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import {
  CENTER_LAYOUTS,
  CenterLayout,
  CollageSettings,
  HEAP_ASPECTS,
  HeapAspect,
  MASONRY_DIRECTIONS,
  MasonryDirection,
} from '../../../core/models/collage';
import { limitValidators } from '../../../shared/validators';
import { gridMiddleCount } from '../arrange/arrange';
import { LengthField } from '../fields/length-field';
import { NumberField } from '../fields/number-field';
import { LengthUnit } from '../geometry/length-unit';
import { SETTINGS_LIMITS } from '../limits';
import { firstValueFrom } from 'rxjs';
import { SpacingFields } from './spacing-fields';

/** Rows and columns (grid), rows per side (center) and the masonry line count: empty (`null`) = computed automatically. */
const gridCountValidators = limitValidators(SETTINGS_LIMITS.gridCount, { optional: true });

/** Photos per center lane: empty (`null`) = distributed automatically. */
const laneCountValidators = limitValidators(SETTINGS_LIMITS.laneCount, { optional: true });

/** Photos on the page in the blocks mode: empty (`null`) = all. */
const photoCountValidators = limitValidators(SETTINGS_LIMITS.photoCount, { optional: true });

/** Top rows, bottom rows and columns per side of the center layout "Grid" (required). */
const lineCountValidators = limitValidators(SETTINGS_LIMITS.gridCount);

/** The arrangement part of the collage settings: the mode and the parameters of all modes. */
type ArrangementSettings = Pick<
  CollageSettings,
  'mode' | 'grid' | 'center' | 'heap' | 'masonry' | 'blocks'
>;

/**
 * Input of the arrangement settings dialog: `mode` is the mode to edit (can differ from the saved
 * mode), `grid`, `center`, `heap`, `masonry` and `blocks` are the saved parameters, `lengthUnit` is
 * the display unit of the gap and margin fields. `hasPlacedPhotos` / `hasUnplacedPhotos`: at least
 * one photo of the collage is on the canvas / is only in the stash.
 */
export type ArrangementSettingsDialogData = ArrangementSettings & {
  readonly lengthUnit: LengthUnit;
  readonly hasPlacedPhotos: boolean;
  readonly hasUnplacedPhotos: boolean;
};

/** Result of the arrangement settings dialog. */
export interface ArrangementSettingsDialogResult {
  /**
   * `mode` and its edited parameters; the parameters of the other modes are the input values.
   * `center.centerPhotoId` is the input value.
   */
  readonly settings: ArrangementSettings;
  /** Arrange also the photos that are only in the stash. For this time only, never saved. */
  readonly includeStash: boolean;
}

/**
 * Parameters of one arrangement mode. Closes with the new settings ("Re-arrange") or `undefined`
 * (Cancel, Esc, backdrop); saves and re-arranges nothing by itself.
 */
@Component({
  selector: 'app-arrangement-settings-dialog',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatSelectModule,
    LengthField,
    NumberField,
    SpacingFields,
  ],
  templateUrl: './arrangement-settings-dialog.html',
  styles: `
    @use '../fields/panel-heading';

    .arrangement-fields {
      display: flex;
      flex-direction: column;
      gap: 12px;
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

    .settings-note {
      margin: 0;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ArrangementSettingsDialog {
  private readonly data = inject<ArrangementSettingsDialogData>(MAT_DIALOG_DATA);
  private readonly ref =
    inject<MatDialogRef<ArrangementSettingsDialog, ArrangementSettingsDialogResult>>(MatDialogRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly mode = this.data.mode;
  protected readonly lengthUnit = this.data.lengthUnit;
  protected readonly limits = SETTINGS_LIMITS;
  protected readonly centerLayouts = CENTER_LAYOUTS;
  protected readonly heapAspects = HEAP_ASPECTS;
  protected readonly masonryDirections = MASONRY_DIRECTIONS;

  protected readonly form = this.fb.group({
    grid: this.fb.group({
      rows: this.autoCountControl(this.data.grid.rows, gridCountValidators),
      cols: this.autoCountControl(this.data.grid.cols, gridCountValidators),
      gapMm: [this.data.grid.gapMm, limitValidators(this.limits.gapMm)],
      marginMm: [this.data.grid.marginMm, limitValidators(this.limits.marginMm)],
      randomOrder: [this.data.grid.randomOrder],
    }),
    center: this.fb.group({
      layout: this.fb.control<CenterLayout>(this.data.center.layout),
      topLines: [this.data.center.topLines, lineCountValidators],
      middleRows: this.autoCountControl(this.data.center.middleRows, gridCountValidators),
      middleLines: [this.data.center.middleLines, lineCountValidators],
      bottomLines: [this.data.center.bottomLines, lineCountValidators],
      sizePercent: [this.data.center.sizePercent, limitValidators(this.limits.sizePercent)],
      gapMm: [this.data.center.gapMm, limitValidators(this.limits.gapMm)],
      marginMm: [this.data.center.marginMm, limitValidators(this.limits.marginMm)],
      topCount: this.autoCountControl(this.data.center.topCount, laneCountValidators),
      middleCount: this.autoCountControl(this.data.center.middleCount, laneCountValidators),
      bottomCount: this.autoCountControl(this.data.center.bottomCount, laneCountValidators),
      randomOrder: [this.data.center.randomOrder],
    }),
    heap: this.fb.group({
      aspect: this.fb.control<HeapAspect>(this.data.heap.aspect),
      coveragePercent: [
        this.data.heap.coveragePercent,
        limitValidators(this.limits.coveragePercent),
      ],
      sizeVariationPercent: [
        this.data.heap.sizeVariationPercent,
        limitValidators(this.limits.sizeVariationPercent),
      ],
      maxRotationDeg: [this.data.heap.maxRotationDeg, limitValidators(this.limits.maxRotationDeg)],
      marginMm: [this.data.heap.marginMm, limitValidators(this.limits.marginMm)],
    }),
    masonry: this.fb.group({
      direction: this.fb.control<MasonryDirection>(this.data.masonry.direction),
      count: this.autoCountControl(this.data.masonry.count, gridCountValidators),
      gapMm: [this.data.masonry.gapMm, limitValidators(this.limits.gapMm)],
      marginMm: [this.data.masonry.marginMm, limitValidators(this.limits.marginMm)],
      randomOrder: [this.data.masonry.randomOrder],
    }),
    blocks: this.fb.group({
      count: this.autoCountControl(this.data.blocks.count, photoCountValidators),
      gapMm: [this.data.blocks.gapMm, limitValidators(this.limits.gapMm)],
      marginMm: [this.data.blocks.marginMm, limitValidators(this.limits.marginMm)],
      randomOrder: [this.data.blocks.randomOrder],
    }),
  });

  /**
   * "All photos from stash", off at each opening. Not part of `form`: it is no setting. An empty
   * canvas always uses the stash (checked and locked); locked too if all photos are on the canvas.
   */
  protected readonly includeStash = this.fb.control({
    value: !this.data.hasPlacedPhotos,
    disabled: !this.data.hasPlacedPhotos || !this.data.hasUnplacedPhotos,
  });

  /**
   * Shown instead of the user's own middle photo count while it is calculated (never saved; `null` =
   * the rows or columns are invalid).
   */
  protected readonly calculatedMiddleCount = this.fb.control<number | null>({
    value: null,
    disabled: true,
  });

  /** Center layout shown in the select (the hints and the row and column fields follow it). */
  protected readonly centerLayout = toSignal(
    this.form.controls.center.controls.layout.valueChanges,
    { initialValue: this.form.controls.center.controls.layout.value },
  );

  /** Masonry direction shown in the select (the count label follows it: "Rows" / "Columns"). */
  protected readonly masonryDirection = toSignal(
    this.form.controls.masonry.controls.direction.valueChanges,
    { initialValue: this.form.controls.masonry.controls.direction.value },
  );

  constructor() {
    this.syncCenterFields();
    this.form.controls.center.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.syncCenterFields());
  }

  /** The parameters of the edited mode are invalid (Re-arrange is disabled). */
  protected parametersInvalid(): boolean {
    return this.form.controls[this.mode].invalid;
  }

  protected submit(): void {
    const parameters = this.form.controls[this.mode];
    if (parameters.invalid) {
      parameters.markAllAsTouched();
      return;
    }
    const { grid, center, heap, masonry, blocks } = this.data;
    this.ref.close({
      settings: {
        mode: this.mode,
        grid: this.mode === 'grid' ? this.form.controls.grid.getRawValue() : grid,
        // centerPhotoId is not edited here; keep it.
        center:
          this.mode === 'center'
            ? { ...center, ...this.form.controls.center.getRawValue() }
            : center,
        heap: this.mode === 'heap' ? this.form.controls.heap.getRawValue() : heap,
        masonry: this.mode === 'masonry' ? this.form.controls.masonry.getRawValue() : masonry,
        blocks: this.mode === 'blocks' ? this.form.controls.blocks.getRawValue() : blocks,
      },
      includeStash: this.includeStash.value,
    });
  }

  /** The middle photo count is calculated from the rows and columns per side (layout "Grid"). */
  protected middleCountIsCalculated(): boolean {
    return gridMiddleCount(this.form.controls.center.getRawValue()) !== null;
  }

  /**
   * Updates the center fields that depend on other center fields: the row and column fields are active
   * only for the layout "Grid", the user's own middle photo count only if it is not calculated.
   */
  private syncCenterFields(): void {
    const controls = this.form.controls.center.controls;
    const saved = this.data.center;
    const isGrid = controls.layout.value === 'grid';
    this.setActive(controls.topLines, isGrid, saved.topLines);
    this.setActive(controls.bottomLines, isGrid, saved.bottomLines);
    this.setActive(controls.middleRows, isGrid, saved.middleRows);
    this.setActive(controls.middleLines, isGrid, saved.middleLines);
    this.setActive(controls.middleCount, !this.middleCountIsCalculated(), saved.middleCount);

    const { middleRows, middleLines } = controls;
    this.calculatedMiddleCount.setValue(
      middleRows.valid && middleLines.valid
        ? gridMiddleCount(this.form.controls.center.getRawValue())
        : null,
    );
  }

  /**
   * Enables or disables a field that is hidden while it is not active. A field that is not active
   * keeps its value, but an invalid value goes back to the saved value, so it is not saved and does
   * not block the submit.
   */
  private setActive<T>(control: FormControl<T>, active: boolean, savedValue: T): void {
    if (active === control.enabled) {
      return;
    }
    if (active) {
      control.enable({ emitEvent: false });
      return;
    }
    if (control.invalid) {
      control.setValue(savedValue, { emitEvent: false });
    }
    control.disable({ emitEvent: false });
  }

  /** Count field where empty (`null`) means "automatic" (blocks mode: "all"). */
  private autoCountControl(
    value: number | null,
    validators: ValidatorFn[],
  ): FormControl<number | null> {
    return this.fb.control<number | null>(value, validators);
  }
}

/**
 * Opens the dialog. Resolves the new settings and the stash option if the user clicks "Re-arrange",
 * else `undefined`.
 */
export function openArrangementSettingsDialog(
  dialog: MatDialog,
  data: ArrangementSettingsDialogData,
): Promise<ArrangementSettingsDialogResult | undefined> {
  const ref = dialog.open<
    ArrangementSettingsDialog,
    ArrangementSettingsDialogData,
    ArrangementSettingsDialogResult
  >(ArrangementSettingsDialog, {
    data,
    width: '400px',
    maxWidth: 'calc(100vw - 32px)',
  });
  return firstValueFrom(ref.afterClosed());
}
