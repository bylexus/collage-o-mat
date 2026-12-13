import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormGroupDirective,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatDialog } from '@angular/material/dialog';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { PasskeyApi } from '../../core/api/passkey.api';
import { ProfileApi } from '../../core/api/profile.api';
import { AuthService } from '../../core/auth.service';
import {
  Language,
  languageName,
  resolveLanguage,
  SUPPORTED_LANGUAGES,
} from '../../core/i18n/languages';
import { Passkey } from '../../core/models/passkey';
import { StorageUsage, User } from '../../core/models/user';
import {
  createPasskeyCredential,
  isAlreadyRegisteredError,
  isWebAuthnSupported,
} from '../../core/webauthn';
import { ConfirmService } from '../../shared/confirm-dialog/confirm.service';
import { errorMessage } from '../../shared/error-message';
import { NotificationService } from '../../shared/notification.service';
import { formatGb } from '../../shared/storage-size';
import { UserAvatar } from '../../shared/user-avatar';
import { PasskeyNameDialog } from './passkey-name-dialog';
import {
  matchesPassword,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_CHARS,
  passwordRules,
} from '../../shared/password-validators';
import { PasskeyOnlyDialog, PasskeyOnlyDialogData } from './passkey-only-dialog';

/** Image types the server accepts as avatar. */
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Max avatar file size (same as the server limit). */
const AVATAR_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Profile page of the logged-in user: info, storage usage, avatar, language, passkeys and password
 * change. The desktop app shows no passkeys and no password change.
 */
@Component({
  selector: 'app-profile-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatListModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    UserAvatar,
  ],
  templateUrl: './profile.page.html',
  styleUrl: './profile.page.scss',
})
export class ProfilePage {
  private readonly api = inject(ProfileApi);
  private readonly passkeyApi = inject(PasskeyApi);
  private readonly notification = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);
  private readonly dialog = inject(MatDialog);
  protected readonly auth = inject(AuthService);

  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');
  /** Form of the password change card (not rendered in the passkey-only mode). */
  private readonly passwordForm = viewChild(FormGroupDirective);

  protected readonly minChars = PASSWORD_MIN_CHARS;
  protected readonly maxBytes = PASSWORD_MAX_BYTES;
  protected readonly avatarBusy = signal(false);
  protected readonly passwordBusy = signal(false);
  protected readonly languageBusy = signal(false);
  protected readonly languages = SUPPORTED_LANGUAGES;
  protected readonly languageName = languageName;
  /** Name of the language the browser preference gives (shown in the "Browser default" option). */
  protected readonly browserLanguageName = languageName(resolveLanguage(null));
  /** Selected language setting (`null` = browser default); set back to the old value on error. */
  protected readonly language = linkedSignal<Language | null>(
    () => this.auth.currentUser()?.language ?? null,
  );
  /** True if the browser supports passkeys (else the card shows a hint instead of "Add passkey"). */
  protected readonly passkeysSupported = isWebAuthnSupported();
  /** Own passkeys; `null` while loading or if they could not be loaded (see `passkeysError`). */
  protected readonly passkeys = signal<Passkey[] | null>(null);
  protected readonly passkeysError = signal(false);
  /** True while a passkey is added or deleted. */
  protected readonly passkeyBusy = signal(false);
  /** Tooltip of the disabled delete button of the last passkey in the passkey-only mode. */
  protected readonly lastLockedTooltip = $localize`:@@profile.passkeys.lastLocked:You cannot delete your last passkey while the password sign-in is off.`;
  /** Own storage usage; `null` while loading or if it could not be loaded (then not shown). */
  private readonly storage = signal<StorageUsage | null>(null);

  /** "1.23 GB of 2 GB used" or "1.23 GB used (no limit)"; `null` = show nothing. */
  protected readonly storageText = computed(() => {
    const storage = this.storage();
    if (!storage) {
      return null;
    }
    const used = formatGb(storage.usedBytes);
    if (storage.limitBytes <= 0) {
      return $localize`:@@profile.storage.unlimited:${used}:used: used (no limit)`;
    }
    const limit = formatGb(storage.limitBytes);
    return $localize`:@@profile.storage.used:${used}:used: of ${limit}:limit: used`;
  });

  protected readonly form = inject(NonNullableFormBuilder).group({
    currentPassword: ['', Validators.required],
    newPassword: ['', [Validators.required, passwordRules]],
    repeatPassword: ['', [Validators.required, matchesPassword('newPassword')]],
  });

  constructor() {
    void this.loadStorage();
    // The desktop app has no passkeys (the server does not register the passkey routes).
    if (!this.auth.isDesktop()) {
      void this.loadPasskeys();
    }
    // The repeat check depends on the new password: check it again when the new password changes.
    this.form.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.form.controls.repeatPassword.updateValueAndValidity());
  }

  /** Loads the storage usage; an error only hides the text (it is not important enough). */
  private async loadStorage(): Promise<void> {
    try {
      this.storage.set(await firstValueFrom(this.api.storage()));
    } catch {
      this.storage.set(null);
    }
  }

  protected async loadPasskeys(): Promise<void> {
    this.passkeysError.set(false);
    try {
      this.passkeys.set(await firstValueFrom(this.passkeyApi.list()));
    } catch {
      this.passkeys.set(null);
      this.passkeysError.set(true);
    }
  }

  /**
   * Asks for a name, then runs the registration: server options, browser dialog, server check. A
   * cancel in the browser dialog stops without a message.
   */
  protected async addPasskey(): Promise<void> {
    if (this.passkeyBusy()) {
      return;
    }
    const ref = this.dialog.open<PasskeyNameDialog, void, string>(PasskeyNameDialog, {
      width: '440px',
      maxWidth: 'calc(100vw - 32px)',
    });
    const name = await firstValueFrom(ref.afterClosed());
    if (name === undefined) {
      return;
    }
    this.passkeyBusy.set(true);
    try {
      const start = await firstValueFrom(this.passkeyApi.beginRegistration(name));
      const credential = await createPasskeyCredential(start.options);
      if (credential === null) {
        return;
      }
      const passkey = await firstValueFrom(
        this.passkeyApi.finishRegistration(start.ceremonyId, credential),
      );
      this.passkeys.update((list) => [...(list ?? []), passkey]);
      this.notification.success($localize`:@@profile.passkeys.added:Passkey added`);
    } catch (err) {
      this.notification.error(
        isAlreadyRegisteredError(err)
          ? $localize`:@@profile.passkeys.alreadyRegistered:This device or password manager already has a passkey for your account.`
          : errorMessage(err, $localize`:@@profile.passkeys.addError:Could not add the passkey.`),
      );
    } finally {
      this.passkeyBusy.set(false);
    }
  }

  protected async deletePasskey(passkey: Passkey): Promise<void> {
    if (this.passkeyBusy()) {
      return;
    }
    const confirmed = await this.confirm.confirm({
      title: $localize`:@@profile.passkeys.delete.title:Delete passkey?`,
      message: $localize`:@@profile.passkeys.delete.message:You can no longer sign in with "${passkey.name}:name:". Also remove it from the device or password manager.`,
      confirmLabel: $localize`:@@profile.passkeys.delete.confirm:Delete`,
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    this.passkeyBusy.set(true);
    try {
      await firstValueFrom(this.passkeyApi.delete(passkey.id));
      this.passkeys.update((list) => (list ?? []).filter((p) => p.id !== passkey.id));
      this.notification.success($localize`:@@profile.passkeys.deleted:Passkey deleted`);
    } catch (err) {
      this.notification.error(
        errorMessage(err, $localize`:@@profile.passkeys.deleteError:Could not delete the passkey.`),
      );
    } finally {
      this.passkeyBusy.set(false);
    }
  }

  /**
   * Switch "Sign in only with a passkey": the switch goes back at once and changes only after the
   * dialog (current password to turn on, new password to turn off) saved the change.
   */
  protected async togglePasskeyOnly(event: MatSlideToggleChange): Promise<void> {
    const user = this.auth.currentUser();
    event.source.checked = user?.passwordLoginDisabled ?? false;
    if (!user || this.passkeyBusy()) {
      return;
    }
    const enable = event.checked;
    const data: PasskeyOnlyDialogData = {
      enable,
      username: user.username,
      save: async (password) => {
        const updated = await firstValueFrom(
          enable
            ? this.passkeyApi.enablePasskeyOnly(password)
            : this.passkeyApi.disablePasskeyOnly(password),
        );
        this.auth.setUser(updated);
      },
    };
    const ref = this.dialog.open<PasskeyOnlyDialog, PasskeyOnlyDialogData, boolean>(
      PasskeyOnlyDialog,
      { data, width: '480px', maxWidth: 'calc(100vw - 32px)' },
    );
    if (await firstValueFrom(ref.afterClosed())) {
      this.notification.success(
        enable
          ? $localize`:@@profile.passkeys.only.enabled:Password sign-in turned off`
          : $localize`:@@profile.passkeys.only.disabled:Password sign-in turned on`,
      );
    }
  }

  protected chooseFile(): void {
    this.fileInput().nativeElement.click();
  }

  protected async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    if (!AVATAR_TYPES.includes(file.type)) {
      this.notification.error(
        $localize`:@@profile.avatar.wrongType:Please choose a JPEG, PNG or WebP image.`,
      );
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      this.notification.error(
        $localize`:@@profile.avatar.tooLarge:The image is too large. The maximum size is 10 MB.`,
      );
      return;
    }
    await this.runAvatar(
      () => firstValueFrom(this.api.uploadAvatar(file)),
      $localize`:@@profile.avatar.uploaded:Avatar saved`,
      $localize`:@@profile.avatar.uploadError:Could not save the avatar.`,
    );
  }

  protected async removeAvatar(): Promise<void> {
    await this.runAvatar(
      () => firstValueFrom(this.api.deleteAvatar()),
      $localize`:@@profile.avatar.removed:Avatar removed`,
      $localize`:@@profile.avatar.removeError:Could not remove the avatar.`,
    );
  }

  /**
   * Saves the new language setting at once, then reloads the page (the language applies only on a
   * new page load). On error the select shows the old value again.
   */
  protected async changeLanguage(language: Language | null): Promise<void> {
    const previous = this.language();
    if (this.languageBusy() || language === previous) {
      return;
    }
    this.language.set(language);
    this.languageBusy.set(true);
    try {
      await firstValueFrom(this.api.setLanguage(language));
      location.reload();
    } catch (err) {
      this.language.set(previous);
      this.languageBusy.set(false);
      this.notification.error(
        errorMessage(err, $localize`:@@profile.language.error:Could not change the language.`),
      );
    }
  }

  protected async changePassword(): Promise<void> {
    if (this.form.invalid || this.passwordBusy()) {
      this.form.markAllAsTouched();
      return;
    }
    const { currentPassword, newPassword } = this.form.getRawValue();
    this.passwordBusy.set(true);
    this.form.disable();
    try {
      await firstValueFrom(this.api.changePassword(currentPassword, newPassword));
      this.form.enable();
      this.passwordForm()?.resetForm();
      this.notification.success($localize`:@@profile.password.changed:Password changed`);
    } catch (err) {
      this.form.enable();
      this.notification.error(
        errorMessage(err, $localize`:@@profile.password.error:Could not change the password.`),
      );
    } finally {
      this.passwordBusy.set(false);
    }
  }

  private async runAvatar(
    call: () => Promise<User>,
    success: string,
    fallback: string,
  ): Promise<void> {
    if (this.avatarBusy()) {
      return;
    }
    this.avatarBusy.set(true);
    try {
      this.auth.setUser(await call());
      this.notification.success(success);
    } catch (err) {
      this.notification.error(errorMessage(err, fallback));
    } finally {
      this.avatarBusy.set(false);
    }
  }
}
