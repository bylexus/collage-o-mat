import { clamp, finiteOr, isPositiveFinite, nonNegative, optionalCount, sum } from './numbers';

describe('isPositiveFinite', () => {
  it.each([
    [0.1, true],
    [0, false],
    [-1, false],
    [NaN, false],
    [Infinity, false],
  ])('%d: %s', (value, expected) => {
    expect(isPositiveFinite(value)).toBe(expected);
  });
});

describe('nonNegative', () => {
  it.each([
    [5, 5],
    [-5, 0],
    [NaN, 0],
    [Infinity, 0],
  ])('%d gives %d', (value, expected) => {
    expect(nonNegative(value)).toBe(expected);
  });
});

describe('finiteOr', () => {
  it('uses the fallback only for values that are not finite', () => {
    expect([0, -3, NaN, -Infinity].map((value) => finiteOr(value, 7))).toEqual([0, -3, 7, 7]);
  });
});

describe('clamp', () => {
  it('limits the value', () => {
    expect([-1, 0, 5, 10, 11].map((value) => clamp(value, 0, 10))).toEqual([0, 0, 5, 10, 10]);
  });

  it('uses the fallback for values that are not finite, by default the minimum', () => {
    expect(clamp(NaN, 2, 10)).toBe(2);
    expect(clamp(Infinity, 2, 10, 5)).toBe(5);
  });
});

describe('sum', () => {
  it('adds the values', () => {
    expect(sum([1, 2, 3.5])).toBe(6.5);
    expect(sum([])).toBe(0);
  });
});

describe('optionalCount', () => {
  it.each([
    [3, 3],
    [3.9, 3],
    [0, 1],
    [-4, 1],
    [null, null],
    [NaN, null],
    [Infinity, null],
  ])('%s with the minimum 1 gives %s', (value, expected) => {
    expect(optionalCount(value, 1)).toBe(expected);
  });

  it('can be 0 with the minimum 0', () => {
    expect(optionalCount(0, 0)).toBe(0);
  });
});
