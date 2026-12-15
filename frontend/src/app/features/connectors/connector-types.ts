import { ConnectorType } from '../../core/models/connector';

/** All connector types, in the order shown in the "Add connector" menu. */
export const CONNECTOR_TYPES: readonly ConnectorType[] = ['immich', 'synology', 'googlephotos'];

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
