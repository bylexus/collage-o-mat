import {
  bytesToGb,
  formatGb,
  formatStorageLimit,
  formatStorageSize,
  gbToBytes,
} from './storage-size';

describe('storage sizes', () => {
  it('converts GB with 1 GB = 10^9 bytes, to whole bytes', () => {
    expect(gbToBytes(1.5)).toBe(1_500_000_000);
    expect(gbToBytes(0.1)).toBe(100_000_000);
    expect(gbToBytes(0.000_000_000_6)).toBe(1);
    expect(bytesToGb(2_500_000_000)).toBe(2.5);
    expect(gbToBytes(bytesToGb(1_234_567_891))).toBe(1_234_567_891);
  });

  it.each([
    [0, '0 GB'],
    [1, '< 0.01 GB'],
    [4_999_999, '< 0.01 GB'],
    [5_000_000, '0.01 GB'],
    [1_234_000_000, '1.23 GB'],
    [2_000_000_000, '2 GB'],
  ])('formats %d bytes in GB', (bytes, text) => {
    expect(formatGb(bytes)).toBe(text);
  });

  it.each([
    [0, '0 MB'],
    [24_600_000, '24.6 MB'],
    [999_000_000, '999 MB'],
    [1_000_000_000, '1 GB'],
  ])('formats %d bytes in MB below 1 GB, else in GB', (bytes, text) => {
    expect(formatStorageSize(bytes)).toBe(text);
  });

  it('shows the limit 0 as no limit', () => {
    expect(formatStorageLimit(2_000_000_000)).toBe('2 GB');
    expect(formatStorageLimit(0)).not.toMatch(/\d/);
  });
});
