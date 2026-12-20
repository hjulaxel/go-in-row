/**
 * Helpers for games the user starts themselves (accepting a seek or a
 * challenge, playing the computer).
 *
 * expectOwnGameStart() tells the global 'user:gameStart' listener that the
 * game about to start was the user's own doing here: it then opens directly
 * whatever the time control, without a "your game started" toast. Games
 * started by someone else follow the usual rules (real-time: jump to the
 * game; correspondence: toast with an Open button).
 */
import type { NavigateFunction } from 'react-router-dom';

const WINDOW_MS = 15_000;
let lastOwnStartAt = 0;

/** Call right before asking the server to start a game for this user. */
export function expectOwnGameStart(): void {
  lastOwnStartAt = Date.now();
}

/** Whether a game that is starting now was most likely started by the user here. */
export function isOwnGameStart(): boolean {
  return Date.now() - lastOwnStartAt < WINDOW_MS;
}

/**
 * Navigate to a game unless it is already open (the ack and 'user:gameStart'
 * can both ask). `replace` drops the current page from history (e.g. a
 * finished challenge page the back button should skip).
 */
export function openGame(navigate: NavigateFunction, gameId: string, opts: { replace?: boolean } = {}): void {
  const path = `/game/${gameId}`;
  if (window.location.pathname !== path) navigate(path, { replace: opts.replace });
}
