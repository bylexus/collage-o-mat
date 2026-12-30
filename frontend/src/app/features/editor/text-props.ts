// Overlay text props: defaults of a new text and completion of loaded ones. Pure functions: no Angular, no DOM.
import {
  defaultImageFill,
  defaultPositionedGradient,
  normalizeElementFill,
  numberOr,
  PageSize,
} from '../../core/models/collage';
import type { CollageText, TextProps } from '../../core/models/text';

/** Width of the text box of a new text as part of the page width. */
const NEW_TEXT_WIDTH_RATIO = 0.5;

/**
 * Props of a new text: the given text in Inter 24 pt, black, centred; the box is half the page
 * width wide and centred on the page, not rotated; shadow and outline off (with useful values for
 * when they are switched on).
 */
export function newTextProps(text: string, page: PageSize, z: number): TextProps {
  return {
    text,
    fontFamily: 'Inter',
    fontSizePt: 24,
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
    shadow: {
      enabled: false,
      color: '#000000',
      blurMm: 1,
      offsetXMm: 0.5,
      offsetYMm: 0.5,
      opacity: 0.5,
    },
    outline: { enabled: false, color: '#ffffff', widthMm: 0.3 },
    backdropBlurMm: 0,
  };
}

/**
 * The text as loaded, with the values that older saved texts do not have: a missing or invalid
 * `backdropBlurMm` is 0 (no blur), a missing or invalid fill value gives a solid black fill or the
 * default gradient or image fill value.
 */
export function normalizeText(text: CollageText): CollageText {
  const { props } = text;
  const fill = normalizeElementFill(props, {
    fillType: 'color',
    color: '#000000',
    gradient: defaultPositionedGradient(),
    imageFill: defaultImageFill(),
  });
  return {
    ...text,
    props: { ...props, ...fill, backdropBlurMm: numberOr(props.backdropBlurMm, 0) },
  };
}

/** True if the text has no visible characters (such a text is deleted on commit). */
export function isBlankText(props: TextProps): boolean {
  return props.text.trim() === '';
}
