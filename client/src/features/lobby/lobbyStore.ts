/**
 * Shared lobby state for the home and watch pages.
 *
 * A single module-level store keeps the latest LobbySnapshot and the
 * online/games counters, so moving between pages paints instantly. Pages call
 * useLobby(), which ref-counts the socket subscription: 'lobby:subscribe' is
 * sent when the first consumer mounts (and again after every reconnect) and
 * 'lobby:unsubscribe' when the last one unmounts.
 *
 * GET /api/lobby is only used for first paint: any socket snapshot is
 * authoritative and wins over a REST response that arrives later.
 *
 * Local overlays keep the UI responsive between server snapshots:
 *  - optimistic seeks: created here and acknowledged, shown until a snapshot
 *    contains them — or, if snapshots keep lacking them for a few seconds,
 *    until they are clearly gone (accepted or expired). The grace period
 *    covers a broadcast that was being built when the seek was created;
 *  - hidden seeks: canceled here, hidden until a snapshot without them arrives.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { GameSummary, LobbyCounts, LobbySnapshot, Seek } from '@gir/shared';
import { api, errorMessage } from '../../lib/api';
import { emitAck, socket } from '../../lib/socket';

export interface LobbyView {
  /** Open real-time and unlimited seeks. */
  seeks: Seek[];
  /** Open correspondence seeks. */
  correspondence: Seek[];
  /** Games in progress, for spectating. */
  liveGames: GameSummary[];
  counts: LobbyCounts | null;
  /** True once any snapshot (REST or socket) has been received. */
  ready: boolean;
  /** Set when the first load failed and nothing could be shown. */
  error: string | null;
}

interface Internal {
  snapshot: LobbySnapshot | null;
  counts: LobbyCounts | null;
  error: string | null;
  /** Acknowledged seeks not yet seen in a snapshot, with the time they were added. */
  optimistic: { seek: Seek; at: number }[];
  hidden: ReadonlySet<string>;
}

/** How long an acknowledged seek may be missing from snapshots before we believe them. */
const OPTIMISTIC_GRACE_MS = 3_000;

let state: Internal = { snapshot: null, counts: null, error: null, optimistic: [], hidden: new Set() };
let view: LobbyView = computeView(state);
const listeners = new Set<() => void>();

/** Consumers currently mounted. */
let refs = 0;
/** Bumped on every socket snapshot; a REST response started before a bump is discarded. */
let socketVersion = 0;
/** When the latest socket snapshot arrived (epoch ms). */
let lastSocketSnapshotAt = 0;

/** Per-seek facts the server does not echo back (whether a bot may accept it). */
const seekMeta = new Map<string, { allowBots: boolean }>();
const META_KEY = 'gir:seekMeta';
try {
  const raw = sessionStorage.getItem(META_KEY);
  if (raw) for (const [id, m] of JSON.parse(raw) as [string, { allowBots: boolean }][]) seekMeta.set(id, m);
} catch {
  /* storage unavailable or corrupt: start empty */
}

function computeView(s: Internal): LobbyView {
  const snap = s.snapshot;
  const visible = (x: Seek) => !s.hidden.has(x.id);
  const merge = (base: Seek[], corr: boolean) => {
    const ids = new Set(base.map((x) => x.id));
    const extra = s.optimistic
      .map((o) => o.seek)
      .filter((x) => (x.timeControl.kind === 'correspondence') === corr && !ids.has(x.id));
    return [...base, ...extra].filter(visible);
  };
  return {
    seeks: merge(snap?.seeks ?? [], false),
    correspondence: merge(snap?.correspondence ?? [], true),
    liveGames: snap?.liveGames ?? [],
    counts: s.counts ?? snap?.counts ?? null,
    ready: snap !== null,
    error: snap ? null : s.error,
  };
}

function setState(patch: Partial<Internal>): void {
  state = { ...state, ...patch };
  view = computeView(state);
  listeners.forEach((l) => l());
}

function pruneHidden(hidden: ReadonlySet<string>, snap: LobbySnapshot): ReadonlySet<string> {
  if (hidden.size === 0) return hidden;
  const present = new Set([...snap.seeks, ...snap.correspondence].map((x) => x.id));
  return new Set([...hidden].filter((id) => present.has(id)));
}

/** Optimistic seeks still worth showing after `snap`: not in it yet, and recent. */
function pruneOptimistic(optimistic: Internal['optimistic'], snap: LobbySnapshot): Internal['optimistic'] {
  if (optimistic.length === 0) return optimistic;
  const present = new Set([...snap.seeks, ...snap.correspondence].map((x) => x.id));
  const now = Date.now();
  return optimistic.filter((o) => !present.has(o.seek.id) && now - o.at < OPTIMISTIC_GRACE_MS);
}

socket.on('lobby:snapshot', (snap) => {
  socketVersion++;
  lastSocketSnapshotAt = Date.now();
  setState({
    snapshot: snap,
    counts: snap.counts,
    error: null,
    optimistic: pruneOptimistic(state.optimistic, snap),
    hidden: pruneHidden(state.hidden, snap),
  });
});
socket.on('counts', (counts) => setState({ counts }));
socket.on('connect', () => {
  if (refs > 0) socket.emit('lobby:subscribe');
});

async function fetchSnapshot(): Promise<void> {
  const started = socketVersion;
  try {
    const snap = await api.get<LobbySnapshot>('/api/lobby');
    if (socketVersion !== started) return; // a fresher socket snapshot already arrived
    setState({ snapshot: snap, counts: snap.counts, error: null, hidden: pruneHidden(state.hidden, snap) });
  } catch (err) {
    if (socketVersion === started && !state.snapshot) setState({ error: errorMessage(err) });
  }
}

/** Start receiving lobby updates; returns the release function. useLobby() does this for components. */
export function retainLobby(): () => void {
  refs++;
  if (refs === 1) {
    void fetchSnapshot();
    if (socket.connected) socket.emit('lobby:subscribe');
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    refs--;
    if (refs === 0 && socket.connected) socket.emit('lobby:unsubscribe');
  };
}

/** Current merged lobby view (stable identity until something changes). */
export function getLobbyView(): LobbyView {
  return view;
}

/** Be told whenever the lobby view changes; returns the unsubscribe function. */
export function onLobbyChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Live lobby state; subscribes to updates while the calling component is mounted. */
export function useLobby(): LobbyView {
  useEffect(() => retainLobby(), []);
  return useSyncExternalStore(onLobbyChange, getLobbyView);
}

/** Retry after a failed first load. */
export function reloadLobby(): void {
  setState({ error: null });
  void fetchSnapshot();
}

/** Show a seek the server just acknowledged, until the next snapshot confirms it. */
export function addOptimisticSeek(seek: Seek, allowBots: boolean): void {
  rememberSeekMeta(seek.id, { allowBots });
  // The server keeps one live seek per user: a new live seek replaces the previous one.
  const live = seek.timeControl.kind !== 'correspondence';
  const replaced = (x: Seek) => live && x.user.id === seek.user.id && x.timeControl.kind !== 'correspondence';
  const optimistic = state.optimistic.filter((o) => o.seek.id !== seek.id && !replaced(o.seek));
  const hidden = new Set(state.hidden);
  for (const x of state.snapshot?.seeks ?? []) if (x.id !== seek.id && replaced(x)) hidden.add(x.id);
  setState({ optimistic: [...optimistic, { seek, at: Date.now() }], hidden });
  setTimeout(expireOptimistic, OPTIMISTIC_GRACE_MS + 50);
}

/**
 * After the grace period, drop optimistic seeks that snapshots received since
 * have not confirmed (they were taken or removed meanwhile). Seeks for which
 * no snapshot has arrived yet stay: the next one will settle them.
 */
function expireOptimistic(): void {
  const now = Date.now();
  const keep = state.optimistic.filter((o) => now - o.at < OPTIMISTIC_GRACE_MS || lastSocketSnapshotAt <= o.at);
  if (keep.length !== state.optimistic.length) setState({ optimistic: keep });
}

function hideSeek(id: string): void {
  setState({ hidden: new Set([...state.hidden, id]) });
}

function unhideSeek(id: string): void {
  if (!state.hidden.has(id)) return;
  const hidden = new Set(state.hidden);
  hidden.delete(id);
  setState({ hidden });
}

/**
 * Message to show instead of emitting while the socket is down. Socket.IO
 * would buffer the event and replay it on reconnect — long after the UI gave
 * up waiting — so lobby actions fail fast instead.
 */
export function offlineError(): string | null {
  return socket.connected ? null : 'Not connected to the server. Reconnecting…';
}

/**
 * Cancel one of my seeks. It disappears at once and comes back if the server
 * refuses. Resolves with an error message, or null on success.
 */
export async function cancelSeek(id: string): Promise<string | null> {
  const offline = offlineError();
  if (offline) return offline;
  hideSeek(id);
  const r = await emitAck('seek:cancel', { seekId: id });
  if (r.ok) return null;
  unhideSeek(id);
  return r.error;
}

function rememberSeekMeta(id: string, meta: { allowBots: boolean }): void {
  seekMeta.set(id, meta);
  try {
    sessionStorage.setItem(META_KEY, JSON.stringify([...seekMeta].slice(-20)));
  } catch {
    /* storage full or disabled: the in-memory copy is enough */
  }
}

/** Whether a seek created in this browser session allows a computer to accept it (undefined if unknown). */
export function seekAllowsBots(id: string): boolean | undefined {
  return seekMeta.get(id)?.allowBots;
}
