// Form validators shared by the features.

import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';

/** Allowed range of a numeric form field; `step` is the increment of the input spinner. */
export interface NumberLimits {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Only whole numbers are valid (error key `integer`). */
  readonly integer?: boolean;
}

/** Fails for a number with decimals; an empty value is valid (use `Validators.required`). */
const integerValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const value: unknown = control.value;
  return typeof value === 'number' && !Number.isInteger(value) ? { integer: true } : null;
};

/**
 * Validators for a numeric field with the given limits. With `optional`, an empty value (`null`)
 * is valid.
 */
export function limitValidators(
  limits: NumberLimits,
  { optional = false }: { optional?: boolean } = {},
): ValidatorFn[] {
  return [
    ...(optional ? [] : [Validators.required]),
    Validators.min(limits.min),
    Validators.max(limits.max),
    ...(limits.integer ? [integerValidator] : []),
  ];
}

/** Password rules (same as the server): min characters (code points), max UTF-8 bytes (bcrypt). */
export const PASSWORD_MIN_CHARS = 8;
export const PASSWORD_MAX_BYTES = 72;
/** Max username length in characters (code points, same as the server). */
export const USERNAME_MAX_CHARS = 64;

/** Password: min characters and max UTF-8 bytes, like the server. An empty value is valid. */
export const passwordRules: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const value = control.value as string;
  if (!value) {
    return null;
  }
  if (Array.from(value).length < PASSWORD_MIN_CHARS) {
    return { tooShort: true };
  }
  if (new TextEncoder().encode(value).length > PASSWORD_MAX_BYTES) {
    return { tooLong: true };
  }
  return null;
};

/**
 * The repeat field must equal the sibling control `passwordControl` of the same form group (both
 * empty is valid). The caller re-checks the repeat field when the password changes.
 */
export function matchesPassword(passwordControl: string): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const password = (control.parent?.get(passwordControl)?.value as string | undefined) ?? '';
    return control.value !== password ? { mismatch: true } : null;
  };
}

/**
 * Text that is trimmed on save: not blank (error key `required`) and at most `maxChars` characters
 * as code points (error key `tooLong`), like the server.
 */
export function requiredText(maxChars: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const value = ((control.value as string | null) ?? '').trim();
    if (!value) {
      return { required: true };
    }
    return Array.from(value).length > maxChars ? { tooLong: true } : null;
  };
}

/** Like `Validators.required`, but a text with only spaces is also missing (error key `required`). */
const notBlank: ValidatorFn = (control: AbstractControl<string>): ValidationErrors | null =>
  control.value.trim() === '' ? { required: true } : null;

/** Validators of the collage name field (create and rename dialog). */
export function collageNameValidators(maxLength: number): ValidatorFn[] {
  return [notBlank, Validators.maxLength(maxLength)];
}

/** Required http or https URL: a rough check, the backend validates the URL fully. */
export const httpUrlRules: ValidatorFn[] = [
  Validators.required,
  Validators.pattern(/^https?:\/\/[^\s/?#]+\S*$/i),
];

/** Validators of a storage limit field (GB, 0 = unlimited). */
export const storageLimitRules: ValidatorFn[] = [Validators.required, Validators.min(0)];
