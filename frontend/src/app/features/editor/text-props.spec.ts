import { collageText, textProps } from '../../../testing/builders';
import { deepFreeze } from '../../../testing/helpers';
import { CollageText } from '../../core/models/text';
import { isBlankText, newTextProps, normalizeText } from './text-props';

const defaultGradient = {
  kind: 'linear',
  from: '#ffffff',
  to: '#000000',
  angleDeg: 180,
  startPercent: 0,
  endPercent: 100,
  xPercent: 50,
  yPercent: 50,
};
const defaultImageFill = {
  photoId: null,
  zoom: 1,
  xPercent: 50,
  yPercent: 50,
  opacityPercent: 100,
  blurMm: 0,
};

/** A text as the server sends it: the stored JSON, whatever it contains. */
function stored(props: object): CollageText {
  return deepFreeze({ id: 't1', props } as CollageText);
}

describe('normalizeText', () => {
  it('keeps every valid value', () => {
    const text = deepFreeze(
      collageText('t1', {
        fillType: 'image',
        color: '#01020380',
        gradient: { ...textProps().gradient, kind: 'radial', startPercent: 20, endPercent: 60 },
        imageFill: {
          photoId: 4,
          zoom: 2,
          xPercent: 0,
          yPercent: 100,
          opacityPercent: 0,
          blurMm: 1.5,
        },
        backdropBlurMm: 3,
        rotationDeg: -30,
      }),
    );

    expect(normalizeText(text)).toEqual(text);
  });

  it('completes a text from before gradients, image fills and blur existed', () => {
    const { fillType, gradient, imageFill, backdropBlurMm, ...old } = textProps();
    expect([fillType, gradient, imageFill, backdropBlurMm]).not.toContain(undefined);

    expect(normalizeText(stored(old)).props).toEqual({
      ...old,
      fillType: 'color',
      gradient: defaultGradient,
      imageFill: defaultImageFill,
      backdropBlurMm: 0,
    });
  });

  it('replaces damaged fill and blur values', () => {
    const damaged = {
      ...textProps(),
      fillType: 'pattern',
      color: 5,
      gradient: { kind: 'conic', from: null, startPercent: 90, endPercent: 10, xPercent: 500 },
      imageFill: { photoId: '4', zoom: NaN, xPercent: null },
      backdropBlurMm: '2',
    };

    expect(normalizeText(stored(damaged)).props).toEqual({
      ...textProps(),
      fillType: 'color',
      color: '#000000',
      gradient: { ...defaultGradient, startPercent: 90, endPercent: 90, xPercent: 100 },
      imageFill: defaultImageFill,
      backdropBlurMm: 0,
    });
  });
});

describe('normalizeText: text of a foreign package', () => {
  // The import takes each JSON object as props of a text.
  it('completes a text without position, shadow and outline', () => {
    const { props } = normalizeText(stored({ text: 'Hi' }));

    expect(props.text).toBe('Hi');
    for (const key of ['cxMm', 'cyMm', 'widthMm', 'rotationDeg', 'z', 'fontSizePt'] as const) {
      expect(Number.isFinite(props[key]), key).toBe(true);
    }
    // `spreadMm` is optional and not used by texts.
    expect(props.shadow).toMatchObject({
      enabled: expect.any(Boolean),
      color: expect.any(String),
      blurMm: expect.any(Number),
      offsetXMm: expect.any(Number),
      offsetYMm: expect.any(Number),
      opacity: expect.any(Number),
    });
    expect(props.outline).toEqual({
      enabled: expect.any(Boolean),
      color: expect.any(String),
      widthMm: expect.any(Number),
    });
  });

  it('replaces damaged values and keeps the valid ones beside them', () => {
    const { props } = normalizeText(
      stored({
        ...textProps(),
        text: 5,
        fontFamily: 'Comic Sans',
        fontSizePt: '24',
        align: 'justify',
        bold: 'yes',
        cxMm: NaN,
        cyMm: 12,
        shadow: 'dark',
        outline: { enabled: true, color: 7, widthMm: 2 },
      }),
    );

    expect(props).toMatchObject({
      text: '',
      fontFamily: 'Inter',
      fontSizePt: 24,
      align: 'center',
      bold: false,
      cxMm: 0,
      cyMm: 12,
      shadow: { enabled: false },
      outline: { enabled: true, color: '#ffffff', widthMm: 2 },
    });
  });
});

describe('newTextProps', () => {
  it('is half as wide as the page and in its middle', () => {
    const props = newTextProps('Hi\nyou', { widthMm: 300, heightMm: 100 }, 7);

    expect(props).toMatchObject({
      text: 'Hi\nyou',
      cxMm: 150,
      cyMm: 50,
      widthMm: 150,
      rotationDeg: 0,
      z: 7,
      fontFamily: 'Inter',
      fontSizePt: 24,
      align: 'center',
      fillType: 'color',
      color: '#000000',
      backdropBlurMm: 0,
    });
    expect(props.shadow.enabled).toBe(false);
    expect(props.outline.enabled).toBe(false);
  });
});

describe('isBlankText', () => {
  it.each(['', ' ', ' \n\t\r\n ', '\u00a0'])('is true for %j', (text) => {
    expect(isBlankText(textProps({ text }))).toBe(true);
  });

  it.each(['a', '\n.\n', '0'])('is false for %j', (text) => {
    expect(isBlankText(textProps({ text }))).toBe(false);
  });
});
