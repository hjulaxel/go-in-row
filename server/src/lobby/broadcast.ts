/**
 * Lobby snapshots and the online/games counters.
 *
 * Snapshots go to the `lobby` room whenever something changes, throttled:
 * seek changes go out within SNAPSHOT_MIN_INTERVAL_MS (≤ 2 per second),
 * changes that only concern the "games in progress" list (a move was played)
 * are batched for up to GAMES_BATCH_MS. Counters are broadcast to every
 * socket when they change, checked every COUNTS_INTERVAL_MS.
 */
import type { LobbyCounts, LobbySnapshot, PublicUser, Seek } from '@gir/shared';
import { botsInActiveGames, countLiveGames, listLiveGames } from '../games/service';
import { getIo, LOBBY_ROOM, onlineUserIds } from '../realtime/io';
import { activeBotCount, lobbyBotsEnabled } from '../bots/roster';
import { publicUsersById } from '../users/repo';
import { listSeekRecords, toSeek, type SeekRecord } from './seeks';

export const SNAPSHOT_MIN_INTERVAL_MS = 500;
const GAMES_BATCH_MS = 2000;
const COUNTS_INTERVAL_MS = 3000;
const LIVE_GAMES_SHOWN = 8;
const MAX_SEEKS_SHOWN = 60;

let lastSentAt = 0;
let dueAt = 0;
let timer: NodeJS.Timeout | null = null;
let sending = false;
let dirtyWhileSending = false;
let countsTimer: NodeJS.Timeout | null = null;
let lastCounts = '';
let active = false;

/**
 * Online players: humans with a socket plus the house bots (all of them
 * while they fill the lobby; otherwise only those playing a game). Games:
 * the real-time/unlimited games the "games in progress" lists can show.
 */
export function currentCounts(): LobbyCounts {
  let games = 0;
  let bots = 0;
  try {
    games = countLiveGames();
    bots = lobbyBotsEnabled() ? activeBotCount() : botsInActiveGames().size;
  } catch (err) {
    console.error('[lobby] counting games failed', err);
  }
  return { online: onlineUserIds().length + bots, games };
}

/** Humans first, then bots; newest first within each group. */
function sortSeeks(recs: SeekRecord[]): SeekRecord[] {
  return recs.sort((a, b) => Number(a.owner.isBot) - Number(b.owner.isBot) || b.createdAt - a.createdAt);
}

/** The full lobby state (also served by GET /api/lobby). */
export async function buildSnapshot(): Promise<LobbySnapshot> {
  const { live, correspondence } = listSeekRecords();
  let fresh = new Map<string, PublicUser>();
  try {
    fresh = await publicUsersById([...live, ...correspondence].map((s) => s.ownerId));
  } catch (err) {
    console.error('[lobby] could not refresh seek owners', err);
  }
  const view = (recs: SeekRecord[]): Seek[] =>
    sortSeeks(recs)
      .slice(0, MAX_SEEKS_SHOWN)
      .map((r) => toSeek(r, fresh.get(r.ownerId) ?? r.owner));
  let liveGames: LobbySnapshot['liveGames'] = [];
  try {
    liveGames = listLiveGames(LIVE_GAMES_SHOWN);
  } catch (err) {
    console.error('[lobby] listLiveGames failed', err);
  }
  return { seeks: view(live), correspondence: view(correspondence), liveGames, counts: currentCounts() };
}

function lobbyHasSubscribers(): boolean {
  try {
    return (getIo().sockets.adapter.rooms.get(LOBBY_ROOM)?.size ?? 0) > 0;
  } catch {
    return false;
  }
}

async function send(): Promise<void> {
  timer = null;
  dueAt = 0;
  if (!active) return;
  if (sending) {
    dirtyWhileSending = true;
    return;
  }
  if (!lobbyHasSubscribers()) return;
  sending = true;
  lastSentAt = Date.now();
  try {
    const snapshot = await buildSnapshot();
    if (active) getIo().to(LOBBY_ROOM).emit('lobby:snapshot', snapshot);
  } catch (err) {
    console.error('[lobby] snapshot broadcast failed', err);
  } finally {
    sending = false;
    if (dirtyWhileSending) {
      dirtyWhileSending = false;
      requestSnapshot('seeks');
    }
  }
}

/**
 * Ask for a snapshot broadcast. 'seeks' = something lobby-visible changed
 * (send soon); 'games' = only the games-in-progress list changed (batch).
 */
export function requestSnapshot(kind: 'seeks' | 'games'): void {
  if (!active) return;
  const now = Date.now();
  const earliest = lastSentAt + SNAPSHOT_MIN_INTERVAL_MS;
  const wanted = Math.max(earliest, kind === 'seeks' ? now : now + GAMES_BATCH_MS);
  if (timer && dueAt <= wanted) return;
  if (timer) clearTimeout(timer);
  dueAt = wanted;
  timer = setTimeout(() => void send(), Math.max(0, wanted - now));
}

function checkCounts(): void {
  if (!active) return;
  const counts = currentCounts();
  const key = `${counts.online}/${counts.games}`;
  if (key === lastCounts) return;
  lastCounts = key;
  try {
    getIo().emit('counts', counts);
  } catch (err) {
    console.error('[lobby] counts broadcast failed', err);
  }
}

export function startBroadcasts(): void {
  stopBroadcasts();
  active = true;
  countsTimer = setInterval(checkCounts, COUNTS_INTERVAL_MS);
  countsTimer.unref();
}

export function stopBroadcasts(): void {
  active = false;
  if (timer) clearTimeout(timer);
  if (countsTimer) clearInterval(countsTimer);
  timer = null;
  countsTimer = null;
  dueAt = 0;
  lastSentAt = 0;
  sending = false;
  dirtyWhileSending = false;
  lastCounts = '';
}
