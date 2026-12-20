/**
 * Small helpers shared by seeks, challenges and the computer opponents:
 * validating a colour choice, seating two players, and describing a game in
 * a sentence ("a rated 5+3 blitz game").
 */
import { formatTimeControl, SPEED_LABELS, speedOf, type ColorChoice, type TimeControl } from '@gir/shared';

const COLOR_CHOICES: readonly ColorChoice[] = ['random', 'black', 'white'];

/** Parse an untrusted colour choice. `undefined` falls back to 'random'; anything invalid → null. */
export function parseColorChoice(value: unknown): ColorChoice | null {
  if (value === undefined || value === null) return 'random';
  return COLOR_CHOICES.includes(value as ColorChoice) ? (value as ColorChoice) : null;
}

export interface Seating {
  blackId: string;
  whiteId: string;
}

/**
 * Seat two players. `creatorColor` is the preference of the player who
 * created the seek / challenge ('random' = coin flip).
 */
export function seatPlayers(creatorId: string, creatorColor: ColorChoice, otherId: string, random: () => number = Math.random): Seating {
  const creatorBlack = creatorColor === 'black' ? true : creatorColor === 'white' ? false : random() < 0.5;
  return creatorBlack ? { blackId: creatorId, whiteId: otherId } : { blackId: otherId, whiteId: creatorId };
}

/** Real-time and unlimited games are "live": a player should only play one at a time. */
export function isLiveTimeControl(tc: TimeControl): boolean {
  return tc.kind !== 'correspondence';
}

/**
 * "rated 5+3 blitz", "casual correspondence (3 days per move)", "casual
 * unlimited" — the words after "a" in sentences such as "alice challenges
 * you to a rated 5+3 blitz game".
 */
export function describeGame(tc: TimeControl, rated: boolean): string {
  const mode = rated ? 'rated' : 'casual';
  if (tc.kind === 'correspondence') return `${mode} correspondence game (${formatTimeControl(tc)} per move)`;
  if (tc.kind === 'unlimited') return `${mode} unlimited game`;
  return `${mode} ${formatTimeControl(tc)} ${SPEED_LABELS[speedOf(tc)].toLowerCase()} game`;
}
