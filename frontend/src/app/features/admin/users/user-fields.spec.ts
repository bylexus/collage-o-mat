import { FormControl } from '@angular/forms';
import {
  applyStorageDefault,
  storageLimitRequest,
  storageLimitValues,
  userLanguageLabel,
} from './user-fields';

const GB = 1_000_000_000;

describe('storageLimitValues', () => {
  it('has the own limit of the user', () => {
    expect(storageLimitValues(1.5 * GB, 5 * GB)).toEqual({
      useDefaultStorage: false,
      storageLimitGb: 1.5,
    });
  });

  it('has the server default without an own limit', () => {
    expect(storageLimitValues(null, 5 * GB)).toEqual({
      useDefaultStorage: true,
      storageLimitGb: 5,
    });
  });

  it('keeps 0 (unlimited) as an own limit', () => {
    expect(storageLimitValues(0, 5 * GB)).toEqual({ useDefaultStorage: false, storageLimitGb: 0 });
  });
});

describe('storageLimitRequest', () => {
  it('is null for the server default, else the bytes', () => {
    expect(storageLimitRequest(true, 3)).toBeNull();
    expect(storageLimitRequest(false, 1.5)).toBe(1.5 * GB);
    expect(storageLimitRequest(false, 0)).toBe(0);
  });
});

describe('applyStorageDefault', () => {
  const controlsOf = (useDefault: boolean, gb: number) => ({
    useDefaultStorage: new FormControl(useDefault, { nonNullable: true }),
    storageLimitGb: new FormControl(gb, { nonNullable: true }),
  });

  it('shows the server default in a disabled field', () => {
    const controls = controlsOf(true, 3);

    applyStorageDefault(controls, 5 * GB);

    expect(controls.storageLimitGb.value).toBe(5);
    expect(controls.storageLimitGb.disabled).toBe(true);
  });

  it('enables the field for an own limit and keeps its value', () => {
    const controls = controlsOf(false, 3);
    controls.storageLimitGb.disable();

    applyStorageDefault(controls, 5 * GB);

    expect(controls.storageLimitGb.value).toBe(3);
    expect(controls.storageLimitGb.enabled).toBe(true);
  });
});

describe('userLanguageLabel', () => {
  it('has an own text for the browser default', () => {
    expect(userLanguageLabel('de')).toBe('Deutsch');
    expect(userLanguageLabel(null)).not.toBe('');
    expect(['Deutsch', 'English']).not.toContain(userLanguageLabel(null));
  });
});
