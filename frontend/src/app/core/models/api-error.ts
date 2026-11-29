/**
 * DTOs of API errors. Every API error body is `{"errorKey": "...", "msg": "...", "params": {...}}`;
 * the connector test result and the Google Photos pick status carry the same `errorKey` and
 * `params` next to their English text. The frontend shows a translated text for a known key (see
 * `shared/error-texts.ts`) and the English text otherwise.
 */

/** One value of the error params: a raw number (e.g. bytes, minutes), a string or nested params. */
export type ErrorParamValue = string | number | boolean | null | ErrorParams;

/**
 * Values of an error message, e.g. `{"usedBytes": 1200000000, "limitBytes": 1000000000}`. Numbers
 * are raw (the frontend formats them); the string param `detail` is third-party text (not
 * translated).
 */
export interface ErrorParams {
  readonly [name: string]: ErrorParamValue | undefined;
}

/** JSON body of an API error response. */
export interface ApiErrorBody {
  /** Stable error key, e.g. `auth.invalidLogin` or `quota.photo`. */
  errorKey: string;
  /** English message. */
  msg: string;
  /** Values of the message; missing when empty. */
  params?: ErrorParams;
}
