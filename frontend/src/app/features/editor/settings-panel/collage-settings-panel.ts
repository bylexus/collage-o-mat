import { Component, input, output } from '@angular/core';
import { MatExpansionModule } from '@angular/material/expansion';
import { ArrangementMode, CollageSettings, DisplayUnit } from '../../../core/models/collage';
import { FrameRatio } from '../geometry/frame-ratio';
import { LengthUnit } from '../geometry/length-unit';
import { ArrangementSettingsSection } from './arrangement-settings-section';
import { BackgroundSettingsSection } from './background-settings-section';
import { BorderSettingsSection } from './border-settings-section';
import { FrameRatioSettingsSection } from './frame-ratio-settings-section';
import { PageSettingsSection } from './page-settings-section';
import { ShadowSettingsSection } from './shadow-settings-section';

/**
 * Side panel with the collage settings, grouped in an accordion (presentational). Emits a new
 * settings object on each committed, valid change (`settingsChange`) and while a colour is changed
 * in a picker (`settingsPreview`, not committed); changes do not re-arrange the photos. The
 * arrangement parameters are edited in a dialog ("Re-arrange…", `openArrangement`). Actions on the
 * photos ("Apply to all photos") are separate outputs.
 */
@Component({
  selector: 'app-collage-settings-panel',
  imports: [
    MatExpansionModule,
    ArrangementSettingsSection,
    BackgroundSettingsSection,
    BorderSettingsSection,
    FrameRatioSettingsSection,
    PageSettingsSection,
    ShadowSettingsSection,
  ],
  templateUrl: './collage-settings-panel.html',
  styleUrl: './collage-settings-panel.scss',
})
export class CollageSettingsPanel {
  readonly settings = input.required<CollageSettings>();
  /** Display unit of the lengths with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  readonly photoCount = input<number>(0);
  /** File URL of the bg photo (Background thumbnail); `null` without a bg photo. */
  readonly backgroundImageUrl = input<string | null>(null);
  /** The background photo is being selected ("Select photo" / "Change photo" is active). */
  readonly pickingBackground = input(false);
  /** True if at least one photo has an own border (enables "Apply to all photos"). */
  readonly hasBorderOverrides = input(false);
  /** True if at least one photo has an own shadow (enables the shadow "Apply to all photos"). */
  readonly hasShadowOverrides = input(false);
  /** True if at least one photo has a frame (enables the frame ratio "Apply to all photos"). */
  readonly hasPlacedPhotos = input(false);

  readonly settingsChange = output<CollageSettings>();
  /** "Select photo" / "Change photo" of the background: start or cancel the selection. */
  readonly pickBackground = output<void>();
  /** Settings while a colour is changed in a picker (not committed). */
  readonly settingsPreview = output<CollageSettings>();
  /** "Re-arrange…": open the arrangement settings dialog for this mode. */
  readonly openArrangement = output<ArrangementMode>();
  /** Quick re-roll: re-arrange again with the saved settings. */
  readonly rearrangeAgain = output<void>();
  /** "Apply to all photos" of the default border: remove the own borders of all photos. */
  readonly applyBorderToAll = output<void>();
  /** "Apply to all photos" of the default shadow: remove the own shadows of all photos. */
  readonly applyShadowToAll = output<void>();
  /** "Apply to all photos" of the frame ratio: give the frames of all photos this ratio. */
  readonly applyFrameRatioToAll = output<FrameRatio>();
  /** The user selected another display unit (not an undo step, so not in `settingsChange`). */
  readonly displayUnitChange = output<DisplayUnit>();

  /** Emits the current settings with the changed parts replaced (a new object). */
  protected update(change: Partial<CollageSettings>): void {
    this.settingsChange.emit({ ...this.settings(), ...change });
  }

  /** Emits the current settings with the changed parts replaced, as a preview (not committed). */
  protected preview(change: Partial<CollageSettings>): void {
    this.settingsPreview.emit({ ...this.settings(), ...change });
  }
}
