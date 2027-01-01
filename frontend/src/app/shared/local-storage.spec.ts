import { readStored, writeStored } from './local-storage';

describe('local storage', () => {
  it('reads a stored value, and null for a missing one', () => {
    writeStored('key', 'value');

    expect(readStored('key')).toBe('value');
    expect(readStored('other')).toBeNull();
  });

  it('gives no error if the storage is blocked or full', () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });

    expect(readStored('key')).toBeNull();
    expect(() => writeStored('key', 'value')).not.toThrow();
  });

  it('gives no error if the access to the storage itself fails', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      expect(readStored('key')).toBeNull();
      expect(() => writeStored('key', 'value')).not.toThrow();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', original);
    }
  });
});
