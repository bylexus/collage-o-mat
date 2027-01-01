import { textProps } from '../../../testing/builders';
import {
  defaultGradient,
  defaultImageFill,
  ElementFillSettings,
  FillSettings,
} from '../../core/models/collage';
import {
  colorOpacityPercent,
  colorRgb,
  fillWithoutImage,
  hasImageFill,
  isElementFillTransparent,
  isFillTransparent,
  joinColorAlpha,
} from './fill';

describe('colour strings', () => {
  it.each([
    ['#a1b2c3', '#a1b2c3', 100],
    ['#A1B2C3', '#a1b2c3', 100],
    ['#a1b2c3ff', '#a1b2c3', 100],
    ['#a1b2c300', '#a1b2c3', 0],
    // 0x80 = 128 of 255
    ['#A1B2C380', '#a1b2c3', 50],
    // No hex colour with 6 or 8 digits: unchanged and opaque.
    ['#abc', '#abc', 100],
    ['#a1b2c3f', '#a1b2c3f', 100],
    ['red', 'red', 100],
    ['rgba(0,0,0,0)', 'rgba(0,0,0,0)', 100],
    ['', '', 100],
  ])('reads %j', (value, rgb, opacity) => {
    expect(colorRgb(value)).toBe(rgb);
    expect(colorOpacityPercent(value)).toBe(opacity);
  });

  it.each([
    ['#A1B2C3', 100, '#a1b2c3'],
    ['#a1b2c3', 0, '#a1b2c300'],
    // 50 % of 255 = 127.5 → 128
    ['#a1b2c3', 50, '#a1b2c380'],
    ['#a1b2c3', 1, '#a1b2c303'],
    // The old alpha part is replaced.
    ['#a1b2c310', 100, '#a1b2c3'],
    ['#a1b2c310', 0, '#a1b2c300'],
    ['#a1b2c3', -5, '#a1b2c300'],
    ['#a1b2c3', 150, '#a1b2c3'],
  ])('joins %s and %d %%', (rgb, opacity, expected) => {
    expect(joinColorAlpha(rgb, opacity)).toBe(expected);
  });

  it('gives back each opacity in whole percent', () => {
    for (let percent = 0; percent <= 100; percent++) {
      expect(colorOpacityPercent(joinColorAlpha('#a1b2c3', percent))).toBe(percent);
    }
  });
});

describe('isFillTransparent', () => {
  const fill = (values: Partial<FillSettings>): FillSettings => ({
    fillType: 'color',
    color: '#ffffff',
    gradient: defaultGradient(),
    ...values,
  });
  const clear = '#ffffff80';

  it('looks only at the colours in use', () => {
    expect(isFillTransparent(fill({}))).toBe(false);
    expect(isFillTransparent(fill({ color: clear }))).toBe(true);
    expect(isFillTransparent(fill({ fillType: 'gradient', color: clear }))).toBe(false);
    expect(isFillTransparent(fill({ gradient: { ...defaultGradient(), from: clear } }))).toBe(
      false,
    );
    for (const part of ['from', 'to']) {
      const gradient = { ...defaultGradient(), [part]: clear };
      expect(isFillTransparent(fill({ fillType: 'gradient', gradient }))).toBe(true);
    }
  });
});

describe('fill of an element', () => {
  const fill = (values: Partial<ElementFillSettings>): ElementFillSettings => textProps(values);
  const photo = { ...defaultImageFill(), photoId: 3 };

  it('has an image only with the type image and a photo', () => {
    expect(hasImageFill(fill({ fillType: 'image', imageFill: photo }))).toBe(true);
    expect(hasImageFill(fill({ fillType: 'image' }))).toBe(false);
    expect(hasImageFill(fill({ fillType: 'color', imageFill: photo }))).toBe(false);
  });

  it('shows the solid colour while there is no image', () => {
    expect(fillWithoutImage(fill({ fillType: 'image' })).fillType).toBe('color');
    expect(fillWithoutImage(fill({ fillType: 'gradient' })).fillType).toBe('gradient');
  });

  it('is transparent by the opacity of the image, or by the colour without an image', () => {
    const clear = '#ffffff80';
    const clearPhoto = { ...photo, opacityPercent: 99 };

    expect(isElementFillTransparent(fill({ fillType: 'image', imageFill: clearPhoto }))).toBe(true);
    expect(
      isElementFillTransparent(fill({ fillType: 'image', imageFill: photo, color: clear })),
    ).toBe(false);
    expect(isElementFillTransparent(fill({ fillType: 'image', color: clear }))).toBe(true);
    expect(isElementFillTransparent(fill({ fillType: 'color', imageFill: clearPhoto }))).toBe(
      false,
    );
  });
});
