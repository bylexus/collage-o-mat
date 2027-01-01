import { fromDisplayLength, toDisplayLength, toDisplayLimits } from './length-unit';

const mm = { unit: 'mm', dpi: 300 } as const;
const px = { unit: 'px', dpi: 300 } as const;

describe('display length', () => {
  it('shows mm unchanged', () => {
    expect(toDisplayLength(12.345678, mm)).toBe(12.345678);
    expect(fromDisplayLength(12.345678, mm)).toBe(12.345678);
  });

  it('shows whole pixels at the DPI', () => {
    expect(toDisplayLength(25.4, px)).toBe(300);
    // 10 mm = 118.11 px
    expect(toDisplayLength(10, px)).toBe(118);
    expect(toDisplayLength(-10, px)).toBe(-118);
  });

  it('stores pixels as mm with 3 decimals', () => {
    // 1 px = 0.084666... mm
    expect(fromDisplayLength(1, px)).toBe(0.085);
    expect(fromDisplayLength(300, px)).toBe(25.4);
  });

  it('gives the same pixels after px → mm → px', () => {
    for (const dpi of [72, 300, 1200, 25_400]) {
      const unit = { unit: 'px', dpi } as const;
      for (let value = 0; value <= 3000; value += 7) {
        expect(toDisplayLength(fromDisplayLength(value, unit), unit)).toBe(value);
      }
    }
  });
});

describe('toDisplayLimits', () => {
  const limits = { min: 0.5, max: 50, step: 0.5 };

  it('keeps mm limits', () => {
    expect(toDisplayLimits(limits, mm)).toEqual(limits);
  });

  it('gives whole pixel limits', () => {
    // 0.5 mm = 5.9 px, 50 mm = 590.55 px
    expect(toDisplayLimits(limits, px)).toEqual({ min: 6, max: 591, step: 1, integer: true });
  });
});
