import { ErrorParams, ErrorParamValue } from '../core/models/api-error';
import { formatStorageSize } from './storage-size';

/**
 * Reads the params of an error for a text function. Every getter returns a text for the message;
 * a missing param or a param of the wrong type sets `missing`, and `localizeError` then shows the
 * English fallback instead.
 */
class ErrorParamReader {
  /** True if a getter did not find its param (or found a wrong type). */
  missing = false;

  constructor(private readonly params: ErrorParams | undefined) {}

  /**
   * A string param unchanged (e.g. third-party `detail` text, names) or a number param without
   * formatting (ids, HTTP status, error codes).
   */
  raw(name: string): string {
    const value = this.value(name);
    if (typeof value === 'string' || typeof value === 'number') {
      return String(value);
    }
    this.missing = true;
    return '';
  }

  /** A number param formatted in the current locale, e.g. "1,000". */
  num(name: string): string {
    const value = this.value(name);
    if (typeof value === 'number') {
      return new Intl.NumberFormat($localize.locale ?? 'en').format(value);
    }
    this.missing = true;
    return '';
  }

  /** A byte number param formatted as storage size (decimal units), e.g. "24.6 MB", "1.23 GB". */
  bytes(name: string): string {
    const value = this.value(name);
    if (typeof value === 'number') {
      return formatStorageSize(value);
    }
    this.missing = true;
    return '';
  }

  /**
   * The text of a nested reason error: key in `reasonKey`, params in `reasonParams` (optional) and
   * the English reason in `detail` (fallback for an unknown or missing key).
   */
  reason(): string {
    const fallback = this.raw('detail');
    const key = this.value('reasonKey');
    const params = this.value('reasonParams');
    return localizeError(
      typeof key === 'string' ? key : undefined,
      isErrorParams(params) ? params : undefined,
      fallback,
    );
  }

  private value(name: string): ErrorParamValue | undefined {
    return this.params?.[name];
  }
}

function isErrorParams(value: ErrorParamValue | undefined): value is ErrorParams {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Builds the text of one error key from its params. */
type ErrorText = (p: ErrorParamReader) => string;

/**
 * Texts of the backend error keys (`errorKey` of an API error body, a connector test result or a
 * Google Photos pick status), with i18n IDs `@@error.<errorKey>`. Every key that the backend sends
 * must be here (list: backend `apperr` call sites); a missing key shows the English message of the
 * backend. Generic keys (technical errors that the UI never causes) have one generic text each.
 */
export const ERROR_TEXTS: Readonly<Record<string, ErrorText>> = {
  // Generic keys.
  'request.invalid': () => $localize`:@@error.request.invalid:The request is invalid.`,
  'request.invalidJson': () =>
    $localize`:@@error.request.invalidJson:The request is invalid (no valid JSON).`,
  'request.unsupportedMediaType': () =>
    $localize`:@@error.request.unsupportedMediaType:The request has an unsupported content type.`,
  'request.tooLarge': () => $localize`:@@error.request.tooLarge:The request or file is too large.`,
  'request.timeout': () =>
    $localize`:@@error.request.timeout:The request took too long. Check your connection and try again.`,
  notFound: () => $localize`:@@error.notFound:Not found. It may have been deleted.`,
  conflict: () =>
    $localize`:@@error.conflict:The change conflicts with the current data. Reload the page and try again.`,
  tooManyRequests: () =>
    $localize`:@@error.tooManyRequests:Too many requests. Wait a moment and try again.`,
  upstream: (p) =>
    $localize`:@@error.upstream:The photo source returned an error: ${p.raw('detail')}:detail:`,
  internal: () => $localize`:@@error.internal:An internal server error occurred. Please try again.`,
  'auth.unauthorized': () =>
    $localize`:@@error.auth.unauthorized:You are not signed in or your session has expired.`,
  'auth.forbidden': () =>
    $localize`:@@error.auth.forbidden:You do not have permission for this action.`,

  // Sign-in, account and password.
  'auth.invalidLogin': () => $localize`:@@error.auth.invalidLogin:Invalid username or password.`,
  'auth.passkeyFailed': () =>
    $localize`:@@error.auth.passkeyFailed:Passkey sign-in failed. Please try again or use your password.`,
  'auth.loginBlocked': (p) =>
    $localize`:@@error.auth.loginBlocked:Too many failed logins. Try again in ${p.num('minutes')}:minutes: minutes.`,
  'auth.wrongCurrentPassword': () =>
    $localize`:@@error.auth.wrongCurrentPassword:The current password is wrong.`,
  'auth.passwordTooShort': (p) =>
    $localize`:@@error.auth.passwordTooShort:The password must be at least ${p.num('min')}:min: characters long.`,
  'auth.passwordTooLong': (p) =>
    $localize`:@@error.auth.passwordTooLong:The password must be at most ${p.num('max')}:max: bytes long.`,
  'auth.usernameEmpty': () =>
    $localize`:@@error.auth.usernameEmpty:The username must not be empty.`,
  'auth.usernameTooLong': (p) =>
    $localize`:@@error.auth.usernameTooLong:The username must be at most ${p.num('max')}:max: characters long.`,
  'auth.languageInvalid': (p) =>
    $localize`:@@error.auth.languageInvalid:The language must be one of ${p.raw('allowed')}:allowed: or empty (browser default).`,

  // Passkeys.
  'passkey.nameInvalid': (p) =>
    $localize`:@@error.passkey.nameInvalid:The passkey name must have 1 to ${p.num('max')}:max: characters.`,
  'passkey.ceremonyExpired': () =>
    $localize`:@@error.passkey.ceremonyExpired:The passkey request has expired. Please try again.`,
  'passkey.registrationFailed': () =>
    $localize`:@@error.passkey.registrationFailed:The passkey could not be verified. Please try again.`,
  'passkey.duplicate': () =>
    $localize`:@@error.passkey.duplicate:This passkey is already registered.`,
  'passkey.noPasskey': () =>
    $localize`:@@error.passkey.noPasskey:Add a passkey before you turn off the password sign-in.`,
  'passkey.lastPasskey': () =>
    $localize`:@@error.passkey.lastPasskey:You cannot delete your last passkey while the password sign-in is off.`,
  'auth.passwordLoginDisabled': () =>
    $localize`:@@error.auth.passwordLoginDisabled:The password sign-in is off. Turn it on in the Passkeys section to set a password.`,
  'auth.passwordLoginEnabled': () =>
    $localize`:@@error.auth.passwordLoginEnabled:The password sign-in is already on.`,

  // Administration and settings.
  'admin.selfAdmin': () =>
    $localize`:@@error.admin.selfAdmin:You cannot change your own admin role.`,
  'admin.selfActive': () =>
    $localize`:@@error.admin.selfActive:You cannot deactivate your own account.`,
  'admin.selfPassword': () =>
    $localize`:@@error.admin.selfPassword:You cannot set your own password here. Use the Profile page.`,
  'admin.selfDelete': () =>
    $localize`:@@error.admin.selfDelete:You cannot delete your own account.`,
  'admin.lastAdmin': () =>
    $localize`:@@error.admin.lastAdmin:At least one active admin must remain.`,
  'admin.usernameTaken': (p) =>
    $localize`:@@error.admin.usernameTaken:The username "${p.raw('username')}:username:" is already taken.`,
  'admin.maxStorageNegative': () =>
    $localize`:@@error.admin.maxStorageNegative:The storage limit must be 0 (unlimited) or more.`,
  'settings.maxUserStorageNegative': () =>
    $localize`:@@error.settings.maxUserStorageNegative:The storage limit per user must be 0 (unlimited) or more.`,

  // Storage limit.
  'quota.full': (p) =>
    $localize`:@@error.quota.full:Storage limit reached: ${p.bytes('usedBytes')}:used: of ${p.bytes('limitBytes')}:limit: used.`,
  'quota.photo': (p) =>
    $localize`:@@error.quota.photo:Storage limit reached: ${p.bytes('usedBytes')}:used: of ${p.bytes('limitBytes')}:limit: used, the photo needs ${p.bytes('neededBytes')}:needed:.`,
  'quota.copy': (p) =>
    $localize`:@@error.quota.copy:Storage limit reached: ${p.bytes('usedBytes')}:used: of ${p.bytes('limitBytes')}:limit: used, the copy needs ${p.bytes('neededBytes')}:needed:.`,

  // Collages and connectors.
  'collage.nameRequired': () => $localize`:@@error.collage.nameRequired:A name is required.`,
  'collage.nameTooLong': (p) =>
    $localize`:@@error.collage.nameTooLong:The name must be at most ${p.num('max')}:max: characters long.`,
  'connector.nameRequired': () => $localize`:@@error.connector.nameRequired:A name is required.`,
  'connector.nameTooLong': (p) =>
    $localize`:@@error.connector.nameTooLong:The name must be at most ${p.num('max')}:max: characters long.`,

  // Collage package: errors and import warnings.
  'collagePackage.invalid': () =>
    $localize`:@@error.collagePackage.invalid:The file is not a valid collage package.`,
  'collagePackage.tooLarge': () =>
    $localize`:@@error.collagePackage.tooLarge:The package contains too many files or too much data.`,
  'collagePackage.tooManyUploads': () =>
    $localize`:@@error.collagePackage.tooManyUploads:Too many imports are running. Wait until one is finished, then try again.`,
  'collagePackage.uploadIncomplete': () =>
    $localize`:@@error.collagePackage.uploadIncomplete:The file was not uploaded completely. Please import it again.`,
  'collagePackage.uploadNotFound': () =>
    $localize`:@@error.collagePackage.uploadNotFound:The upload was cancelled or has expired. Please import the file again.`,
  'collagePackage.newerVersion': () =>
    $localize`:@@error.collagePackage.newerVersion:The package comes from a newer version of Collage-o-mat. Some settings may be missing or look different.`,
  'collagePackage.photoMissing': (p) =>
    $localize`:@@error.collagePackage.photoMissing:Photo ${p.num('number')}:number: was not imported: its file is not in the package.`,
  'collagePackage.photoInvalid': (p) =>
    $localize`:@@error.collagePackage.photoInvalid:Photo ${p.num('number')}:number: was not imported: ${p.reason()}:reason:`,
  'collagePackage.textInvalid': (p) =>
    $localize`:@@error.collagePackage.textInvalid:Text ${p.num('number')}:number: is not valid and was not imported.`,
  'collagePackage.shapeInvalid': (p) =>
    $localize`:@@error.collagePackage.shapeInvalid:Shape ${p.num('number')}:number: is not valid and was not imported.`,
  'collagePackage.thumbnailInvalid': () =>
    $localize`:@@error.collagePackage.thumbnailInvalid:The preview image of the collage could not be imported.`,
  'collagePackage.nameReplaced': () =>
    $localize`:@@error.collagePackage.nameReplaced:The name was empty or too long. It was shortened or replaced.`,

  // Upload and images.
  'upload.empty': () => $localize`:@@error.upload.empty:The uploaded file is empty.`,
  'image.unsupported': () =>
    $localize`:@@error.image.unsupported:Unsupported image format. Use JPEG, PNG or WebP.`,
  'image.unreadable': (p) =>
    $localize`:@@error.image.unreadable:The image cannot be read: ${p.raw('detail')}:detail:`,
  'image.typeMismatch': (p) =>
    $localize`:@@error.image.typeMismatch:The image data is ${p.raw('decoded')}:decoded:, but the Content-Type is ${p.raw('contentType')}:contentType:.`,
  'image.noPixelSize': () => $localize`:@@error.image.noPixelSize:The image has no pixel size.`,
  'image.tooManyPixels': (p) =>
    $localize`:@@error.image.tooManyPixels:The image has more than ${p.num('maxMegapixels')}:maxMegapixels: megapixels.`,

  // Photo import.
  'photo.tooManyAssets': (p) =>
    $localize`:@@error.photo.tooManyAssets:At most ${p.num('max')}:max: photos can be imported at once.`,
  'photo.importAssetFailed': (p) =>
    $localize`:@@error.photo.importAssetFailed:The import of photo "${p.raw('assetId')}:assetId:" failed: ${p.reason()}:reason:`,
  'photo.previewTypeUnsupported': (p) =>
    $localize`:@@error.photo.previewTypeUnsupported:Unsupported image type "${p.raw('contentType')}:contentType:" (expected image/jpeg or image/webp).`,
  'photo.originalTypeUnsupported': (p) =>
    $localize`:@@error.photo.originalTypeUnsupported:Unsupported image type "${p.raw('contentType')}:contentType:" in original size (expected JPEG, PNG or WebP).`,
  'photo.downloadFailed': (p) =>
    $localize`:@@error.photo.downloadFailed:The download failed: ${p.raw('detail')}:detail:`,
  'photo.imageTooLarge': (p) =>
    $localize`:@@error.photo.imageTooLarge:The image is larger than ${p.num('maxMiB')}:maxMiB: MiB.`,
  'photo.imageEmpty': () => $localize`:@@error.photo.imageEmpty:The image is empty.`,

  // Immich.
  'immich.apiKeyRequired': () => $localize`:@@error.immich.apiKeyRequired:An API key is required.`,
  'immich.urlRequired': () => $localize`:@@error.immich.urlRequired:A URL is required.`,
  'immich.urlInvalid': () =>
    $localize`:@@error.immich.urlInvalid:The URL must be an http or https URL, e.g. https://immich.example.com.`,
  'immich.urlExtraParts': () =>
    $localize`:@@error.immich.urlExtraParts:The URL must not contain a user name, query or fragment.`,
  'immich.unreachable': (p) =>
    $localize`:@@error.immich.unreachable:Cannot reach the Immich server: ${p.raw('detail')}:detail:`,
  'immich.rejected': (p) =>
    $localize`:@@error.immich.rejected:Immich rejected the request: invalid API key or missing permission (HTTP ${p.raw('status')}:status:).`,
  'immich.requestFailed': (p) =>
    $localize`:@@error.immich.requestFailed:Immich request ${p.raw('method')}:method: ${p.raw('path')}:path: failed with HTTP ${p.raw('status')}:status:.`,
  'immich.notJson': (p) =>
    $localize`:@@error.immich.notJson:Unexpected answer from ${p.raw('url')}:url: (not JSON). Check that the URL is the Immich server URL.`,
  'immich.noImage': (p) =>
    $localize`:@@error.immich.noImage:Immich returned no image for asset "${p.raw('assetId')}:assetId:" (Content-Type "${p.raw('contentType')}:contentType:").`,
  'immich.originalPermission': () =>
    $localize`:@@error.immich.originalPermission:The original size needs the permission asset.download on the Immich API key.`,

  // Synology.
  'synology.accountRequired': () =>
    $localize`:@@error.synology.accountRequired:An account is required.`,
  'synology.passwordRequired': () =>
    $localize`:@@error.synology.passwordRequired:A password is required.`,
  'synology.urlRequired': () => $localize`:@@error.synology.urlRequired:A URL is required.`,
  'synology.urlInvalid': () =>
    $localize`:@@error.synology.urlInvalid:The URL must be an http or https URL, e.g. https://nas.example.com:5001.`,
  'synology.urlExtraParts': () =>
    $localize`:@@error.synology.urlExtraParts:The URL must not contain a user name, query or fragment.`,
  'synology.unreachable': (p) =>
    $localize`:@@error.synology.unreachable:Cannot reach the Synology NAS: ${p.raw('detail')}:detail:`,
  'synology.unreachableCertificate': (p) =>
    $localize`:@@error.synology.unreachableCertificate:Cannot reach the Synology NAS: ${p.raw('detail')}:detail: (for a self-signed certificate, enable "Skip TLS certificate verification").`,
  'synology.notJson': (p) =>
    $localize`:@@error.synology.notJson:Unexpected answer from ${p.raw('url')}:url: (not JSON). Check that the URL is the DSM address of the NAS, e.g. https://nas.example.com:5001.`,
  'synology.badUrl': () =>
    $localize`:@@error.synology.badUrl:The request to the Synology NAS cannot be built. Check the NAS URL.`,
  'synology.noSession': () =>
    $localize`:@@error.synology.noSession:Synology login failed: the NAS returned no session.`,
  'synology.noFile': (p) =>
    $localize`:@@error.synology.noFile:Synology request ${p.raw('api')}:api: returned no file.`,
  'synology.httpFailed': (p) =>
    $localize`:@@error.synology.httpFailed:Synology request ${p.raw('api')}:api: failed with HTTP ${p.raw('status')}:status:.`,
  'synology.loginWrongPassword': () =>
    $localize`:@@error.synology.loginWrongPassword:Synology login failed: wrong account or password.`,
  'synology.loginDisabled': () =>
    $localize`:@@error.synology.loginDisabled:Synology login failed: the account is disabled.`,
  'synology.loginDenied': () =>
    $localize`:@@error.synology.loginDenied:Synology login failed: the account has no permission to log in.`,
  'synology.login2fa': () =>
    $localize`:@@error.synology.login2fa:Synology login failed: the account uses 2-factor authentication. Use an account without 2-factor authentication.`,
  'synology.loginBlockedIp': () =>
    $localize`:@@error.synology.loginBlockedIp:Synology login failed: the NAS blocked the IP address of this server (auto-block). Unblock it in DSM.`,
  'synology.loginPasswordExpired': () =>
    $localize`:@@error.synology.loginPasswordExpired:Synology login failed: the password of the account has expired or must be changed.`,
  'synology.loginFailed': (p) =>
    $localize`:@@error.synology.loginFailed:Synology login failed: error code ${p.raw('code')}:code:.`,
  'synology.noPermission': (p) =>
    $localize`:@@error.synology.noPermission:The Synology account has no permission for ${p.raw('api')}:api: (error code ${p.raw('code')}:code:).`,
  'synology.sessionInvalid': (p) =>
    $localize`:@@error.synology.sessionInvalid:The Synology session is no longer valid (error code ${p.raw('code')}:code:).`,
  'synology.apiNotSupported': (p) =>
    $localize`:@@error.synology.apiNotSupported:The NAS does not support ${p.raw('api')}:api: (error code ${p.raw('code')}:code:). Synology Photos on DSM 7 is needed.`,
  'synology.requestFailed': (p) =>
    $localize`:@@error.synology.requestFailed:Synology request ${p.raw('api')}:api: failed (error code ${p.raw('code')}:code:).`,
  'synology.noImage': (p) =>
    $localize`:@@error.synology.noImage:The NAS returned no image for item ${p.raw('itemId')}:itemId: (Content-Type "${p.raw('contentType')}:contentType:").`,
  'synology.tooManyEntries': (p) =>
    $localize`:@@error.synology.tooManyEntries:The NAS returned more than ${p.num('max')}:max: entries.`,

  // Google Photos: connector form and connection test.
  'googlePhotos.clientIdRequired': () =>
    $localize`:@@error.googlePhotos.clientIdRequired:A client ID is required.`,
  'googlePhotos.clientSecretRequired': () =>
    $localize`:@@error.googlePhotos.clientSecretRequired:A client secret is required.`,
  'googlePhotos.redirectUriRequired': () =>
    $localize`:@@error.googlePhotos.redirectUriRequired:A redirect URI is required.`,
  'googlePhotos.redirectUriNotAbsolute': () =>
    $localize`:@@error.googlePhotos.redirectUriNotAbsolute:The redirect URI must be an absolute URL.`,
  'googlePhotos.redirectUriExtraParts': () =>
    $localize`:@@error.googlePhotos.redirectUriExtraParts:The redirect URI must not contain a user name, query or fragment.`,
  'googlePhotos.redirectUriPath': (p) =>
    $localize`:@@error.googlePhotos.redirectUriPath:The redirect URI must have the path ${p.raw('path')}:path:.`,
  'googlePhotos.redirectUriScheme': () =>
    $localize`:@@error.googlePhotos.redirectUriScheme:The redirect URI must use https (http only for localhost).`,
  'googlePhotos.testClientInvalid': () =>
    $localize`:@@error.googlePhotos.testClientInvalid:The client ID or client secret is wrong.`,
  'googlePhotos.testRedirectUriNotRegistered': () =>
    $localize`:@@error.googlePhotos.testRedirectUriNotRegistered:The redirect URI is not registered in Google Cloud.`,
  'googlePhotos.testHttpStatus': (p) =>
    $localize`:@@error.googlePhotos.testHttpStatus:Google answered with HTTP status ${p.raw('status')}:status:.`,
  'googlePhotos.testAnswer': (p) =>
    $localize`:@@error.googlePhotos.testAnswer:Google answered: ${p.raw('detail')}:detail:`,

  // Google Photos: sign-in.
  'googlePhotos.oauthTimeout': () =>
    $localize`:@@error.googlePhotos.oauthTimeout:Google cannot be reached: timeout.`,
  'googlePhotos.oauthUnreachable': (p) =>
    $localize`:@@error.googlePhotos.oauthUnreachable:Google cannot be reached: ${p.raw('detail')}:detail:`,
  'googlePhotos.oauthUnreachableUnknown': () =>
    $localize`:@@error.googlePhotos.oauthUnreachableUnknown:Google cannot be reached.`,
  'googlePhotos.stateInvalid': () =>
    $localize`:@@error.googlePhotos.stateInvalid:The sign-in link is invalid or expired.`,
  'googlePhotos.signinCancelled': () =>
    $localize`:@@error.googlePhotos.signinCancelled:The sign-in was cancelled.`,
  'googlePhotos.oauthError': (p) =>
    $localize`:@@error.googlePhotos.oauthError:Google answered "${p.raw('detail')}:detail:".`,
  'googlePhotos.noCode': () =>
    $localize`:@@error.googlePhotos.noCode:Google sent no authorization code.`,
  'googlePhotos.connectorGone': () =>
    $localize`:@@error.googlePhotos.connectorGone:The connector does not exist any more.`,
  'googlePhotos.selectionClosed': () =>
    $localize`:@@error.googlePhotos.selectionClosed:The selection was closed.`,
  'googlePhotos.signinRefused': (p) =>
    $localize`:@@error.googlePhotos.signinRefused:Google refused the sign-in (${p.raw('detail')}:detail:).`,
  'googlePhotos.signinRefusedStatus': (p) =>
    $localize`:@@error.googlePhotos.signinRefusedStatus:Google refused the sign-in (HTTP ${p.raw('status')}:status:).`,
  'googlePhotos.noAccessToken': () =>
    $localize`:@@error.googlePhotos.noAccessToken:Google sent no access token.`,
  'googlePhotos.signinFailed': (p) =>
    $localize`:@@error.googlePhotos.signinFailed:Sign-in failed: ${p.reason()}:reason:`,

  // Google Photos: pick status.
  'googlePhotos.pickSigninExpired': () =>
    $localize`:@@error.googlePhotos.pickSigninExpired:The Google sign-in expired. Start again.`,
  'googlePhotos.pickSigninTimeout': () =>
    $localize`:@@error.googlePhotos.pickSigninTimeout:The Google sign-in was not finished in time. Start again.`,
  'googlePhotos.pickPickerTimeout': () =>
    $localize`:@@error.googlePhotos.pickPickerTimeout:The Google Photos picker timed out. Start again.`,
  'googlePhotos.pickPickerExpired': () =>
    $localize`:@@error.googlePhotos.pickPickerExpired:The Google Photos picker session expired. Start again.`,

  // Google Photos: import and Google requests.
  'googlePhotos.selectionExpired': () =>
    $localize`:@@error.googlePhotos.selectionExpired:The Google Photos selection expired. Pick the photos again.`,
  'googlePhotos.importSigninExpired': () =>
    $localize`:@@error.googlePhotos.importSigninExpired:The Google sign-in expired. Pick the photos again.`,
  'googlePhotos.noImage': (p) =>
    $localize`:@@error.googlePhotos.noImage:Google Photos returned no image (Content-Type "${p.raw('contentType')}:contentType:").`,
  'googlePhotos.tooManyPicks': () =>
    $localize`:@@error.googlePhotos.tooManyPicks:Too many open Google Photos selections. Close the import dialog and try again.`,
  'googlePhotos.signinRejected': () =>
    $localize`:@@error.googlePhotos.signinRejected:Google rejected the sign-in (HTTP 401). Start again.`,
  'googlePhotos.noGooglePhotos': () =>
    $localize`:@@error.googlePhotos.noGooglePhotos:This Google account has no Google Photos.`,
  'googlePhotos.rateLimited': () =>
    $localize`:@@error.googlePhotos.rateLimited:Google Photos: too many requests or open picker sessions. Wait a moment and try again.`,
  'googlePhotos.forbidden': () =>
    $localize`:@@error.googlePhotos.forbidden:Google refused the request (HTTP 403). Check that the Google Photos Picker API is enabled in the Google Cloud project.`,
  'googlePhotos.requestFailedStatus': (p) =>
    $localize`:@@error.googlePhotos.requestFailedStatus:Google Photos: ${p.raw('op')}:op: failed with HTTP ${p.raw('status')}:status: (${p.raw('googleStatus')}:googleStatus:).`,
  'googlePhotos.requestFailed': (p) =>
    $localize`:@@error.googlePhotos.requestFailed:Google Photos: ${p.raw('op')}:op: failed with HTTP ${p.raw('status')}:status:.`,
  'googlePhotos.notJson': (p) =>
    $localize`:@@error.googlePhotos.notJson:Google Photos: unexpected answer to ${p.raw('op')}:op: (not JSON).`,
  'googlePhotos.timeout': (p) =>
    $localize`:@@error.googlePhotos.timeout:Google Photos cannot be reached (${p.raw('op')}:op:): timeout.`,
  'googlePhotos.cancelled': (p) =>
    $localize`:@@error.googlePhotos.cancelled:Google Photos: ${p.raw('op')}:op: was cancelled.`,
  'googlePhotos.unreachable': (p) =>
    $localize`:@@error.googlePhotos.unreachable:Google Photos cannot be reached (${p.raw('op')}:op:): ${p.raw('detail')}:detail:`,
  'googlePhotos.unreachableUnknown': (p) =>
    $localize`:@@error.googlePhotos.unreachableUnknown:Google Photos cannot be reached (${p.raw('op')}:op:).`,
};

/**
 * Returns the text of a backend error in the UI language: the text of `errorKey` with its
 * `params` (numbers formatted in the current locale, bytes as storage size, `detail` and other
 * strings unchanged). An unknown or missing key, or missing params, give `englishFallback` (the
 * English text of the backend).
 */
export function localizeError(
  errorKey: string | undefined,
  params: ErrorParams | undefined,
  englishFallback: string,
): string {
  const text =
    errorKey !== undefined && Object.hasOwn(ERROR_TEXTS, errorKey)
      ? ERROR_TEXTS[errorKey]
      : undefined;
  if (text === undefined) {
    return englishFallback;
  }
  const reader = new ErrorParamReader(params);
  const message = text(reader);
  return reader.missing ? englishFallback : message;
}
