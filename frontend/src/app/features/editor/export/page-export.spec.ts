import { exportMimeType, exportPixelSize, fitsSideLimit } from './page-export';

describe('exportPixelSize', () => {
  it.each([
    // A4: 210 / 25.4 · 300 = 2480.3, 297 / 25.4 · 300 = 3507.9
    [210, 297, 300, 2480, 3508],
    [25.4, 50.8, 72, 72, 144],
    // 354.33 and 199.3
    [30, 16.875, 300, 354, 199],
  ])('%d × %d mm at %d DPI', (widthMm, heightMm, dpi, widthPx, heightPx) => {
    expect(exportPixelSize({ widthMm, heightMm }, dpi)).toEqual({ widthPx, heightPx });
  });
});

describe('fitsSideLimit', () => {
  it.each([
    [16_384, 16_384, true],
    [16_385, 10, false],
    [10, 16_385, false],
  ])('%d × %d px: %s', (widthPx, heightPx, expected) => {
    expect(fitsSideLimit({ widthPx, heightPx })).toBe(expected);
  });
});

describe('exportMimeType', () => {
  it('has a type that the browser can encode', () => {
    expect(exportMimeType('png')).toBe('image/png');
    expect(exportMimeType('jpg')).toBe('image/jpeg');
  });
});
