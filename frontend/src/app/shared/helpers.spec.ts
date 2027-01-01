import { newUuid, nextPaint, sameData } from './helpers';

describe('newUuid', () => {
  it('gives different UUIDs of version 4', () => {
    const ids = Array.from({ length: 200 }, newUuid);

    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(new Set(ids).size).toBe(200);
  });

  it.each([
    [0x00, '00000000-0000-4000-8000-000000000000'],
    [0xff, 'ffffffff-ffff-4fff-bfff-ffffffffffff'],
  ])('works without randomUUID (plain HTTP), with the random bytes %d', (byte, expected) => {
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(byte) });

    expect(newUuid()).toBe(expected);
  });
});

describe('sameData', () => {
  it.each<[string, unknown, unknown]>([
    ['simple values', 'a', 'a'],
    ['NaN', { a: NaN }, { a: NaN }],
    ['nested objects', { a: { b: [1, { c: null }] } }, { a: { b: [1, { c: null }] } }],
    ['another key order', { a: 1, b: 2 }, { b: 2, a: 1 }],
    ['a missing key and undefined', { a: 1, b: undefined }, { a: 1 }],
  ])('is true for %s', (_name, a, b) => {
    expect(sameData(a, b)).toBe(true);
    expect(sameData(b, a)).toBe(true);
  });

  it.each<[string, unknown, unknown]>([
    ['another value', { a: 1 }, { a: 2 }],
    ['another type', { a: 1 }, { a: '1' }],
    ['a missing key', { a: 1, b: 2 }, { a: 1 }],
    ['a missing key and null', { a: null }, {}],
    ['another nested value', { a: { b: [1, 2] } }, { a: { b: [1, 3] } }],
    ['another array order', [1, 2], [2, 1]],
    ['a longer array', [1, 2], [1, 2, 3]],
    ['null and an object', null, {}],
    ['a simple value and an object', 5, {}],
    ['0 and false', 0, false],
  ])('is false for %s', (_name, a, b) => {
    expect(sameData(a, b)).toBe(false);
    expect(sameData(b, a)).toBe(false);
  });
});

describe('nextPaint', () => {
  it('does not wait for ever in a hidden tab, which gets no animation frames', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const done = vi.fn();
    void nextPaint().then(done);

    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalled();
  });
});
