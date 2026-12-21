/**
 * What each page tells link previews (title, description, picture), read
 * through the games, challenges and users modules' exported functions.
 * Anything unknown is the site's default; see html.ts for the tags.
 *
 *   /game/:id, /analysis/:gameId   players, time control, result or "Live now"; the current or final position
 *   /analysis?moves=…              the shared position (position.ts)
 *   /challenge/:id                 open challenge links only (direct ones are private, as in the API)
 *   /@/:username                   rating and games played
 */
import {
  formatTimeControl,
  replay,
  SPEED_LABELS,
  speedOf,
  type Challenge,
  type Color,
  type GameView,
  type Outcome,
  type PublicUser,
  type TimeControl,
} from '@gir/shared';
import { getChallengeFor } from '../challenges/service';
import { getGameView } from '../games/service';
import { HttpError } from '../lib/http';
import { findUserByUsername, toPublicUser } from '../users/repo';
import { defaultMeta, SITE_NAME, type PageMeta } from './html';
import { parseSharedPosition } from './position';

export const EMPTY_BOARD_IMAGE = '/og/board.png';
const EMPTY_BOARD_ALT = 'An empty Go in Row board.';

const ID = '([A-Za-z0-9_-]{1,40})';
const GAME_PATH = new RegExp(`^/game/${ID}/?$`);
const GAME_ANALYSIS_PATH = new RegExp(`^/analysis/${ID}/?$`);
const ANALYSIS_PATH = /^\/analysis\/?$/;
const CHALLENGE_PATH = new RegExp(`^/challenge/${ID}/?$`);
const PROFILE_PATH = /^\/@\/([^/]{1,200})\/?$/;

const tab = (title: string) => `${title} · ${SITE_NAME}`;
const displayName = (u: PublicUser) => (u.isGuest ? 'Anonymous' : u.username);
const Colour = (c: Color) => (c === 'black' ? 'Black' : 'White');
const plural = (n: number, word: string, words = `${word}s`) => `${n} ${n === 1 ? word : words}`;

/** "Rated 5+3 blitz", "Casual unlimited", "Rated correspondence, 3 days per move". */
export function gameKind(tc: TimeControl, rated: boolean): string {
  const mode = rated ? 'Rated' : 'Casual';
  if (tc.kind === 'correspondence') return `${mode} correspondence, ${formatTimeControl(tc)} per move`;
  if (tc.kind === 'unlimited') return `${mode} unlimited`;
  return `${mode} ${formatTimeControl(tc)} ${SPEED_LABELS[speedOf(tc)].toLowerCase()}`;
}

/** "superlemma won with five in a row", "Draw by agreement", "Aborted"; colours when both names are the same. */
function resultText(view: GameView): string {
  if (view.status === 'aborted') return 'Aborted';
  if (!view.winner) return view.endReason === 'noMoves' ? 'Draw, no legal moves' : 'Draw by agreement';
  const names = [displayName(view.black.user), displayName(view.white.user)];
  const who = names[0] === names[1] ? Colour(view.winner) : displayName(view[view.winner].user);
  switch (view.endReason) {
    case 'five':
      return `${who} won with five in a row`;
    case 'resign':
      return `${who} won by resignation`;
    case 'timeout':
      return `${who} won on time`;
    case 'abandoned':
      return `${who} won, the opponent left`;
    default:
      return `${who} won`;
  }
}

async function gameMeta(id: string, path: string, analysis: boolean): Promise<PageMeta | null> {
  const view = await getGameView(id);
  if (!view) return null;
  // Stored games are legal; keep the legal part just in case, as the analysis page does.
  const { positions } = replay(view.moves);
  const ply = positions.length - 1;
  const white = displayName(view.white.user);
  const black = displayName(view.black.user);
  const rating = (c: Color) => (view.rated ? ` (${Math.round(view[c].rating)})` : '');
  // Same order as each page's tab title (game page: White first; analysis: Black first).
  const players = analysis ? `${black}${rating('black')} vs ${white}${rating('white')}` : `${white}${rating('white')} vs ${black}${rating('black')}`;

  let status: string[];
  if (view.status === 'active') {
    const live = view.timeControl.kind !== 'correspondence';
    status = ply === 0 ? [live ? 'Live now' : 'In progress', 'just started'] : [live ? 'Live now' : 'In progress', `move ${ply}`];
  } else {
    status = [resultText(view), plural(view.moves.length, 'move')];
  }
  const versus = analysis ? `${black} vs ${white}` : `${white} vs ${black}`;
  return {
    title: analysis ? `Analysis: ${players}` : players,
    tabTitle: tab(analysis ? `Analysis: ${versus}` : versus),
    description: [gameKind(view.timeControl, view.rated), ...status].join(' · '),
    image: `/og/game/${view.id}/${ply}.png`,
    imageAlt:
      ply === 0
        ? EMPTY_BOARD_ALT
        : `${view.status === 'active' ? `The board after move ${ply}` : 'The final position'} of ${versus}.`,
    path,
    type: 'website',
  };
}

function outcomeText(outcome: Outcome): string {
  if (outcome.winner) return `${Colour(outcome.winner)} won with five in a row`;
  return 'Draw, no legal moves';
}

function analysisMeta(search: string): PageMeta | null {
  const shared = parseSharedPosition(search);
  if (!shared || !shared.query) return null;
  const { position, ply, total, setup } = shared;
  const title = ply > 0 ? `Analysis: position after move ${ply}` : setup ? 'Analysis: set-up position' : 'Analysis board';
  const state = position.outcome ? outcomeText(position.outcome) : `${Colour(position.toMove)} to play`;
  return {
    title,
    tabTitle: tab('Analysis board'),
    description: [state, ...(total > 0 ? [`${plural(total, 'move')} in this line`] : [])].join(' · '),
    image: `/og/analysis.png?${shared.query}`,
    imageAlt: ply > 0 ? `The board after move ${ply}.` : 'A set-up board position.',
    path: `/analysis?${shared.query}`,
    type: 'website',
  };
}

const CHALLENGE_STATUS: Record<Exclude<Challenge['status'], 'pending'>, string> = {
  accepted: 'This challenge was accepted.',
  declined: 'This challenge was declined.',
  canceled: 'This challenge was canceled.',
  expired: 'This challenge has expired.',
};

async function challengeMeta(id: string, path: string): Promise<PageMeta | null> {
  let ch: Challenge;
  try {
    // As an anonymous visitor: open links only; direct challenges are 404 to everyone but the two players.
    ch = await getChallengeFor(null, id);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return null;
    throw err;
  }
  const from = displayName(ch.from);
  const colour = ch.color === 'random' ? 'Random colours' : `${from} plays ${Colour(ch.color)}`;
  return {
    title: ch.status === 'pending' ? `${from} challenges you to a game` : `Challenge from ${from}`,
    tabTitle: tab('Challenge'),
    description: ch.status === 'pending' ? `${gameKind(ch.timeControl, ch.rated)} · ${colour}` : CHALLENGE_STATUS[ch.status],
    image: EMPTY_BOARD_IMAGE,
    imageAlt: EMPTY_BOARD_ALT,
    path,
    type: 'website',
  };
}

async function profileMeta(rawName: string, path: string): Promise<PageMeta | null> {
  let name: string;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    return null;
  }
  if (name.length > 40) return null;
  const row = await findUserByUsername(name);
  if (!row || row.is_guest) return null;
  const user = toPublicUser(row);
  const rating = `Rating ${user.rating}${user.provisional ? '?' : ''}`;
  const games = row.games_played;
  const record = games > 0 ? `${plural(games, 'game')}: ${plural(row.wins, 'win')}, ${plural(row.losses, 'loss', 'losses')}, ${plural(row.draws, 'draw')}` : 'No games yet';
  return {
    ...defaultMeta(path),
    title: user.isBot ? `${user.username} (computer player)` : user.username,
    tabTitle: tab(user.username),
    description: `${rating} · ${record}`,
    type: 'profile',
    username: user.username,
  };
}

/**
 * Meta for the page at `path` (Express req.path, not decoded) with query
 * `search` (no "?"). Unknown pages and ids give the defaults; errors are
 * left to the caller.
 */
export async function resolvePageMeta(path: string, search: string): Promise<PageMeta> {
  let m: RegExpExecArray | null;
  let meta: PageMeta | null = null;
  if ((m = GAME_PATH.exec(path))) meta = await gameMeta(m[1], `/game/${m[1]}`, false);
  else if ((m = GAME_ANALYSIS_PATH.exec(path))) meta = await gameMeta(m[1], `/analysis/${m[1]}`, true);
  else if (ANALYSIS_PATH.test(path)) meta = analysisMeta(search);
  else if ((m = CHALLENGE_PATH.exec(path))) meta = await challengeMeta(m[1], `/challenge/${m[1]}`);
  else if ((m = PROFILE_PATH.exec(path))) meta = await profileMeta(m[1], path.replace(/\/$/, ''));
  return meta ?? defaultMeta(path);
}
