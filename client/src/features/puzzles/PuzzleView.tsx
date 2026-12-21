/**
 * Solving one puzzle: the board, the task, feedback on every move, the
 * opponent's answers, "Show solution", and the success state. Remount with
 * a `key` to start a puzzle over.
 *
 * The position appears as it was before the opponent's last move, and that
 * move is then played in, so the player sees what just happened.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { isLegal, stoneOf, toCoord } from '@gir/shared';
import { Board, type BoardMark } from '../../components/board/Board';
import { playSound } from '../../lib/sound';
import { usePreferences } from '../../state/session';
import { MoveInput } from '../analysis/MoveInput';
import { finishPuzzle, ratePuzzle, usePuzzleProgress } from './progress';
import {
  analysisLink,
  isOver,
  lineIndices,
  movesLeft,
  opponentReply,
  outcomeOf,
  promptText,
  revealNext,
  startPuzzle,
  tryMove,
  type PuzzleState,
} from './session';
import { THEME_LABELS, type Puzzle } from './types';
import styles from './Puzzles.module.css';

/** How long the opponent "thinks" before answering, and the pace of "Show solution". */
const REPLY_MS = 450;
const REVEAL_MS = 750;
const INTRO_MS = 550;

/** Touch screens get tap-to-select, tap-again-to-play: a slip of the finger shouldn't cost rating. */
function coarsePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}

type Feedback = { kind: 'wrong' | 'illegal'; text: string; at: number | null } | { kind: 'good' } | null;

export function PuzzleView(props: {
  puzzle: Puzzle;
  /** Above the prompt: "Puzzle of the day", a back link, … */
  kicker: ReactNode;
  /** The button shown when the puzzle is over. */
  next: ReactNode;
  /** Extra panel content under the actions (filter, links). */
  footer?: ReactNode;
}) {
  const { puzzle, kicker, next, footer } = props;
  const prefs = usePreferences();
  const progress = usePuzzleProgress();
  const [state, setState] = useState<PuzzleState>(() => startPuzzle(puzzle));
  const [intro, setIntro] = useState(state.before !== state.start);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [delta, setDelta] = useState<number | null>(null);
  /** A tapped point waiting for a second tap (touch, or the "confirm moves" setting). */
  const [pending, setPending] = useState<number | null>(null);
  const touch = useMemo(coarsePointer, []);
  const confirmFirst = touch || prefs.confirmMoves === 'always';
  /** Whether this attempt has been rated (only first attempts ever are). */
  const decided = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const size = state.start.size;
  const line = useMemo(() => lineIndices(puzzle, size), [puzzle, size]);

  // Play the opponent's last move in.
  useEffect(() => {
    if (!intro) return;
    const t = window.setTimeout(() => {
      setIntro(false);
      playSound(state.start.lastCaptured.length ? 'capture' : 'move');
    }, INTRO_MS);
    return () => window.clearTimeout(t);
  }, [intro, state.start]);

  // The opponent answers a right move after a short pause.
  useEffect(() => {
    if (state.phase !== 'reply') return;
    const t = window.setTimeout(() => {
      const n = opponentReply(stateRef.current);
      setState(n);
      playSound(n.fading.length ? 'capture' : 'move');
      setFeedback(null);
    }, REPLY_MS);
    return () => window.clearTimeout(t);
  }, [state.phase, state.step]);

  // "Show solution" plays the line out at a calm pace.
  useEffect(() => {
    if (state.phase !== 'reveal') return;
    const t = window.setTimeout(() => {
      const n = revealNext(stateRef.current);
      setState(n);
      playSound(n.position.outcome ? 'end' : n.fading.length ? 'capture' : 'move');
    }, REVEAL_MS);
    return () => window.clearTimeout(t);
  }, [state.phase, state.step]);

  const rate = (won: boolean) => {
    if (decided.current) return;
    decided.current = true;
    setDelta(ratePuzzle(puzzle, won));
  };

  const onMove = (idx: number): string | void => {
    if (intro || state.phase !== 'playing') return;
    setPending(null);
    const r = tryMove(state, idx);
    if (r.verdict === 'illegal') {
      setFeedback({ kind: 'illegal', text: r.message ?? 'That move is not allowed.', at: null });
      return r.message;
    }
    if (r.verdict === 'wrong') {
      playSound('error');
      rate(false);
      setState(r.state);
      setFeedback({ kind: 'wrong', text: r.message ?? 'That’s not it.', at: idx });
      return;
    }
    setState(r.state);
    const captured = r.state.fading.length > 0;
    if (r.verdict === 'solved') {
      playSound('win');
      rate(true);
      finishPuzzle(puzzle, r.state.mistakes ? 'mistakes' : 'clean');
      setFeedback(null);
    } else {
      playSound(captured ? 'capture' : 'move');
      setFeedback({ kind: 'good' });
    }
  };

  const onBoard = (idx: number) => {
    if (intro || state.phase !== 'playing') return;
    if (confirmFirst && pending !== idx && isLegal(state.position, idx)) {
      setPending(idx);
      setFeedback(null);
      return;
    }
    onMove(idx);
  };

  // Enter plays the selected point, Escape drops it.
  useEffect(() => {
    if (pending === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        onMove(pending);
      } else if (e.key === 'Escape') setPending(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const showSolution = () => {
    if (isOver(state)) return;
    setPending(null);
    rate(false);
    finishPuzzle(puzzle, 'revealed');
    setFeedback(null);
    const cur = state.phase === 'reply' ? opponentReply(state) : state;
    const n = revealNext(cur);
    setState(n);
    playSound(n.fading.length ? 'capture' : 'move');
  };

  const restart = () => {
    const fresh = startPuzzle(puzzle);
    setState(fresh);
    setIntro(fresh.before !== fresh.start);
    setFeedback(null);
    setDelta(null);
    setPending(null);
  };

  const over = isOver(state);
  const outcome = outcomeOf(state);
  const pos = intro ? state.before : state.position;
  const solverStone = stoneOf(state.solver);

  const marks = useMemo<BoardMark[]>(() => {
    if (over || !state.wrong || feedback?.kind !== 'wrong') return [];
    return state.position.board[state.wrong.idx] === 0 ? [{ idx: state.wrong.idx, kind: 'cross', color: 'var(--bad)' }] : [];
  }, [over, state, feedback]);

  // Once over, number the solution's stones so the line can be read back.
  const numbers = useMemo(() => {
    if (!over) return null;
    const m = new Map<number, number>();
    line.slice(0, state.step).forEach((idx, i) => m.set(idx, i + 1));
    return m;
  }, [over, line, state.step]);

  const fading = intro
    ? undefined
    : state.step === 0
      ? state.start.lastCaptured.map((idx) => ({ idx, stone: state.before.board[idx] as 1 | 2 }))
      : state.fading;

  const total = Math.ceil(line.length / 2);
  const done = total - (state.phase === 'solved' || state.phase === 'failed' ? 0 : movesLeft(state));
  const mover = state.solver === 'black' ? 'Black' : 'White';

  return (
    <div className={styles.layout}>
      <div className={`box box-pad ${styles.head}`}>
        <div className={styles.kicker}>{kicker}</div>
        <p className={styles.prompt}>
          <span className={`stone-icon ${state.solver}`} aria-hidden="true" />
          <span>{promptText(puzzle, state.solver)}</span>
        </p>
        {puzzle.kind === 'win' && total > 1 && (
          <div className={styles.pips} aria-label={`Move ${Math.min(done + 1, total)} of ${total}`}>
            {Array.from({ length: total }, (_, i) => (
              <span key={i} className={`${styles.pip} ${i < done ? styles.pipDone : ''}`} />
            ))}
          </div>
        )}
      </div>

      <div className={styles.board}>
        <Board
          board={pos.board}
          size={size}
          lastMove={pos.lastMove}
          ko={over ? null : pos.ko}
          winLine={pos.outcome?.line ?? null}
          fading={fading}
          fadeKey={intro ? 'intro' : state.step}
          marks={marks}
          numbers={numbers}
          turn={!intro && state.phase === 'playing' ? solverStone : null}
          onPlay={onBoard}
          pending={!intro && state.phase === 'playing' ? pending : null}
          canPlay={(idx) => isLegal(state.position, idx)}
          coordinates={prefs.coordinates}
          theme={prefs.boardTheme}
          highlightLastMove={prefs.highlightLastMove}
          ariaLabel={`Puzzle board. ${mover} to play.`}
        />
      </div>

      <div className={`box box-pad ${styles.side}`}>
        <div className={styles.feedback} aria-live="polite">
          {state.phase === 'solved' ? (
            <div className={styles.success} role="status">
              <span className={styles.check} aria-hidden="true" />
              <div>
                <strong>{state.mistakes ? 'Solved' : puzzle.kind === 'defend' ? 'Saved!' : 'Solved!'}</strong>
                <span>
                  {state.mistakes
                    ? `With ${state.mistakes === 1 ? 'a mistake' : `${state.mistakes} mistakes`} on the way.`
                    : puzzle.kind === 'defend'
                      ? 'That was the only move that holds.'
                      : puzzle.winIn === 1
                        ? 'Five in a row.'
                        : `Five in a row in ${puzzle.winIn} moves.`}
                </span>
              </div>
            </div>
          ) : state.phase === 'failed' || state.phase === 'reveal' ? (
            <div className="alert alert-info">
              {state.phase === 'reveal' ? 'Playing the solution…' : 'That’s the solution. The numbers show the order of the moves.'}
            </div>
          ) : pending !== null && state.phase === 'playing' ? (
            <p className={styles.hint}>
              {touch ? 'Tap' : 'Click'} <strong>{toCoord(pending, size)}</strong> again to play it{touch ? '' : ' (or press Enter)'}.
            </p>
          ) : feedback?.kind === 'wrong' || feedback?.kind === 'illegal' ? (
            <div className="alert alert-error">
              {feedback.at !== null && <strong>{toCoord(feedback.at, size)}: </strong>}
              {feedback.text} {feedback.kind === 'wrong' && 'Try again.'}
            </div>
          ) : feedback?.kind === 'good' ? (
            <p className={styles.good}>{state.phase === 'reply' ? 'Good move. Now the reply…' : `Good. ${movesLeft(state) === 1 ? 'Finish it.' : 'Keep going.'}`}</p>
          ) : (
            <p className={styles.hint}>
              {intro
                ? `${mover === 'Black' ? 'White' : 'Black'} plays…`
                : puzzle.kind === 'defend'
                  ? 'Only one move stops it. Every other move loses.'
                  : puzzle.winIn === 1
                    ? 'One move wins. Find it.'
                    : `Whatever ${mover === 'Black' ? 'White' : 'Black'} does, make five within ${puzzle.winIn} moves.`}
            </p>
          )}
        </div>

        {over && (
          <p className={styles.result}>
            {delta !== null ? (
              <>
                Puzzle rating <strong>{progress.rating}</strong>{' '}
                <span className={delta >= 0 ? styles.up : styles.down}>{delta >= 0 ? `+${delta}` : `−${-delta}`}</span>
              </>
            ) : (
              <span className="muted">Not rated: you have played this puzzle before.</span>
            )}
          </p>
        )}

        <div className={styles.actions}>
          {over ? (
            <>
              {next}
              <button type="button" className="btn btn-ghost" onClick={restart}>
                Try again
              </button>
              <Link to={analysisLink(state)} className="btn btn-ghost">
                Analyse
              </Link>
            </>
          ) : (
            <button
              type="button"
              className={`btn ${state.mistakes >= 2 ? 'btn-accent' : 'btn-ghost'}`}
              onClick={showSolution}
              disabled={intro || state.phase === 'reveal'}
            >
              Show solution
            </button>
          )}
        </div>

        {over && outcome !== 'clean' && <p className={styles.retryNote}>Retries are not rated, but they are good practice.</p>}

        {!over && (
          <div className={styles.moveInput}>
            <MoveInput size={size} onMove={onMove} disabled={intro || state.phase !== 'playing'} label="Type your move" />
          </div>
        )}

        <dl className={styles.meta}>
          <div>
            <dt>Difficulty</dt>
            <dd>{puzzle.rating}</dd>
          </div>
          <div>
            <dt>Themes</dt>
            <dd>{over ? [puzzle.kind === 'win' ? `Win in ${puzzle.winIn}` : null, ...puzzle.themes.map((t) => THEME_LABELS[t])].filter(Boolean).join(', ') : 'Shown after solving'}</dd>
          </div>
        </dl>

        {footer}
      </div>
    </div>
  );
}
