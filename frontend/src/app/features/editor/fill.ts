// Comparisons and colours of a fill (solid colour, gradient or image) and colour strings with alpha. Pure functions: no Angular, no Konva.
import type {
  FillSettings,
  GradientSettings,
  ImageFillSettings,
  ElementFillSettings,
  PaintFill,
  PositionedGradientSettings,
} from '../../core/models/collage';

/** The colours in use: the solid colour, or From and To of the gradient. */
function fillColors(fill: FillSettings): string[] {
  return fill.fillType === 'gradient' ? [fill.gradient.from, fill.gradient.to] : [fill.color];
}

/** True if a colour in use is not opaque. */
export function isFillTransparent(fill: FillSettings): boolean {
  return fillColors(fill).some((color) => colorOpacityPercent(color) < 100);
}

/**
 * Strength of the frosted glass behind `fill` as a black gradient (its alpha is the strength), or
 * `null` if the glass has full strength everywhere: a solid colour, or From and To with the same
 * opacity. The glass fades with the colour: full strength at the more opaque colour, and at the other
 * one the ratio of both opacities, so it is not visible where the colour is fully transparent.
 */
export function glassFade(fill: PaintFill): PaintFill | null {
  if (fill.fillType !== 'gradient') {
    return null;
  }
  const from = colorOpacityPercent(fill.gradient.from);
  const to = colorOpacityPercent(fill.gradient.to);
  if (from === to) {
    return null;
  }
  const max = Math.max(from, to);
  const strength = (percent: number) => joinColorAlpha('#000000', (percent / max) * 100);
  return {
    fillType: 'gradient',
    color: '#000000',
    gradient: { ...fill.gradient, from: strength(from), to: strength(to) },
  };
}

/** True if all values of the gradients are equal. */
function sameGradient(a: GradientSettings, b: GradientSettings): boolean {
  return a.kind === b.kind && a.from === b.from && a.to === b.to && a.angleDeg === b.angleDeg;
}

/** True if all values of the gradients and their positions are equal. */
function samePositionedGradient(
  a: PositionedGradientSettings,
  b: PositionedGradientSettings,
): boolean {
  return (
    sameGradient(a, b) &&
    a.startPercent === b.startPercent &&
    a.endPercent === b.endPercent &&
    a.xPercent === b.xPercent &&
    a.yPercent === b.yPercent
  );
}

/** True if type, colour and gradient are equal (also the values that are not in use). */
export function sameFill(a: FillSettings, b: FillSettings): boolean {
  return a.fillType === b.fillType && a.color === b.color && sameGradient(a.gradient, b.gradient);
}

/**
 * The fill of a text without its image: the colour or gradient in use, or the solid colour for the
 * type `image` (drawn while there is no image).
 */
export function fillWithoutImage(fill: ElementFillSettings): PaintFill {
  const { fillType, color, gradient } = fill;
  return { fillType: fillType === 'image' ? 'color' : fillType, color, gradient };
}

/** True if the type is `image` and a photo is selected. */
export function hasImageFill(fill: ElementFillSettings): boolean {
  return fill.fillType === 'image' && fill.imageFill.photoId !== null;
}

/**
 * True if something shows through the letters: the image in use, or without an image a colour in
 * use, is not opaque.
 */
export function isElementFillTransparent(fill: ElementFillSettings): boolean {
  return hasImageFill(fill)
    ? fill.imageFill.opacityPercent < 100
    : isFillTransparent(fillWithoutImage(fill));
}

/** True if all values of the image fills are equal. */
function sameImageFill(a: ImageFillSettings, b: ImageFillSettings): boolean {
  return (
    a.photoId === b.photoId &&
    a.zoom === b.zoom &&
    a.xPercent === b.xPercent &&
    a.yPercent === b.yPercent &&
    a.opacityPercent === b.opacityPercent &&
    a.blurMm === b.blurMm
  );
}

/** True if all values of the text fills are equal (also the values that are not in use). */
export function sameElementFill(a: ElementFillSettings, b: ElementFillSettings): boolean {
  return (
    a.fillType === b.fillType &&
    a.color === b.color &&
    samePositionedGradient(a.gradient, b.gradient) &&
    sameImageFill(a.imageFill, b.imageFill)
  );
}

/** Colour string as stored: `#rrggbb` (opaque) or `#rrggbbaa` (CSS Color 4 hex with alpha). */
const HEX_COLOR = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;

/** Colour of a colour string without the alpha part: `#rrggbb` (lower case); `value` if not a hex colour. */
export function colorRgb(value: string): string {
  const match = HEX_COLOR.exec(value);
  return match ? `#${match[1].toLowerCase()}` : value;
}

/** Opacity of a colour string in % (0–100, rounded): 100 without an alpha part or for a non-hex value. */
export function colorOpacityPercent(value: string): number {
  const alpha = HEX_COLOR.exec(value)?.[2];
  return alpha ? Math.round((parseInt(alpha, 16) / 255) * 100) : 100;
}

/**
 * Colour string of `rgb` (`#rrggbb`) and an opacity in % (clamped to 0–100): `#rrggbb` at 100 %,
 * else `#rrggbbaa` (lower case).
 */
export function joinColorAlpha(rgb: string, opacityPercent: number): string {
  const base = colorRgb(rgb);
  const percent = Math.min(100, Math.max(0, Math.round(opacityPercent)));
  if (percent >= 100) {
    return base;
  }
  const alpha = Math.round((percent / 100) * 255);
  return `${base}${alpha.toString(16).padStart(2, '0')}`;
}
