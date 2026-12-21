/**
 * In-game chat between the two players. Spectators never see it: messages
 * go to the players' `user:<id>` rooms, not to the game room, and the history
 * is only returned to players. System lines ("White offers a draw") have a
 * null user. Words players may not use are censored (lib/wordFilter.ts)
 * before a message is stored, so its history stays clean too.
 */
import { CHAT_MAX_LENGTH, type Ack, type ChatMessage } from '@gir/shared';
import { UserError } from '../lib/http';
import { censorBadWords } from '../lib/wordFilter';
import { emitToUser } from '../realtime/io';
import { asAck, getLive, isGameId, loadStored, onSweep } from './core';
import { gameSettings } from './settings';
import { colorOfUser, type GameState, type Players } from './state';
import { insertChat, listChat, type ChatRow } from './store';

type Participants = Pick<GameState, 'id' | 'blackId' | 'whiteId'> & { players: Players };

async function participants(gameId: string): Promise<Participants | null> {
  const game = getLive(gameId);
  if (game) return { id: game.state.id, blackId: game.state.blackId, whiteId: game.state.whiteId, players: game.players };
  const stored = await loadStored(gameId);
  return stored && { id: stored.state.id, blackId: stored.state.blackId, whiteId: stored.state.whiteId, players: stored.players };
}

function toMessage(row: ChatRow, p: Participants): ChatMessage {
  const color = colorOfUser(p, row.user_id);
  return {
    id: row.id,
    gameId: row.game_id,
    user: color ? p.players[color] : null,
    text: row.body,
    at: row.created_at.toISOString(),
  };
}

function deliver(p: Participants, msg: ChatMessage): void {
  emitToUser(p.blackId, 'game:chat', msg);
  emitToUser(p.whiteId, 'game:chat', msg);
}

/* ---------------- rate limit ---------------- */

/** `${gameId}:${userId}` → send times within the current window. */
const recent = new Map<string, number[]>();

function checkRate(key: string, now: number): void {
  const window = gameSettings.chatRateWindowMs;
  const times = (recent.get(key) ?? []).filter((t) => now - t < window);
  if (times.length >= gameSettings.chatRateMax) {
    recent.set(key, times);
    throw new UserError('You are sending messages too quickly. Wait a moment.');
  }
  times.push(now);
  recent.set(key, times);
}

onSweep((now) => {
  for (const [key, times] of recent) {
    if (!times.some((t) => now - t < gameSettings.chatRateWindowMs)) recent.delete(key);
  }
});

/** Collapse control characters (newlines, tabs…) to spaces and trim. */
export function cleanChatText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
}

/* ---------------- public ---------------- */

/** A player's chat message. Works during and after the game. */
export function postChat(gameId: string, userId: string, text: string): Promise<Ack> {
  return asAck(async () => {
    if (typeof text !== 'string') throw new UserError('Invalid message.');
    const body = cleanChatText(text);
    if (!body) throw new UserError('Message is empty.');
    if (body.length > CHAT_MAX_LENGTH) throw new UserError(`Messages are limited to ${CHAT_MAX_LENGTH} characters.`);
    const p = isGameId(gameId) ? await participants(gameId) : null;
    if (!p) throw new UserError('Game not found.');
    if (!colorOfUser(p, userId)) throw new UserError('Only the players can chat in this game.');
    checkRate(`${gameId}:${userId}`, Date.now());
    const row = await insertChat(gameId, userId, censorBadWords(body));
    deliver(p, toMessage(row, p));
    return {};
  });
}

/** Chat history visible to `viewerId`: everything for players, nothing for anyone else. */
export async function getChat(gameId: string, viewerId: string | null): Promise<ChatMessage[]> {
  if (!viewerId || !isGameId(gameId)) return [];
  const p = await participants(gameId);
  if (!p || !colorOfUser(p, viewerId)) return [];
  const rows = await listChat(gameId);
  return rows.map((r) => toMessage(r, p));
}

/** A system line in the players' chat ("Black offers a draw"). Never throws. */
export async function postSystemMessage(p: Participants, text: string): Promise<void> {
  try {
    const row = await insertChat(p.id, null, text);
    deliver(p, toMessage(row, p));
  } catch (err) {
    console.error(`[games] ${p.id}: system chat failed`, err);
  }
}

/** Forget rate-limit state (shutdown / tests). */
export function resetChatLimits(): void {
  recent.clear();
}
