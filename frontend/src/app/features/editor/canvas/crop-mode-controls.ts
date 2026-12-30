import { Component, ElementRef, input, output, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule, MatSliderThumb } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CROP_MAX_FINE_ROTATION_DEG, CROP_MAX_ZOOM, CROP_MIN_ZOOM, MirrorAxis } from './crop-mode';

/** Step of the zoom slider. */
const ZOOM_SLIDER_STEP = 0.01;
/** Step of the rotation slider and the degree field. */
const ROTATION_STEP_DEG = 0.1;
/** A dragged rotation slider snaps to 0° up to this angle (not with Alt/Option held). */
const ROTATION_SNAP_DEG = 0.5;
const ALT_KEY = 'Alt';

/**
 * Panel of the canvas crop mode (presentational): zoom slider, rotation slider with degree field and
 * the buttons to turn, mirror and reset the photo.
 *
 * - The zoom is the crop zoom of `CropModeState` (1 = largest crop that fills the frame).
 * - The rotation is the angle relative to the current quarter turn (`CropModeState.rotationDeg`).
 *
 * The `...Input` outputs follow a slider thumb while it moves; the `...Commit` outputs come when the
 * thumb is released (or after a keyboard change). While the pointer drags the rotation thumb, angles
 * near 0° snap to 0° (not with Alt/Option held). The degree field never snaps and emits
 * `rotationInput` and `rotationCommit` together.
 */
@Component({
  selector: 'app-crop-mode-controls',
  imports: [MatButtonModule, MatIconModule, MatSliderModule, MatTooltipModule],
  host: {
    '(window:keydown)': 'onAltKey($event, true)',
    '(window:keyup)': 'onAltKey($event, false)',
    '(window:pointerup)': 'endRotationDrag()',
    '(window:pointercancel)': 'endRotationDrag()',
    '(window:blur)': 'endRotationDrag()',
  },
  template: `
    <mat-slider
      class="zoom"
      [min]="minZoom"
      [max]="maxZoom"
      [step]="zoomStep"
      i18n-aria-label="@@editor.crop.zoom"
      aria-label="Image zoom"
    >
      <input
        matSliderThumb
        [value]="zoom()"
        (input)="zoomInput.emit(valueOf($event))"
        (change)="zoomCommit.emit()"
      />
    </mat-slider>
    <div class="rotation-row">
      <mat-slider class="rotation" [min]="-maxDeg" [max]="maxDeg" [step]="rotationStep">
        <input
          matSliderThumb
          #rotationThumb="matSliderThumb"
          i18n-aria-label="@@editor.crop.rotation"
          aria-label="Image rotation"
          [value]="rotationDeg()"
          (pointerdown)="startRotationDrag($event)"
          (pointermove)="altHeld = $event.altKey"
          (input)="onRotationSlider($event)"
          (change)="onRotationSliderChange()"
        />
      </mat-slider>
      <label class="degrees">
        <input
          #degrees
          type="number"
          [min]="-maxDeg"
          [max]="maxDeg"
          [step]="rotationStep"
          i18n-aria-label="@@editor.crop.rotationDegrees"
          aria-label="Image rotation in degrees"
          [value]="formatDeg(rotationDeg())"
          (change)="onDegreesChange()"
        />°
      </label>
    </div>
    <div class="buttons">
      <button
        matIconButton
        type="button"
        (click)="turn.emit(-1)"
        i18n-aria-label="@@editor.crop.turnLeft"
        aria-label="Rotate 90° left"
        i18n-matTooltip="@@editor.crop.turnLeft"
        matTooltip="Rotate 90° left"
      >
        <mat-icon>rotate_left</mat-icon>
      </button>
      <button
        matIconButton
        type="button"
        (click)="turn.emit(1)"
        i18n-aria-label="@@editor.crop.turnRight"
        aria-label="Rotate 90° right"
        i18n-matTooltip="@@editor.crop.turnRight"
        matTooltip="Rotate 90° right"
      >
        <mat-icon>rotate_right</mat-icon>
      </button>
      <button
        matIconButton
        type="button"
        (click)="mirror.emit('horizontal')"
        i18n-aria-label="@@editor.crop.mirrorHorizontal"
        aria-label="Mirror horizontally"
        i18n-matTooltip="@@editor.crop.mirrorHorizontal"
        matTooltip="Mirror horizontally"
      >
        <mat-icon>flip</mat-icon>
      </button>
      <button
        matIconButton
        type="button"
        (click)="mirror.emit('vertical')"
        i18n-aria-label="@@editor.crop.mirrorVertical"
        aria-label="Mirror vertically"
        i18n-matTooltip="@@editor.crop.mirrorVertical"
        matTooltip="Mirror vertically"
      >
        <mat-icon class="vertical">flip</mat-icon>
      </button>
      <button
        matIconButton
        type="button"
        (click)="resetOrientation.emit()"
        i18n-aria-label="@@editor.crop.reset"
        aria-label="Reset rotation and mirror"
        i18n-matTooltip="@@editor.crop.reset"
        matTooltip="Reset rotation and mirror"
      >
        <mat-icon>restart_alt</mat-icon>
      </button>
    </div>
  `,
  styles: `
    /* Semi-transparent background, so the controls stay visible on top of photos. */
    :host {
      display: block;
      box-sizing: border-box;
      width: 204px;
      margin-top: 4px;
      padding: 4px 12px;
      border-radius: var(--mat-sys-corner-medium);
      background-color: color-mix(in srgb, var(--mat-sys-surface-container) 75%, transparent);
      color: var(--mat-sys-on-surface);
      --mat-icon-button-state-layer-size: 36px;
    }

    /* The slider is 48px high: overlap it into a 32px row, also for the pointer (clip-path). */
    mat-slider {
      margin: -8px 0;
      clip-path: inset(8px -12px);
    }

    .zoom {
      display: block;
    }

    .rotation-row,
    .buttons {
      display: flex;
      align-items: center;
    }

    .rotation-row {
      gap: 10px;
    }

    .rotation {
      width: 112px;
    }

    .degrees {
      display: flex;
      font: var(--mat-sys-label-large);
      font-variant-numeric: tabular-nums;
    }

    .degrees input {
      box-sizing: border-box;
      width: 50px;
      padding: 2px 4px;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: var(--mat-sys-corner-extra-small);
      background-color: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      text-align: right;
      appearance: textfield;
    }

    .degrees input::-webkit-inner-spin-button {
      appearance: none;
    }

    .vertical {
      transform: rotate(90deg);
    }
  `,
})
export class CropModeControls {
  /** Current zoom. */
  readonly zoom = input.required<number>();
  /** Current rotation relative to the quarter turn. */
  readonly rotationDeg = input.required<number>();
  /** New zoom while the slider moves. */
  readonly zoomInput = output<number>();
  /** The slider was released: the zoom can be committed. */
  readonly zoomCommit = output<void>();
  /** New rotation while the slider moves (or from the degree field). */
  readonly rotationInput = output<number>();
  /** The slider was released or the field was changed: the rotation can be committed. */
  readonly rotationCommit = output<void>();
  /** Turn by 90°: 1 = clockwise, -1 = counterclockwise. */
  readonly turn = output<1 | -1>();
  readonly mirror = output<MirrorAxis>();
  /** Remove rotation and mirror. */
  readonly resetOrientation = output<void>();

  private readonly rotationThumb = viewChild.required<MatSliderThumb>('rotationThumb');
  private readonly degrees = viewChild.required<ElementRef<HTMLInputElement>>('degrees');

  protected readonly minZoom = CROP_MIN_ZOOM;
  protected readonly maxZoom = CROP_MAX_ZOOM;
  protected readonly zoomStep = ZOOM_SLIDER_STEP;
  protected readonly rotationStep = ROTATION_STEP_DEG;
  protected readonly maxDeg = CROP_MAX_FINE_ROTATION_DEG;
  /** Alt/Option is held (only relevant while the pointer drags the rotation slider). */
  protected altHeld = false;
  /** The pointer drags the rotation slider (snapping is active only then). */
  private dragging = false;
  /** Last angle emitted by the rotation slider in the current gesture. */
  private sliderDeg: number | null = null;

  protected valueOf(event: Event): number {
    return (event.target as HTMLInputElement).valueAsNumber;
  }

  protected formatDeg(deg: number): string {
    return String(roundDeg(deg));
  }

  protected startRotationDrag(event: PointerEvent): void {
    this.dragging = true;
    this.altHeld = event.altKey;
    this.sliderDeg = null;
  }

  protected endRotationDrag(): void {
    if (this.dragging) {
      this.dragging = false;
      this.syncRotationThumb();
    }
  }

  protected onAltKey(event: KeyboardEvent, held: boolean): void {
    if (this.dragging && event.key === ALT_KEY) {
      // Keeps the focus out of the browser menu (Windows, Linux).
      event.preventDefault();
      this.altHeld = held;
    }
  }

  protected onRotationSlider(event: Event): void {
    const deg = roundDeg(this.valueOf(event));
    const snap = this.dragging && !this.altHeld && Math.abs(deg) <= ROTATION_SNAP_DEG;
    this.sliderDeg = snap ? 0 : deg;
    this.rotationInput.emit(this.sliderDeg);
  }

  protected onRotationSliderChange(): void {
    this.rotationCommit.emit();
    this.syncRotationThumb();
  }

  /**
   * Uses a valid value of the degree field, rounded to 0.1°; otherwise the field shows the current
   * angle again. The field is set here: the `[value]` binding does not write an unchanged angle.
   */
  protected onDegreesChange(): void {
    const field = this.degrees().nativeElement;
    const deg = field.valueAsNumber;
    // NaN (empty or not a number) fails the comparison too.
    if (Math.abs(deg) <= CROP_MAX_FINE_ROTATION_DEG) {
      field.value = this.formatDeg(deg);
      this.rotationInput.emit(roundDeg(deg));
      this.rotationCommit.emit();
    } else {
      field.value = this.formatDeg(this.rotationDeg());
    }
  }

  /**
   * After a snapped drag the thumb is beside the angle, and the `[value]` binding does not move it
   * if the angle did not change. Deferred: the slider ignores a new value until the pointer is up.
   */
  private syncRotationThumb(): void {
    setTimeout(() => {
      if (this.sliderDeg !== null) {
        this.rotationThumb().value = this.sliderDeg;
        this.sliderDeg = null;
      }
    });
  }
}

/** An angle with one decimal (the slider step), without float noise and without -0. */
function roundDeg(deg: number): number {
  return Math.round(deg * 10) / 10 + 0;
}
