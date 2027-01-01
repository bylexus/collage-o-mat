import { photoProps, shadow, textProps } from '../../../testing/builders';
import { Shadow } from '../../core/models/shadow';
import { effectiveShadow, hasShadowOverride, sameElementProps, sameShadow } from './shadow';

describe('sameShadow', () => {
  it('reads a missing spread as 0', () => {
    const { spreadMm: _spread, ...old } = shadow();

    expect(sameShadow(old, shadow({ spreadMm: 0 }))).toBe(true);
    expect(sameShadow(shadow({ spreadMm: 0 }), old)).toBe(true);
    expect(sameShadow(old, shadow({ spreadMm: 1 }))).toBe(false);
  });

  it.each<Partial<Shadow>>([
    { enabled: false },
    { color: '#000000' },
    { blurMm: 9 },
    { offsetXMm: 9 },
    { offsetYMm: 9 },
    { opacity: 0.9 },
  ])('sees the other value %j', (change) => {
    expect(sameShadow(shadow(), shadow(change))).toBe(false);
  });
});

describe('sameElementProps', () => {
  it('compares all values, with the rule of the spread', () => {
    const { spreadMm: _spread, ...old } = shadow();

    expect(
      sameElementProps(textProps({ shadow: old }), textProps({ shadow: shadow({ spreadMm: 0 }) })),
    ).toBe(true);
    expect(sameElementProps(textProps(), textProps({ cxMm: 1 }))).toBe(false);
    expect(sameElementProps(textProps(), textProps({ shadow: shadow({ blurMm: 9 }) }))).toBe(false);
  });
});

describe('shadow of a photo', () => {
  it('wins over the shadow of the collage, also if it is switched off', () => {
    const own = shadow({ enabled: false });

    expect(effectiveShadow(photoProps({ shadow: own }), shadow())).toEqual(own);
    expect(hasShadowOverride(photoProps({ shadow: own }))).toBe(true);
  });

  it.each([undefined, null])('is the shadow of the collage for %s', (own) => {
    expect(effectiveShadow(photoProps({ shadow: own }), shadow())).toEqual(shadow());
    expect(hasShadowOverride(photoProps({ shadow: own }))).toBe(false);
  });
});
