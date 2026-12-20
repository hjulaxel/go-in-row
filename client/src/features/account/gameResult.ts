/**
 * Reading a finished game from one player's point of view (profile game
 * history): which color they had, who the opponent was, and how it ended
 * for them.
 */
import type { Color, EndReason, GamePlayer, GameSummary, PublicUser } from '@gir/shared';

export type PlayerOutcome = 'win' | 'loss' | 'draw' | 'aborted' | 'playing';

export interface Perspective {
  /** The color the given user played; null if they weren't in the game. */
  color: Color | null;
  me: GamePlayer;
  opponent: GamePlayer;
  outcome: PlayerOutcome;
}

/** `userId`'s side of the game. Falls back to Black's view for games they didn't play. */
export function perspective(game: Pick<GameSummary, 'black' | 'white' | 'status' | 'winner'>, userId: string): Perspective {
  const color: Color | null = game.black.user.id === userId ? 'black' : game.white.user.id === userId ? 'white' : null;
  const mine = color ?? 'black';
  const me = mine === 'black' ? game.black : game.white;
  const opponent = mine === 'black' ? game.white : game.black;
  let outcome: PlayerOutcome;
  if (game.status === 'active') outcome = 'playing';
  else if (game.status === 'aborted') outcome = 'aborted';
  else if (!game.winner) outcome = 'draw';
  else outcome = game.winner === mine ? 'win' : 'loss';
  return { color, me, opponent, outcome };
}

export const OUTCOME_LABELS: Record<PlayerOutcome, string> = {
  win: 'Win',
  loss: 'Loss',
  draw: 'Draw',
  aborted: 'Aborted',
  playing: 'Playing',
};

/** How the game ended, worded for the player whose outcome this is. */
export function outcomeDetail(reason: EndReason | null, outcome: PlayerOutcome): string {
  if (!reason || outcome === 'aborted' || outcome === 'playing') return '';
  const won = outcome === 'win';
  switch (reason) {
    case 'five':
      return 'Five in a row';
    case 'resign':
      return won ? 'Opponent resigned' : 'Resigned';
    case 'timeout':
      return won ? 'Opponent ran out of time' : 'Ran out of time';
    case 'agreement':
      return 'By agreement';
    case 'noMoves':
      return 'No legal moves';
    case 'abandoned':
      return won ? 'Opponent left the game' : 'Left the game';
    case 'aborted':
      return '';
  }
}

/** Where "Challenge" should take you: bots are played via the computer dialog. */
export function challengeHref(user: Pick<PublicUser, 'username' | 'isBot'>): string {
  const name = encodeURIComponent(user.username);
  return user.isBot ? `/?computer=${name}` : `/?challenge=${name}`;
}
