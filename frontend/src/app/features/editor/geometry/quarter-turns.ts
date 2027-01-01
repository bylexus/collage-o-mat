// Rotations that are a multiple of 90°. Pure, no Angular, no Konva.

/** Degrees in a quarter turn. */
const QUARTER_TURN_DEG = 90;
/** Quarter turns in a full turn. */
const FULL_TURN = 4;
/** A rotation closer than this (degrees) to a multiple of 90° counts as one. */
const QUARTER_TURN_TOLERANCE_DEG = 0.01;

/** Number of clockwise quarter turns (0..3) of a rotation in radians, or `null` if it is not a multiple of 90°. */
export function quarterTurnsOf(rotationRad: number): number | null {
  const deg = (rotationRad * 180) / Math.PI;
  const turns = Math.round(deg / QUARTER_TURN_DEG);
  if (
    !Number.isFinite(deg) ||
    Math.abs(deg - turns * QUARTER_TURN_DEG) > QUARTER_TURN_TOLERANCE_DEG
  ) {
    return null;
  }
  return ((turns % FULL_TURN) + FULL_TURN) % FULL_TURN;
}
