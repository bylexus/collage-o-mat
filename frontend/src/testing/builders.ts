/**
 * Test data of a collage: small, valid objects. Each call gives new objects. A test states only the
 * values that it is about, as overrides. Not part of the app build.
 */
import {
  CollageDetail,
  defaultCollageSettings,
  defaultGradient,
  defaultImageFill,
  defaultPositionedGradient,
} from '../app/core/models/collage';
import { Photo, PhotoProps } from '../app/core/models/photo';
import { Shadow } from '../app/core/models/shadow';
import { CollageShape, ShapeProps } from '../app/core/models/shape';
import { CollageText, TextProps } from '../app/core/models/text';
import { User } from '../app/core/models/user';

/** Signed-in user without admin rights, server mode. */
export function user(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    username: 'anna',
    isAdmin: false,
    createdAt: '2026-01-02T03:04:05Z',
    avatarVersion: null,
    language: null,
    passwordLoginDisabled: false,
    appMode: 'server',
    ...overrides,
  };
}

/** Frame of 60 × 40 mm with the centre at 100 / 80 mm and the whole image (3:2) as crop. */
export function photoProps(overrides: Partial<PhotoProps> = {}): PhotoProps {
  return {
    cxMm: 100,
    cyMm: 80,
    widthMm: 60,
    heightMm: 40,
    rotationDeg: 0,
    z: 1,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    ...overrides,
  };
}

/** Photo in the stash only (not placed): 3000 × 2000 px. */
export function stashPhoto(id: number, overrides: Partial<Photo> = {}): Photo {
  return {
    id,
    connectorId: null,
    sourceAssetId: `sha256:${id}`,
    widthPx: 3000,
    heightPx: 2000,
    mimeType: 'image/jpeg',
    props: {},
    ...overrides,
  };
}

/** Photo on the canvas; `props` are overrides of `photoProps()`. */
export function placedPhoto(
  id: number,
  props: Partial<PhotoProps> = {},
  overrides: Partial<Photo> = {},
): Photo {
  return stashPhoto(id, { props: photoProps({ z: id, ...props }), ...overrides });
}

/** Shadow that is switched on. */
export function shadow(overrides: Partial<Shadow> = {}): Shadow {
  return {
    enabled: true,
    color: '#102030',
    blurMm: 2,
    spreadMm: 1,
    offsetXMm: 3,
    offsetYMm: 4,
    opacity: 0.5,
    ...overrides,
  };
}

export function textProps(overrides: Partial<TextProps> = {}): TextProps {
  return {
    text: 'Hello',
    fontFamily: 'Lora',
    fontSizePt: 24,
    bold: false,
    italic: false,
    align: 'center',
    cxMm: 50,
    cyMm: 30,
    widthMm: 80,
    rotationDeg: 0,
    z: 10,
    fillType: 'color',
    color: '#112233',
    gradient: defaultPositionedGradient(),
    imageFill: defaultImageFill(),
    shadow: shadow({ enabled: false }),
    outline: { enabled: false, color: '#ffffff', widthMm: 0.5 },
    backdropBlurMm: 0,
    ...overrides,
  };
}

export function collageText(id: string, props: Partial<TextProps> = {}): CollageText {
  return { id, props: textProps(props) };
}

/** Rectangle (polygon with 4 corners) of 40 × 20 mm. */
export function shapeProps(overrides: Partial<ShapeProps> = {}): ShapeProps {
  return {
    form: { kind: 'polygon', corners: 4 },
    radius: { sizeMode: 'relative', sizeMm: 0, sizePercent: 0 },
    cxMm: 60,
    cyMm: 70,
    widthMm: 40,
    heightMm: 20,
    rotationDeg: 0,
    z: 20,
    fillType: 'color',
    color: '#445566',
    gradient: defaultPositionedGradient(),
    imageFill: defaultImageFill(),
    border: {
      enabled: false,
      widthMm: 1,
      fillType: 'color',
      color: '#000000',
      gradient: defaultGradient(),
    },
    shadow: shadow({ enabled: false }),
    backdropBlurMm: 0,
    ...overrides,
  };
}

export function collageShape(id: string, props: Partial<ShapeProps> = {}): CollageShape {
  return { id, props: shapeProps(props) };
}

/** Empty collage (id 7) with the default settings (A4 landscape, 297 × 210 mm). */
export function collage(overrides: Partial<CollageDetail> = {}): CollageDetail {
  return {
    id: 7,
    name: 'Holidays',
    settings: defaultCollageSettings(),
    updatedAt: '2026-05-01T10:00:00Z',
    thumbnailUpdatedAt: '2026-05-01T10:00:05Z',
    photos: [],
    texts: [],
    shapes: [],
    ...overrides,
  };
}
