/**
 * The game page: play, spectate and review one game.
 *
 * Layout (Lichess-like): game info + chat | board | clocks, players, moves
 * and controls. Below 800 px everything stacks: opponent, board, you,
 * controls, moves, info, chat.
 *
 * This component owns the view-only state — which move is being looked at,
 * the stone awaiting confirmation, the premove, the illegal-move hint — and
 * wires keyboard shortcuts (←/→/Home/End/↑/↓ through history, Enter/Escape to
 * confirm or cancel a pending move, Escape to cancel a premove). Live game
 * state comes from useGame().
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ILLEGAL_MESSAGES,
  illegalReason,
  isLegal,
  opposite,
  stoneOf,
  toCoord,
  type Color,
  type MyGamesResponse,
} from '@gir/shared';
import { Board } from '../../components/board/Board';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/api';
import { resultSentence } from '../../lib/format';
import { showDesktopNotification } from '../../lib/notify';
import { useConnectionStatus } from '../../lib/socket';
import { playSound } from '../../lib/sound';
import { usePreferences, useSession } from '../../state/session';
import { ActionBar } from './ActionBar';
import { Chat } from './Chat';
import { ConfirmMove } from './ConfirmMove';
import { GameInfo } from './GameInfo';
import { GameOverPanel } from './GameOverPanel';
import { IconEye } from './icons';
import {
  displayName,
  documentTitle,
  fadingStones,
  moveAnnouncement,
  navTarget,
  needsConfirmation,
  nextGameAwaiting,
  playerColor,
} from './logic';
import { MoveInput, type MoveAttempt } from './MoveInput';
import { MoveList } from './MoveList';
import { OfferBanner } from './OfferBanner';
import { PlayerCard } from './PlayerCard';
import { canPremove, pickPremove, premoveCancelText, premoveStep, type Premove, type PremoveContext } from './premove';
import { StatusNotices } from './StatusNotices';
import { useGame } from './useGame';
import styles from './GameScreen.module.css';

const NOTICE_MS = 3500;
const BASE_TITLE = 'Go in Row';

export function GameScreen({ gameId }: { gameId: string }) {
  const game = useGame(gameId);
  const { view, positions, moves, optimisticPly, act, submitMove, sendChat } = game;
  const { me, updatePreferences } = useSession();
  const prefs = usePreferences();
  const navigate = useNavigate();
  const toast = useToast();
  const online = useConnectionStatus() === 'connected';
  const toggleChat = useCallback(
    (chat: boolean) => {
      updatePreferences({ chat }).catch((err) => toast({ kind: 'error', title: 'Could not save the chat setting', body: errorMessage(err) }));
    },
    [updatePreferences, toast],
  );

  const [viewPly, setViewPly] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [premove, setPremove] = useState<Premove | null>(null);
  const [notice, setNotice] = useState<{ text: string; key: number } | null>(null);
  const [nextGameId, setNextGameId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  /* ---------------- derived state ---------------- */

  const myColor: Color | null = view && me ? playerColor(view, me.id) : null;
  const isPlayer = myColor !== null;
  const active = view?.status === 'active';
  const latestPly = positions.length - 1;
  const shownPly = viewPly === null ? latestPly : Math.min(viewPly, latestPly);
  const isLive = shownPly === latestPly;
  const livePos = positions[latestPly];
  const shownPos = positions[shownPly];
  /** It is my move at the live position and nothing is in flight. */
  const myTurn =
    !!view && active && myColor !== null && online && optimisticPly === null && view.moves.length === latestPly && !livePos.outcome && livePos.toMove === myColor;
  const canClickBoard = myTurn && isLive;
  const confirmFirst = view ? needsConfirmation(prefs.confirmMoves, view.timeControl) : false;
  const premoveContext = useMemo<PremoveContext | null>(
    () =>
      view
        ? {
            enabled: prefs.premoves,
            timeControl: view.timeControl,
            status: view.status,
            me: myColor,
            moves,
            live: livePos,
            viewingLive: isLive,
          }
        : null,
    [view, prefs.premoves, myColor, moves, livePos, isLive],
  );
  /** Clicks and typed moves set a premove (the opponent is to move in a real-time game). */
  const premoveMode = online && premoveContext !== null && canPremove(premoveContext);

  const select = useCallback(
    (ply: number) => {
      if (ply < latestPly) setPending(null);
      setViewPly(ply >= latestPly ? null : Math.max(0, ply));
    },
    [latestPly],
  );

  /* ---------------- moves ---------------- */

  const showNotice = useCallback((text: string) => setNotice({ text, key: Date.now() }), []);

  const attempt = useCallback(
    (idx: number): MoveAttempt => {
      if (!myTurn) return 'rejected';
      if (!isLive) setViewPly(null);
      const reason = illegalReason(livePos, idx);
      if (reason) {
        showNotice(ILLEGAL_MESSAGES[reason]);
        playSound('error');
        return 'rejected';
      }
      setNotice(null);
      if (confirmFirst && pending !== idx) {
        setPending(idx);
        return 'pending';
      }
      setPending(null);
      void submitMove(toCoord(idx));
      return 'played';
    },
    [myTurn, isLive, livePos, confirmFirst, pending, submitMove, showNotice],
  );

  /** Set, move or (on its own point) cancel the premove. */
  const choosePremove = useCallback(
    (idx: number) => {
      if (!premoveContext) return;
      setNotice(null);
      setPremove((p) => pickPremove(p, idx, premoveContext));
    },
    [premoveContext],
  );

  /** A move typed during the opponent's turn: always sets the premove there (Escape cancels). */
  const typedMove = useCallback(
    (idx: number): MoveAttempt => {
      if (!premoveMode) return attempt(idx);
      if (livePos.board[idx] !== 0) {
        showNotice(ILLEGAL_MESSAGES.occupied);
        return 'rejected';
      }
      if (premove?.idx !== idx) choosePremove(idx);
      return 'premoved';
    },
    [premoveMode, attempt, livePos, premove, choosePremove, showNotice],
  );

  const onBoardPlay = useCallback((idx: number) => (premoveMode ? choosePremove(idx) : void attempt(idx)), [premoveMode, choosePremove, attempt]);
  // While premoving, every empty point is fine: legality is judged once the opponent has moved.
  const canPlay = useCallback((idx: number) => (premoveMode ? livePos.board[idx] === 0 : isLegal(livePos, idx)), [premoveMode, livePos]);
  const confirmPending = useCallback(() => {
    if (pending !== null) attempt(pending);
  }, [pending, attempt]);

  // A pending stone only makes sense on the position it was placed on.
  useEffect(() => setPending(null), [latestPly, myTurn]);

  // Leaving the page forgets the premove, also when the page is kept in the back/forward cache.
  useEffect(() => {
    const onHide = () => setPremove(null);
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  // Play the premove the moment the opponent's move arrives (submitMove sends
  // it on the new ply), or drop it: illegal now, takeback, game over, browsing…
  useEffect(() => {
    if (!premove || !premoveContext) return;
    const step = premoveStep(premove, premoveContext);
    if (step.kind === 'wait') return;
    setPremove(null);
    if (step.kind === 'play') void submitMove(step.coord);
    else if (step.kind === 'cancel') toast({ kind: 'info', title: `Premove ${step.coord} cancelled`, body: premoveCancelText(step.reason) });
  }, [premove, premoveContext, submitMove, toast]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [notice]);

  /* ---------------- keyboard ---------------- */

  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const el = e.target as HTMLElement | null;
    const tag = el?.tagName ?? '';
    if (pending !== null && e.key === 'Escape') {
      setPending(null);
      return;
    }
    if (premove !== null && e.key === 'Escape') {
      setPremove(null);
      return;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
    if (pending !== null && e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A') {
      e.preventDefault();
      confirmPending();
      return;
    }
    const target = navTarget(e.key, shownPly, latestPly);
    if (target === undefined) return;
    // Let ↑/↓ scroll the page when there is nowhere to go.
    if (target === shownPly && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return;
    e.preventDefault();
    select(target);
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  /* ---------------- side effects of live updates ---------------- */

  // Screen-reader announcements and the "your turn" desktop notification.
  const serverPly = view?.moves.length ?? null;
  const announcedPly = useRef<number | null>(null);
  useEffect(() => {
    if (!view || serverPly === null) return;
    const prev = announcedPly.current;
    announcedPly.current = serverPly;
    if (prev === null || serverPly === prev) return;
    if (serverPly < prev) {
      setAnnouncement(prev - serverPly === 1 ? 'The last move was taken back' : 'The last two moves were taken back');
      return;
    }
    const pos = positions[serverPly];
    const coord = view.moves[serverPly - 1];
    if (pos) setAnnouncement(moveAnnouncement(pos, coord));
    // No "your turn" when a premove answers at once.
    const premoveAnswers = !!premove && !!premoveContext && premoveStep(premove, premoveContext).kind === 'play';
    if (myColor && view.status === 'active' && view.toMove === myColor && !premoveAnswers && prefs.browserNotifications && view.timeControl.kind !== 'correspondence') {
      showDesktopNotification('Your turn', `${displayName(view[opposite(myColor)].user)} played ${coord}`, { tag: `turn-${view.id}` });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverPly]);

  const status = view?.status;
  const statusSeen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!view) return;
    const prev = statusSeen.current;
    statusSeen.current = view.status;
    if (prev === 'active' && view.status !== 'active') {
      setAnnouncement(resultSentence(view));
      setViewPly(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  // Follow an accepted rematch (only on the transition, not for old games).
  const rematchId = view?.rematchGameId ?? null;
  const rematchSeen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!view) return;
    const prev = rematchSeen.current;
    rematchSeen.current = rematchId;
    if (prev === null && rematchId && isPlayer) navigate(`/game/${rematchId}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rematchId, view !== null]);

  // Correspondence: once I've moved (or the game ended), offer a jump to the next game awaiting me.
  const awaitingOthers = !!view && view.timeControl.kind === 'correspondence' && isPlayer && (view.status !== 'active' || view.toMove !== myColor);
  const meId = me?.id;
  useEffect(() => {
    if (!awaitingOthers || !meId) {
      setNextGameId(null);
      return;
    }
    let cancelled = false;
    api.get<MyGamesResponse>('/api/me/games').then(
      (r) => {
        if (!cancelled) setNextGameId(nextGameAwaiting(r.games, meId, gameId));
      },
      () => {
        if (!cancelled) setNextGameId(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [awaitingOthers, meId, gameId, serverPly]);

  // Tab title.
  const notFound = game.load === 'notFound';
  const title = notFound ? `Game not found · ${BASE_TITLE}` : documentTitle(view, myColor);
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(
    () => () => {
      document.title = BASE_TITLE;
    },
    [],
  );

  const fading = useMemo(() => (shownPly > 0 ? fadingStones(positions[shownPly - 1], positions[shownPly]) : []), [positions, shownPly]);

  /* ---------------- render ---------------- */

  if (notFound) return <GameNotFound />;
  if (!view || !me) {
    if (game.load === 'error') {
      return (
        <div className="page-narrow">
          <div className="box box-pad center">
            <h1>Could not load the game</h1>
            <p className="muted">{game.loadError ?? 'Something went wrong.'}</p>
            <button type="button" className="btn btn-primary" onClick={game.retry}>
              Try again
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="loading-block" aria-busy="true">
        <div className="spinner" role="status" aria-label="Loading game" />
      </div>
    );
  }

  const bottomColor: Color = myColor ?? 'black';
  const topColor = opposite(bottomColor);
  const boardLabel = `Go in Row board, ${shownPly === 0 ? 'empty' : `after move ${shownPly}`}${isLive ? '' : ` of ${latestPly}`}${myTurn ? ', your turn' : ''}${premove ? `, premove ${toCoord(premove.idx)}` : ''}`;

  return (
    <div className={styles.game}>
      <div className={styles.left}>
        <div className={styles.leftInner}>
          <GameInfo view={view} spectator={!isPlayer} className={styles.meta} />
          <Chat
            messages={game.chat}
            canChat={isPlayer}
            enabled={prefs.chat}
            onToggle={toggleChat}
            send={sendChat}
            disabled={!online}
            className={`${styles.chat} ${isPlayer && prefs.chat ? '' : styles.chatNote}`}
          />
        </div>
      </div>

      <div
        className={styles.boardCol}
        onContextMenu={(e) => {
          // Right-click cancels a premove, as on Lichess.
          if (premove === null) return;
          e.preventDefault();
          setPremove(null);
        }}
      >
        <Board
          board={shownPos.board}
          lastMove={shownPos.lastMove}
          ko={shownPos.ko}
          winLine={shownPos.outcome?.line ?? null}
          fading={fading}
          fadeKey={shownPly}
          turn={(canClickBoard || premoveMode) && myColor ? stoneOf(myColor) : null}
          canPlay={canPlay}
          onPlay={onBoardPlay}
          pending={canClickBoard ? pending : null}
          premove={premove && myColor ? { idx: premove.idx, stone: stoneOf(myColor) } : null}
          coordinates={prefs.coordinates}
          theme={prefs.boardTheme}
          highlightLastMove={prefs.highlightLastMove}
          ariaLabel={boardLabel}
        />
        {notice && (
          <p key={notice.key} className={styles.illegal} role="alert">
            {notice.text}
          </p>
        )}
      </div>

      <div className={styles.under}>
        {!isPlayer && (
          <span className={styles.watching}>
            <IconEye /> Watching
          </span>
        )}
        {!isLive && (
          <div className={styles.history}>
            <span>
              Viewing move {shownPly} of {latestPly}
            </span>
            <button type="button" className="btn btn-accent btn-sm" onClick={() => setViewPly(null)}>
              {active ? 'Back to live' : 'Last move'}
            </button>
          </div>
        )}
        {premove && (
          <div className={styles.premove} role="status">
            <span>
              Premove <strong>{toCoord(premove.idx)}</strong>
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPremove(null)} aria-label={`Cancel premove ${toCoord(premove.idx)}`}>
              Cancel
            </button>
          </div>
        )}
        {isPlayer && active && <MoveInput enabled={myTurn || premoveMode} premove={premoveMode} onMove={typedMove} className={styles.moveInput} />}
      </div>

      <div className={styles.side}>
        <div className={styles.sideInner}>
          <PlayerCard view={view} color={topColor} position={shownPos} mine={topColor === myColor} placement="top" className={styles.topCard} />
          <div className={styles.panel}>
            <MoveList
              moves={moves}
              positions={positions}
              shownPly={shownPly}
              latestPly={latestPly}
              optimisticPly={optimisticPly}
              onSelect={select}
              over={!active}
              className={styles.moves}
            />
            <div className={styles.controls}>
              <StatusNotices view={view} me={myColor} act={act} nextGameId={nextGameId} disabled={!online} />
              {isPlayer && myColor && <OfferBanner view={view} me={myColor} act={act} disabled={!online} />}
              {pending !== null && myTurn && <ConfirmMove idx={pending} onConfirm={confirmPending} onCancel={() => setPending(null)} />}
              <GameOverPanel view={view} me={myColor} act={act} nextGameId={nextGameId} disabled={!online} />
              {isPlayer && myColor && <ActionBar view={view} me={myColor} act={act} disabled={!online} />}
            </div>
          </div>
          <PlayerCard view={view} color={bottomColor} position={shownPos} mine={bottomColor === myColor} placement="bottom" className={styles.bottomCard} />
        </div>
      </div>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </div>
  );
}

function GameNotFound() {
  return (
    <div className="page-narrow">
      <div className="box box-pad center">
        <h1>Game not found</h1>
        <p className="muted">There is no game at this address. The link may be mistyped, or the game never started.</p>
        <div className={styles.notFoundActions}>
          <Link to="/" className="btn btn-primary">
            Back to the lobby
          </Link>
          <Link to="/watch" className="btn btn-ghost">
            Watch games
          </Link>
        </div>
      </div>
    </div>
  );
}
