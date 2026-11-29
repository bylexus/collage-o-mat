import { HttpErrorResponse } from '@angular/common/http';

import { ApiErrorBody, ErrorParams } from '../core/models/api-error';
import { localizeError } from './error-texts';

/**
 * Turns an error into a text for the user:
 * - `HttpErrorResponse` with status 0 (no connection) → network error text
 * - `HttpErrorResponse` with a JSON error body `{"errorKey": "...", "msg": "...", "params": {...}}`
 *   → the text of `errorKey` in the UI language (see `localizeError`); an unknown key → the
 *   English `msg`
 * - anything else → `fallback`, or a generic text
 */
export function errorMessage(err: unknown, fallback?: string): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) {
      return $localize`:@@shared.error.network:Cannot reach the server. Please check your connection.`;
    }
    const body = apiErrorBody(err.error);
    if (body !== null) {
      return localizeError(body.errorKey, body.params, body.msg);
    }
  }
  return fallback ?? $localize`:@@shared.error.generic:Something went wrong. Please try again.`;
}

/** Returns the API error body of an HTTP error response body, or `null` if it has none. */
function apiErrorBody(body: unknown): ApiErrorBody | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const { errorKey, msg, params } = body as Partial<Record<keyof ApiErrorBody, unknown>>;
  if (typeof msg !== 'string' || msg === '') {
    return null;
  }
  return {
    errorKey: typeof errorKey === 'string' ? errorKey : '',
    msg,
    params:
      typeof params === 'object' && params !== null && !Array.isArray(params)
        ? (params as ErrorParams)
        : undefined,
  };
}
