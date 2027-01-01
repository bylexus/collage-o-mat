// Overlay text props: defaults of a new text and completion of loaded ones. Pure functions: no Angular, no DOM.
import {
  asRecord,
  booleanOr,
  defaultImageFill,
  defaultPositionedGradient,
  normalizeElementFill,
  normalizeShadow,
  numberOr,
  oneOf,
  PageSize,
  stringOr,
} from '../../core/models/collage';
import type { Shadow } from '../../core/models/shadow';
import {
  CollageText,
  TEXT_FONT_FAMILIES,
  TextFontFamily,
  TextOutline,
  TextProps,
} from '../../core/models/text';

/** Width of the text box of a new text as part of the page width. */
const NEW_TEXT_WIDTH_RATIO = 0.5;
const DEFAULT_FONT_FAMILY: TextFontFamily = 'Inter';
const DEFAULT_FONT_SIZE_PT = 24;
/** Box width of a loaded text without a valid width. */
const FALLBACK_WIDTH_MM = 50;

/**
 * Props of a new text: the given text in Inter 24 pt, black, centred; the box is half the page
 * width wide and centred on the page, not rotated; shadow and outline off (with useful values for
 * when they are switched on).
 */
export function newTextProps(text: string, page: PageSize, z: number): TextProps {
  return {
    text,
    fontFamily: DEFAULT_FONT_FAMILY,
    fontSizePt: DEFAULT_FONT_SIZE_PT,
    fillType: 'color',
    color: '#000000',
    gradient: defaultPositionedGradient(),
    imageFill: defaultImageFill(),
    bold: false,
    italic: false,
    align: 'center',
    cxMm: page.widthMm / 2,
    cyMm: page.heightMm / 2,
    widthMm: page.widthMm * NEW_TEXT_WIDTH_RATIO,
    rotationDeg: 0,
    z,
    shadow: defaultTextShadow(),
    outline: defaultTextOutline(),
    backdropBlurMm: 0,
  };
}

function defaultTextShadow(): Shadow {
  return {
    enabled: false,
    color: '#000000',
    blurMm: 1,
    offsetXMm: 0.5,
    offsetYMm: 0.5,
    opacity: 0.5,
  };
}

function defaultTextOutline(): TextOutline {
  return { enabled: false, color: '#ffffff', widthMm: 0.3 };
}

/**
 * The text as loaded, with every missing or invalid value replaced by a default (the stored JSON is
 * not checked field by field, and older saved texts do not have all values).
 */
export function normalizeText(text: CollageText): CollageText {
  const source = asRecord(text.props);
  const outline = asRecord(source['outline']);
  const fallbackOutline = defaultTextOutline();
  const props: TextProps = {
    ...normalizeElementFill(source, {
      fillType: 'color',
      color: '#000000',
      gradient: defaultPositionedGradient(),
      imageFill: defaultImageFill(),
    }),
    text: stringOr(source['text'], ''),
    fontFamily: oneOf(source['fontFamily'], TEXT_FONT_FAMILIES, DEFAULT_FONT_FAMILY),
    fontSizePt: numberOr(source['fontSizePt'], DEFAULT_FONT_SIZE_PT),
    bold: booleanOr(source['bold'], false),
    italic: booleanOr(source['italic'], false),
    align: oneOf(source['align'], ['left', 'center', 'right'], 'center'),
    cxMm: numberOr(source['cxMm'], 0),
    cyMm: numberOr(source['cyMm'], 0),
    widthMm: numberOr(source['widthMm'], FALLBACK_WIDTH_MM),
    rotationDeg: numberOr(source['rotationDeg'], 0),
    z: numberOr(source['z'], 0),
    shadow: normalizeShadow(source['shadow'], defaultTextShadow()),
    outline: {
      enabled: booleanOr(outline['enabled'], fallbackOutline.enabled),
      color: stringOr(outline['color'], fallbackOutline.color),
      widthMm: numberOr(outline['widthMm'], fallbackOutline.widthMm),
    },
    backdropBlurMm: numberOr(source['backdropBlurMm'], 0),
  };
  return { id: text.id, props };
}

/** True if the text has no visible characters (such a text is deleted on commit). */
export function isBlankText(props: TextProps): boolean {
  return props.text.trim() === '';
}
