/**
 * Analysis board.
 *   /analysis                    empty board
 *   /analysis?moves=G7,H8&ply=1  a line from a share link (optional setup: black=, white=, turn=)
 *   /analysis/:gameId            a finished game, loaded from GET /api/games/:id
 *   /analysis/:gameId?review=1   …with the game review starting by itself
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { fromCoord, initialPosition, replay, type GameView } from '@gir/shared';
import { AnalysisBoard } from '../features/analysis/AnalysisBoard';
import { parseAnalysisSearch, type AnalysisStart } from '../features/analysis/record';
import { usePageTitle } from '../features/learn/usePageTitle';
import { api, ApiError, errorMessage } from '../lib/api';
import styles from '../features/analysis/Analysis.module.css';

export default function Analysis() {
  const { gameId } = useParams();
  const { search } = useLocation();
  if (gameId) return <GameAnalysis key={gameId} gameId={gameId} autoReview={new URLSearchParams(search).get('review') === '1'} />;
  return <LinkAnalysis key={search} search={search} />;
}

function LinkAnalysis({ search }: { search: string }) {
  const initial = useMemo(() => parseAnalysisSearch(search), [search]);
  return <AnalysisBoard initial={initial} />;
}

type LoadState = { kind: 'loading' } | { kind: 'error'; message: string; notFound: boolean } | { kind: 'ready'; game: GameView };

function GameAnalysis({ gameId, autoReview }: { gameId: string; autoReview: boolean }) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    api
      .get<GameView>(`/api/games/${encodeURIComponent(gameId)}`)
      .then((game) => {
        if (!cancelled) setState({ kind: 'ready', game });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const notFound = err instanceof ApiError && err.status === 404;
        setState({ kind: 'error', message: notFound ? 'This game does not exist.' : errorMessage(err), notFound });
      });
    return () => {
      cancelled = true;
    };
  }, [gameId, attempt]);

  if (state.kind === 'loading') {
    return (
      <div className="loading-block" aria-busy="true">
        <div className="spinner" aria-label="Loading the game" />
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <Problem title={state.notFound ? 'Game not found' : 'Could not load the game'} text={state.message}>
        {!state.notFound && (
          <button type="button" className="btn btn-primary" onClick={retry}>
            Try again
          </button>
        )}
        <Link to="/analysis" className="btn btn-ghost">
          Open an empty board
        </Link>
      </Problem>
    );
  }
  const game = state.game;
  if (game.status === 'active') {
    return (
      <Problem title="Game in progress" text="This game is still being played. You can analyse it once it is over.">
        <Link to={`/game/${game.id}`} className="btn btn-primary">
          Go to the game
        </Link>
        <Link to="/analysis" className="btn btn-ghost">
          Open an empty board
        </Link>
      </Problem>
    );
  }
  return <ReadyGame game={game} autoReview={autoReview} />;
}

function ReadyGame({ game, autoReview }: { game: GameView; autoReview: boolean }) {
  const initial = useMemo<AnalysisStart>(() => {
    // Finished games are always legal; keep the legal prefix just in case.
    const { error } = replay(game.moves);
    const legal = error ? game.moves.slice(0, error.ply) : game.moves;
    return {
      start: initialPosition(),
      moves: legal.map((c) => fromCoord(c)!),
      ply: null,
      tags: {},
      warning: error ? `Move ${error.ply + 1} (${error.move}) of this game could not be replayed.` : null,
    };
  }, [game]);
  return <AnalysisBoard initial={initial} game={game} autoReview={autoReview} />;
}

function Problem({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  usePageTitle(title);
  return (
    <div className="page-narrow">
      <div className="box box-pad center">
        <h1>{title}</h1>
        <p className="muted">{text}</p>
        <div className={styles.problemActions}>
          {children}
        </div>
      </div>
    </div>
  );
}
