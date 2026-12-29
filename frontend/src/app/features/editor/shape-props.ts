// Shape props: defaults of a new shape, completion of loaded ones and comparisons. Pure functions:
// no Angular, no DOM.
import {
  asRecord,
  booleanOr,
  defaultGradient,
  defaultImageFill,
  defaultPositionedGradient,
  normalizeElementFill,
  normalizeFill,
  normalizeShadow,
  numberOr,
  oneOf,
  PageSize,
  RadiusSettings,
} from '../../core/models/collage';
import type { Shadow } from '../../core/models/shadow';
import {
  CollageShape,
  SHAPE_FORM_LIMITS,
  SHAPE_KINDS,
  ShapeBorder,
  ShapeForm,
  ShapeKind,
  ShapeProps,
} from '../../core/models/shape';
import { sameElementFill, sameFill } from './fill';
import { clamp } from './geometry/numbers';
import { regularRatio } from './geometry/shape-contour';
import { sameShadow } from './shadow';

/** Width of a new shape as part of the shorter page side. */
const NEW_SHAPE_WIDTH_RATIO = 0.3;
/** Fill colour of a new shape. */
const NEW_SHAPE_COLOR = '#9e9e9e';
/** Box side of a loaded shape without a valid size. */
const FALLBACK_SIZE_MM = 50;

/**
 * Props of a new shape: circle, square or five-pointed star (regular), grey, 30 % of the shorter
 * page side wide, centred on the page, not rotated; border and shadow off (with useful values for
 * when they are switched on).
 */
export function newShapeProps(kind: ShapeKind, page: PageSize, z: number): ShapeProps {
  const form = newShapeForm(kind);
  const widthMm = Math.min(page.widthMm, page.heightMm) * NEW_SHAPE_WIDTH_RATIO;
  return {
    form,
    radius: defaultRadius(),
    cxMm: page.widthMm / 2,
    cyMm: page.heightMm / 2,
    widthMm,
    heightMm: widthMm / regularRatio(form),
    rotationDeg: 0,
    z,
    fillType: 'color',
    color: NEW_SHAPE_COLOR,
    gradient: defaultPositionedGradient(),
    imageFill: defaultImageFill(),
    border: defaultShapeBorder(),
    shadow: defaultShapeShadow(),
    backdropBlurMm: 0,
  };
}

/** Start values of a form of the type. */
function newShapeForm(kind: ShapeKind): ShapeForm {
  const { corners, spikes, depthPercent } = SHAPE_FORM_LIMITS;
  switch (kind) {
    case 'oval':
      return { kind };
    case 'polygon':
      return { kind, corners: corners.initial };
    case 'star':
      return { kind, spikes: spikes.initial, depthPercent: depthPercent.initial };
  }
}

function defaultRadius(): RadiusSettings {
  return { sizeMode: 'relative', sizeMm: 0, sizePercent: 0 };
}

function defaultShapeBorder(): ShapeBorder {
  return {
    enabled: false,
    widthMm: 3,
    fillType: 'color',
    color: '#ffffff',
    gradient: defaultGradient(),
  };
}

function defaultShapeShadow(): Shadow {
  return {
    enabled: false,
    color: '#000000',
    blurMm: 3,
    spreadMm: 0,
    offsetXMm: 1.5,
    offsetYMm: 1.5,
    opacity: 0.4,
  };
}

/**
 * The shape as loaded, with every missing or invalid value replaced by a default (the stored JSON
 * is not checked field by field). An unknown form type gives an oval; corners, spikes and depth are
 * limited to `SHAPE_FORM_LIMITS`.
 */
export function normalizeShape(shape: CollageShape): CollageShape {
  const source = asRecord(shape.props);
  const radius = asRecord(source['radius']);
  const border = asRecord(source['border']);
  const fallbackRadius = defaultRadius();
  const fallbackBorder = defaultShapeBorder();
  const props: ShapeProps = {
    ...normalizeElementFill(source, {
      fillType: 'color',
      color: NEW_SHAPE_COLOR,
      gradient: defaultPositionedGradient(),
      imageFill: defaultImageFill(),
    }),
    form: normalizeForm(source['form']),
    radius: {
      sizeMode: oneOf(radius['sizeMode'], ['fixed', 'relative'], fallbackRadius.sizeMode),
      sizeMm: numberOr(radius['sizeMm'], fallbackRadius.sizeMm),
      sizePercent: numberOr(radius['sizePercent'], fallbackRadius.sizePercent),
    },
    cxMm: numberOr(source['cxMm'], 0),
    cyMm: numberOr(source['cyMm'], 0),
    widthMm: numberOr(source['widthMm'], FALLBACK_SIZE_MM),
    heightMm: numberOr(source['heightMm'], FALLBACK_SIZE_MM),
    rotationDeg: numberOr(source['rotationDeg'], 0),
    z: numberOr(source['z'], 0),
    border: {
      ...normalizeFill(border, fallbackBorder),
      enabled: booleanOr(border['enabled'], fallbackBorder.enabled),
      widthMm: numberOr(border['widthMm'], fallbackBorder.widthMm),
    },
    shadow: normalizeShadow(source['shadow'], defaultShapeShadow()),
    backdropBlurMm: numberOr(source['backdropBlurMm'], 0),
  };
  return { id: shape.id, props };
}

function normalizeForm(raw: unknown): ShapeForm {
  const source = asRecord(raw);
  const { corners, spikes, depthPercent } = SHAPE_FORM_LIMITS;
  const limited = (value: unknown, limits: { min: number; max: number; initial: number }) =>
    clamp(numberOr(value, limits.initial), limits.min, limits.max);
  switch (oneOf(source['kind'], SHAPE_KINDS, 'oval')) {
    case 'oval':
      return { kind: 'oval' };
    case 'polygon':
      return { kind: 'polygon', corners: Math.round(limited(source['corners'], corners)) };
    case 'star':
      return {
        kind: 'star',
        spikes: Math.round(limited(source['spikes'], spikes)),
        depthPercent: limited(source['depthPercent'], depthPercent),
      };
  }
}

/** Relative difference of the box ratio up to which a box counts as regular. */
const REGULAR_RATIO_TOLERANCE = 0.01;

/**
 * The props with another form. A box with the regular ratio of the old form gets the regular ratio
 * of the new one (width and centre stay, the height follows); every other box stays.
 */
export function withShapeForm(props: ShapeProps, form: ShapeForm): ShapeProps {
  if (sameShapeForm(props.form, form)) {
    return props;
  }
  const { widthMm, heightMm } = props;
  const regular =
    Math.abs(widthMm / heightMm / regularRatio(props.form) - 1) <= REGULAR_RATIO_TOLERANCE;
  return regular ? { ...props, form, heightMm: widthMm / regularRatio(form) } : { ...props, form };
}

/** True if both props have the same values. */
export function sameShapeProps(a: ShapeProps, b: ShapeProps): boolean {
  return (
    a === b ||
    (sameShapeForm(a.form, b.form) &&
      a.radius.sizeMode === b.radius.sizeMode &&
      a.radius.sizeMm === b.radius.sizeMm &&
      a.radius.sizePercent === b.radius.sizePercent &&
      a.cxMm === b.cxMm &&
      a.cyMm === b.cyMm &&
      a.widthMm === b.widthMm &&
      a.heightMm === b.heightMm &&
      a.rotationDeg === b.rotationDeg &&
      a.z === b.z &&
      sameElementFill(a, b) &&
      a.border.enabled === b.border.enabled &&
      a.border.widthMm === b.border.widthMm &&
      sameFill(a.border, b.border) &&
      sameShadow(a.shadow, b.shadow) &&
      a.backdropBlurMm === b.backdropBlurMm)
  );
}

/** True if both forms are the same type with the same values. */
export function sameShapeForm(a: ShapeForm, b: ShapeForm): boolean {
  switch (a.kind) {
    case 'oval':
      return b.kind === 'oval';
    case 'polygon':
      return b.kind === 'polygon' && a.corners === b.corners;
    case 'star':
      return b.kind === 'star' && a.spikes === b.spikes && a.depthPercent === b.depthPercent;
  }
}
