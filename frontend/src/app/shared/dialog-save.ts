import { signal } from '@angular/core';
import type { FormGroup } from '@angular/forms';
import type { MatDialogRef } from '@angular/material/dialog';
import { errorMessage } from './error-message';

/**
 * Save state of a dialog. While `run` works, the dialog cannot be closed and its form (optional) is
 * disabled. Success closes the dialog; an error is shown in the dialog and stays open.
 */
export class DialogSave<R> {
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  /** `afterEnable` runs when the form is enabled again: disables controls that must stay locked. */
  constructor(
    private readonly ref: Pick<MatDialogRef<unknown, R>, 'close' | 'disableClose'>,
    private readonly form?: FormGroup,
    private readonly afterEnable?: () => void,
  ) {}

  /**
   * Runs `action` and closes the dialog with its result. On an error, shows its text (`fallback`:
   * see `errorMessage`).
   */
  async run(action: () => Promise<R>, fallback?: string): Promise<void> {
    this.setSaving(true);
    this.error.set(null);
    try {
      this.ref.close(await action());
    } catch (err) {
      this.error.set(errorMessage(err, fallback));
      this.setSaving(false);
    }
  }

  private setSaving(saving: boolean): void {
    this.saving.set(saving);
    this.ref.disableClose = saving;
    if (saving) {
      this.form?.disable();
    } else {
      this.form?.enable();
      this.afterEnable?.();
    }
  }
}
