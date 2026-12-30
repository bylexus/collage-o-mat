// Language and storage limit fields of the user table and dialogs.

import { Language, languageName, SUPPORTED_LANGUAGES } from '../../../core/i18n/languages';
import { FormControl } from '@angular/forms';
import { bytesToGb, gbToBytes } from '../../../shared/storage-size';

/** Options of the language select in the user dialogs: `null` = browser default, then all languages. */
export const LANGUAGE_OPTIONS: readonly (Language | null)[] = [null, ...SUPPORTED_LANGUAGES];

/**
 * Text of a language setting in the user table and dialogs: "Browser default" for `null`, else the
 * language name in that language itself (not translated).
 */
export function userLanguageLabel(language: Language | null): string {
  return language === null
    ? $localize`:@@admin.user.languageDefault:Browser default`
    : languageName(language);
}

/** Form controls of the storage limit in the user dialogs. */
export interface StorageLimitControls {
  /** Checked: the user has no own limit, the server default applies. */
  useDefaultStorage: FormControl<boolean>;
  /** Own limit in GB; disabled while the server default is used. */
  storageLimitGb: FormControl<number>;
}

/** Start values: the own limit, or the server default with the checkbox checked. */
export function storageLimitValues(
  ownBytes: number | null,
  defaultBytes: number,
): { useDefaultStorage: boolean; storageLimitGb: number } {
  return {
    useDefaultStorage: ownBytes === null,
    storageLimitGb: bytesToGb(ownBytes ?? defaultBytes),
  };
}

/**
 * Enables the GB field only if the server default is not used. With the server default, the field
 * shows the default value.
 */
export function applyStorageDefault(controls: StorageLimitControls, defaultBytes: number): void {
  if (controls.useDefaultStorage.value) {
    controls.storageLimitGb.setValue(bytesToGb(defaultBytes), { emitEvent: false });
    controls.storageLimitGb.disable({ emitEvent: false });
  } else {
    controls.storageLimitGb.enable({ emitEvent: false });
  }
}

/** Value of `maxStorageBytes` for the API: `null` = server default, else the own limit in bytes. */
export function storageLimitRequest(
  useDefaultStorage: boolean,
  storageLimitGb: number,
): number | null {
  return useDefaultStorage ? null : gbToBytes(storageLimitGb);
}
