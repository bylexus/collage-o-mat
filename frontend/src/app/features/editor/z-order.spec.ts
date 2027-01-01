import { backZ, frontZ, nextFrontZ, shiftToFront } from './z-order';

describe('nextFrontZ', () => {
  it.each([
    [[], 0],
    [[0], 1],
    [[3, 7, 7, -2], 8],
    [[-5, -3], -2],
  ])('gives for %j the z %d', (zs, expected) => {
    expect(nextFrontZ(zs)).toBe(expected);
  });
});

describe('frontZ', () => {
  it.each([
    ['another element in front', 1, [2, 5], 6],
    ['the same z as another element', 5, [2, 5], 6],
    ['negative values', -4, [-3, -9], -2],
    ['in front already', 6, [2, 5], null],
    ['no other elements', 1, [], null],
  ])('%s', (_name, z, others, expected) => {
    expect(frontZ(z, others)).toBe(expected);
  });
});

describe('backZ', () => {
  it.each([
    ['another element behind', 7, [2, 5], 1],
    ['the same z as another element', 2, [2, 5], 1],
    ['the lowest z 0', 3, [0], -1],
    ['negative values', -4, [-3, -9], -10],
    ['behind already', 1, [2, 5], null],
    ['no other elements', 1, [], null],
  ])('%s', (_name, z, others, expected) => {
    expect(backZ(z, others)).toBe(expected);
  });
});

describe('shiftToFront', () => {
  it('moves all elements in front of the others; their own order stays', () => {
    const zs = [4, -1, 4, 9];
    const others = [3, 8];

    const shift = shiftToFront(zs, others);

    // The lowest one comes directly in front of the highest other one.
    expect(Math.min(...zs) + shift).toBe(9);
  });

  it.each([
    ['in front already', [5, 6], [4], 0],
    ['the same z', [4], [4], 1],
    ['no elements', [], [4], 0],
    ['no others', [4], [], 0],
  ])('%s', (_name, zs, others, expected) => {
    expect(shiftToFront(zs, others)).toBe(expected);
  });
});
