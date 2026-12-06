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
