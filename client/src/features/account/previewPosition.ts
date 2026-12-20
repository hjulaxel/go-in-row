/**
 * A tiny 9×9 game used to preview board settings (theme, coordinates,
 * last-move ring). Black captures a white stone on move 7.
 */
import { replay, type Position } from '@gir/shared';

export const PREVIEW_SIZE = 9;
export const PREVIEW_MOVES: readonly string[] = ['E5', 'E6', 'D6', 'C5', 'F6', 'F4', 'E7', 'D4', 'C6', 'G5'];

let cached: Position | null = null;

/** Final position of the preview game (computed once). */
export function previewPosition(): Position {
  if (!cached) {
    const { positions } = replay(PREVIEW_MOVES, PREVIEW_SIZE);
    cached = positions[positions.length - 1];
  }
  return cached;
}

/** An empty-ish 5×5 swatch for the theme picker: one black and one white stone. */
export const SWATCH_SIZE = 5;
export const SWATCH_BOARD = (() => {
  const b = new Array<0 | 1 | 2>(SWATCH_SIZE * SWATCH_SIZE).fill(0);
  b[6] = 1;
  b[18] = 2;
  return b;
})();
