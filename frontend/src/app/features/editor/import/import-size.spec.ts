import { SourceAsset } from '../../../core/models/source';
import {
  readStoredSize,
  storeSize,
  supportsOriginalSize,
  withinOriginalPixelLimit,
} from './import-size';

const asset = (width: number, height: number, mimeType = 'image/jpeg') =>
  ({ id: 'a', fileName: 'a', width, height, mimeType }) as SourceAsset;

describe('original size of an import', () => {
  // Server: at most 60 000 000 pixels (imaging.MaxPixels).
  it.each([
    [10_000, 6000, true],
    [60_000_001, 1, false],
    [60_000_000, 1, true],
    [10_000, 6001, false],
    [0, 5000, true],
    [0, 0, true],
  ])('%d × %d px: %s', (width, height, expected) => {
    expect(withinOriginalPixelLimit(asset(width, height))).toBe(expected);
    expect(supportsOriginalSize(asset(width, height))).toBe(expected);
  });

  it.each([
    ['image/avif', false],
    ['image/gif', false],
    ['image/bmp', false],
    ['IMAGE/GIF', false],
    ['image/heic', true],
    ['image/x-canon-cr2', true],
    ['image/png', true],
    ['', true],
  ])('Immich type "%s": %s', (mimeType, expected) => {
    expect(supportsOriginalSize(asset(100, 100, mimeType))).toBe(expected);
  });
});

describe('stored import size', () => {
  it('is the preview without a choice, then the last choice', () => {
    expect(readStoredSize()).toBe('preview');
    storeSize('original');
    expect(readStoredSize()).toBe('original');
    storeSize('preview');
    expect(readStoredSize()).toBe('preview');
  });

  it('is the preview for an invalid stored value', () => {
    storeSize('huge' as never);

    expect(readStoredSize()).toBe('preview');
  });
});
