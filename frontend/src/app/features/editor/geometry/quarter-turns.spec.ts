import { quarterTurnsOf } from './quarter-turns';

const rad = (deg: number) => (deg * Math.PI) / 180;

describe('quarterTurnsOf', () => {
  it.each([
    [0, 0],
    [90, 1],
    [180, 2],
    [-180, 2],
    [-90, 3],
    [270, 3],
    [360, 0],
    [810, 1],
  ])('%d° are %d quarter turns', (deg, turns) => {
    expect(quarterTurnsOf(rad(deg))).toBe(turns);
  });

  it('has a tolerance of 0.01°', () => {
    expect(quarterTurnsOf(rad(90.009))).toBe(1);
    expect(quarterTurnsOf(rad(-0.009))).toBe(0);
    expect(quarterTurnsOf(rad(90.011))).toBeNull();
  });

  it.each([45, 1, NaN, Infinity])('is null for %d°', (deg) => {
    expect(quarterTurnsOf(rad(deg))).toBeNull();
  });
});
