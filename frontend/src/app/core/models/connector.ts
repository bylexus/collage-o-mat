import { ErrorParams } from './api-error';

/** Connector types known to the frontend (the backend registry has the same names). */
export type ConnectorType = 'immich' | 'synology' | 'googlephotos';

/** Public config of an Immich connector as returned by the API (never contains the API key). */
export interface ImmichPublicConfig {
  url: string;
  apiKeySet: boolean;
}

/** Immich config sent to the API. On update, an empty `apiKey` keeps the stored key. */
interface ImmichConfigInput {
  url: string;
  apiKey: string;
}

/**
 * Public config of a Synology connector as returned by the API (never contains the password).
 * `url` is the DSM address of the NAS as `scheme://host[:port]`.
 */
export interface SynologyPublicConfig {
  url: string;
  account: string;
  passwordSet: boolean;
  skipTlsVerify: boolean;
}

/**
 * Synology config sent to the API. On update, an empty `password` keeps the stored password. The
 * backend removes any path from `url`.
 */
interface SynologyConfigInput {
  url: string;
  account: string;
  password: string;
  skipTlsVerify: boolean;
}

/**
 * Public config of a Google Photos connector as returned by the API (never contains the client
 * secret). `redirectUri` is the OAuth redirect URI registered in the Google OAuth client.
 */
export interface GooglePhotosPublicConfig {
  clientId: string;
  clientSecretSet: boolean;
  redirectUri: string;
}

/**
 * Google Photos config sent to the API. On update, an empty `clientSecret` keeps the stored
 * secret. `redirectUri` is `window.location.origin` + the callback path.
 */
interface GooglePhotosConfigInput {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Config input of any connector type. */
export type ConnectorConfigInput =
  ImmichConfigInput | SynologyConfigInput | GooglePhotosConfigInput;

/** Fields of `ConnectorSummary` that are the same for all types. */
interface ConnectorSummaryBase {
  id: number;
  name: string;
}

/** Immich connector as returned by `GET /api/connectors`. */
interface ImmichConnectorSummary extends ConnectorSummaryBase {
  type: 'immich';
  config: ImmichPublicConfig;
}

/** Synology connector as returned by `GET /api/connectors`. */
interface SynologyConnectorSummary extends ConnectorSummaryBase {
  type: 'synology';
  config: SynologyPublicConfig;
}

/** Google Photos connector as returned by `GET /api/connectors`. */
interface GooglePhotosConnectorSummary extends ConnectorSummaryBase {
  type: 'googlephotos';
  config: GooglePhotosPublicConfig;
}

/** Connector as returned by `GET /api/connectors` (discriminated by `type`). */
export type ConnectorSummary =
  ImmichConnectorSummary | SynologyConnectorSummary | GooglePhotosConnectorSummary;

/** Body of `POST /api/connectors`. */
export interface CreateConnectorRequest {
  type: ConnectorType;
  name: string;
  config: ConnectorConfigInput;
}

/** Body of `PUT /api/connectors/{id}` (the type cannot change). */
export interface UpdateConnectorRequest {
  name: string;
  config: ConnectorConfigInput;
}

/** Result of `POST /api/connectors/{id}/test`. A failed test is `ok: false`, not an HTTP error. */
export interface ConnectorTestResult {
  ok: boolean;
  serverVersion?: string;
  /** English reason when `ok` is false. */
  error?: string;
  /** Error key of `error` (same keys as API error bodies, see `ApiErrorBody`). */
  errorKey?: string;
  /** Params of `errorKey`; missing when empty. */
  params?: ErrorParams;
}

/** All connector types, in the order shown in the "Add connector" menu. */
const CONNECTOR_TYPES: readonly ConnectorType[] = ['immich', 'synology', 'googlephotos'];

/**
 * True if `type` can be used in this app mode. Desktop mode: no Google Photos (Google blocks its
 * sign-in in embedded webviews; the backend does not register the type).
 */
export function connectorTypeAvailable(type: ConnectorType, desktop: boolean): boolean {
  return !(desktop && type === 'googlephotos');
}

/** Connector types of the "Add connector" menu for the app mode, in menu order. */
export function availableConnectorTypes(desktop: boolean): readonly ConnectorType[] {
  return CONNECTOR_TYPES.filter((type) => connectorTypeAvailable(type, desktop));
}

/** Display name of a connector type. */
export function connectorTypeLabel(type: ConnectorType): string {
  switch (type) {
    case 'immich':
      return $localize`:@@connectors.type.immich:Immich`;
    case 'synology':
      return $localize`:@@connectors.type.synology:Synology`;
    case 'googlephotos':
      return $localize`:@@connectors.type.googlePhotos:Google Photos`;
  }
}
