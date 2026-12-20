/**
 * useGame — the live state of one game, for the game page.
 *
 * - Fetches the game over REST for a fast first paint (and a clean 404).
 * - Joins the game's socket room with 'game:watch' on every (re)connect and
 *   leaves with 'game:unwatch' on unmount.
 * - Applies every 'game:state' (a full GameView; stale ones are ignored by
 *   comparing `serverNow`) and merges 'game:chat' messages.
 * - Moves are optimistic: the stone shows at once and is rolled back with a
 *   toast if the server refuses it. A safety net re-syncs if the confirming
 *   state never arrives.
 * - Plays the move/capture sound for every new move and, when the game
 *   finishes while open, the end sound: 'win' or 'lose' for its players,
 *   'end' for a draw, an aborted game or spectators.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Ack, ChatMessage, GameAction, GameStatus, GameView, Position } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { api, ApiError, errorMessage } from '../../lib/api';
import { emitAck, noteServerTime, socket, useOnConnect, useSocketEvent } from '../../lib/socket';
import { playSound } from '../../lib/sound';
import { useSession } from '../../state/session';
import { endSound, extendReplay, mergeChat, personalOutcome, playerColor, type ReplayState } from './logic';
import { useMountedRef } from './useMountedRef';

export type LoadState = 'loading' | 'ready' | 'notFound' | 'error';

export interface GameController {
  load: LoadState;
  loadError: string | null;
  view: GameView | null;
  chat: ChatMessage[];
  /** Moves as displayed: the server's moves plus an optimistic move awaiting the server. */
  moves: readonly string[];
  /** positions[n] = position after n displayed moves. */
  positions: readonly Position[];
  /** Ply (1-based) of the optimistic move, or null. */
  optimisticPly: number | null;
  /** Play `move` (a coordinate) for the viewer. Resolves false if it was refused. */
  submitMove(move: string): Promise<boolean>;
  /** Resign, offers, rematch… Shows a toast on failure. */
  act(action: GameAction): Promise<Ack<{ gameId?: string }>>;
  /** Resolves with an error message, or null when sent. */
  sendChat(text: string): Promise<string | null>;
  retry(): void;
}

interface Optimistic {
  /** Number of server moves the optimistic move was played on top of. */
  base: number;
  move: string;
}

const EMPTY: readonly string[] = [];
/** If the server confirmed a move but no state followed within this time, re-sync. */
const RESYNC_AFTER_MS = 4000;

const ACTION_FAILED: Record<GameAction, string> = {
  resign: 'Could not resign',
  abort: 'Could not abort the game',
  drawOffer: 'Could not offer a draw',
  drawAccept: 'Could not accept the draw',
  drawDecline: 'Could not decline the draw',
  takebackOffer: 'Could not ask for a takeback',
  takebackAccept: 'Could not accept the takeback',
  takebackDecline: 'Could not decline the takeback',
  rematchOffer: 'Could not offer a rematch',
  rematchAccept: 'Could not start the rematch',
  rematchDecline: 'Could not decline the rematch',
  claimVictory: 'Could not claim victory',
};

const isNotFound = (msg: string) => /not found|no such game|unknown game/i.test(msg);

export function useGame(gameId: string): GameController {
  const toast = useToast();
  const [view, setView] = useState<GameView | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [load, setLoad] = useState<{ state: LoadState; error: string | null }>({ state: 'loading', error: null });
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null);
  const [attempt, setAttempt] = useState(0);

  const viewRef = useRef<GameView | null>(null);
  const mounted = useMountedRef();
  const inFlight = useRef(false);

  /** Accept a GameView unless it is for another game or older than what we have. */
  const applyView = useCallback(
    (g: GameView) => {
      if (!mounted.current || g.id !== gameId) return;
      const cur = viewRef.current;
      if (cur && g.serverNow < cur.serverNow) return;
      noteServerTime(g.serverNow);
      viewRef.current = g;
      setView(g);
      setLoad({ state: 'ready', error: null });
      // Drop the optimistic stone once the server's move count moved on (our
      // move landed, a takeback happened…) or the game ended.
      setOptimistic((o) => (o && (g.moves.length !== o.base || g.status !== 'active') ? null : o));
    },
    [gameId],
  );

  const watch = useCallback(async () => {
    const r = await emitAck('game:watch', { gameId });
    if (!mounted.current) return;
    if (r.ok) {
      applyView(r.game);
      setChat((c) => mergeChat(c, r.chat));
    } else if (!viewRef.current) {
      setLoad((l) => (l.state === 'notFound' ? l : { state: isNotFound(r.error) ? 'notFound' : 'error', error: r.error }));
    }
  }, [gameId, applyView]);

  // First paint over REST (also the authoritative "does this game exist").
  useEffect(() => {
    let cancelled = false;
    api.get<GameView>(`/api/games/${encodeURIComponent(gameId)}`).then(
      (g) => {
        if (!cancelled) applyView(g);
      },
      (err: unknown) => {
        if (cancelled || viewRef.current) return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 400)) setLoad({ state: 'notFound', error: null });
        // 401/403: the session cookie is still being created; the socket watch will load the game.
        else if (!(err instanceof ApiError && (err.status === 401 || err.status === 403)) && !socket.connected) {
          setLoad({ state: 'error', error: errorMessage(err) });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [gameId, attempt, applyView]);

  useOnConnect(() => void watch(), [watch]);
  useEffect(
    () => () => {
      socket.emit('game:unwatch', { gameId });
    },
    [gameId],
  );

  // Leaving the page (closing the tab, typing another address, entering the
  // back/forward cache) does not unmount React, and a frozen page keeps its
  // socket open: say goodbye explicitly so the opponent's "left the game"
  // countdown starts at once. Re-join when the page is restored.
  useEffect(() => {
    const onHide = () => {
      if (socket.connected) socket.emit('game:unwatch', { gameId });
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted && socket.connected) void watch();
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
    };
  }, [gameId, watch]);

  useSocketEvent('game:state', applyView);
  useSocketEvent('game:chat', (m) => {
    if (m.gameId === gameId) setChat((c) => mergeChat(c, [m]));
  });

  const retry = useCallback(() => {
    setLoad({ state: 'loading', error: null });
    setAttempt((a) => a + 1);
    if (socket.connected) void watch();
  }, [watch]);

  /* ---------------- displayed moves & positions ---------------- */

  const moves = useMemo<readonly string[]>(() => {
    if (!view) return EMPTY;
    if (optimistic && optimistic.base === view.moves.length && view.status === 'active') return [...view.moves, optimistic.move];
    return view.moves;
  }, [view, optimistic]);

  const replayRef = useRef<ReplayState | null>(null);
  const replay = useMemo(() => {
    const r = extendReplay(replayRef.current, moves);
    replayRef.current = r;
    return r;
  }, [moves]);

  const optimisticPly = view && optimistic && moves.length > view.moves.length ? moves.length : null;

  /* ---------------- sounds ---------------- */

  const latestPly = replay.positions.length - 1;
  const hasView = view !== null;
  const soundPly = useRef<number | null>(null);
  useEffect(() => {
    if (!hasView) return;
    const prev = soundPly.current;
    soundPly.current = latestPly;
    if (prev === null || latestPly <= prev) return;
    playSound(replay.positions[latestPly].lastCaptured.length > 0 ? 'capture' : 'move');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestPly, hasView]);

  const { me } = useSession();
  const status: GameStatus | null = view?.status ?? null;
  const ending = endSound(view ? personalOutcome(view, playerColor(view, me?.id)) : null);
  const prevStatus = useRef<GameStatus | null>(null);
  useEffect(() => {
    const was = prevStatus.current;
    prevStatus.current = status;
    if (was === 'active' && status && status !== 'active') {
      // Let the last move's clack finish first.
      const t = window.setTimeout(() => playSound(ending), 150);
      return () => window.clearTimeout(t);
    }
    return undefined;
    // `ending` comes with the same update as `status`; it only matters when that changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  /* ---------------- commands ---------------- */

  const submitMove = useCallback(
    async (move: string): Promise<boolean> => {
      const g = viewRef.current;
      if (!g || g.status !== 'active' || inFlight.current) return false;
      const base = g.moves.length;
      inFlight.current = true;
      setOptimistic({ base, move });
      const r = await emitAck('game:move', { gameId, move, ply: base });
      inFlight.current = false;
      if (!mounted.current) return r.ok;
      if (!r.ok) {
        setOptimistic((o) => (o && o.base === base ? null : o));
        playSound('error');
        toast({ kind: 'error', title: `${move} was not played`, body: r.error });
        void watch();
        return false;
      }
      window.setTimeout(() => {
        const cur = viewRef.current;
        if (!mounted.current || !cur || cur.status !== 'active' || cur.moves.length !== base) return;
        void watch().then(() => {
          if (mounted.current) setOptimistic((o) => (o && o.base === base ? null : o));
        });
      }, RESYNC_AFTER_MS);
      return true;
    },
    [gameId, toast, watch],
  );

  const act = useCallback(
    async (action: GameAction) => {
      const r = await emitAck('game:action', { gameId, action });
      if (!r.ok && mounted.current) toast({ kind: 'error', title: ACTION_FAILED[action], body: r.error });
      return r;
    },
    [gameId, toast],
  );

  const sendChat = useCallback(
    async (text: string) => {
      const r = await emitAck('game:chat', { gameId, text });
      return r.ok ? null : r.error;
    },
    [gameId],
  );

  return {
    load: load.state,
    loadError: load.error,
    view,
    chat,
    moves,
    positions: replay.positions,
    optimisticPly,
    submitMove,
    act,
    sendChat,
    retry,
  };
}
