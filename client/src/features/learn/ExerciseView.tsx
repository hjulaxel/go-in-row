/**
 * One tutorial exercise: the board, the task, feedback on each attempt
 * (checked by the rules engine via `attempt()`), a hint, and a keyboard
 * move input. Remount with a `key` to restart an exercise.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { isLegal, stoneOf, toCoord, type Position } from '@gir/shared';
import { Board, type BoardMark } from '../../components/board/Board';
import { playSound } from '../../lib/sound';
import { usePreferences } from '../../state/session';
import { MoveInput } from '../analysis/MoveInput';
import { attempt } from './goals';
import { exerciseStart, type Exercise } from './lessons';
import { parseCoords } from './setup';
import styles from './Learn.module.css';

type ViewState =
  | { kind: 'playing'; tried: number | null; message: string | null; focus: number[] }
  | { kind: 'solved'; after: Position; captured: number[]; wonOutright: boolean };

export function ExerciseView(props: {
  exercise: Exercise;
  /** Called once when the exercise is solved. */
  onSolved: () => void;
  /** The "continue" button shown after solving (next exercise / next lesson). */
  next: ReactNode;
  /** Optional header rendered above the prompt (lesson title, steps). */
  head: ReactNode;
}) {
  const { exercise, onSolved, next, head } = props;
  const prefs = usePreferences();
  const start = useMemo(() => exerciseStart(exercise), [exercise]);
  const size = start.size;
  const [state, setState] = useState<ViewState>({ kind: 'playing', tried: null, message: null, focus: [] });
  const [showHint, setShowHint] = useState(false);
  const [mistakes, setMistakes] = useState(0);

  const solutionIdx = useMemo(() => parseCoords(exercise.solutions[0], size)[0], [exercise, size]);
  const mover = start.toMove === 'black' ? 'Black' : 'White';

  const tryMove = (idx: number): string | void => {
    if (state.kind === 'solved') return;
    const result = attempt(start, idx, exercise.goals);
    const custom = exercise.wrong?.[toCoord(idx, size)];
    if (result.result === 'solved') {
      setState({ kind: 'solved', after: result.after, captured: result.captured, wonOutright: result.wonOutright });
      const { outcome } = result.after;
      playSound(outcome ? (outcome.winner === start.toMove ? 'win' : 'end') : result.captured.length ? 'capture' : 'move');
      onSolved();
      return;
    }
    playSound('error');
    setMistakes((m) => m + 1);
    setState({
      kind: 'playing',
      tried: idx,
      message: custom ?? result.message,
      focus: result.result === 'wrong' ? result.focus : [],
    });
  };

  const restart = () => {
    setState({ kind: 'playing', tried: null, message: null, focus: [] });
    setShowHint(false);
  };

  const marks = useMemo<BoardMark[]>(() => {
    if (state.kind === 'solved') return [];
    const out: BoardMark[] = [];
    for (const m of exercise.marks ?? []) for (const idx of parseCoords(m.points, size)) out.push({ idx, kind: m.kind, color: 'var(--accent)' });
    for (const idx of state.focus) out.push({ idx, kind: 'circle', color: 'var(--accent)' });
    if (state.tried !== null && start.board[state.tried] === 0) out.push({ idx: state.tried, kind: 'cross', color: 'var(--bad)' });
    return out;
  }, [state, exercise, size, start]);

  const solved = state.kind === 'solved';
  const shown = solved ? state.after : start;
  const fading = solved ? state.captured.map((idx) => ({ idx, stone: start.board[idx] as 1 | 2 })) : undefined;

  return (
    <div className={styles.lesson}>
      <div className={`box box-pad ${styles.lessonHead}`}>{head}</div>

      <div className={styles.lessonBoard}>
        <Board
          board={shown.board}
          size={size}
          lastMove={shown.lastMove}
          ko={solved ? null : start.ko}
          winLine={shown.outcome?.line ?? null}
          fading={fading}
          fadeKey={solved ? 'solved' : undefined}
          marks={marks}
          hints={showHint && !solved ? [{ idx: solutionIdx, color: 'var(--primary)' }] : undefined}
          turn={solved ? null : stoneOf(start.toMove)}
          onPlay={(idx) => void tryMove(idx)}
          canPlay={(idx) => isLegal(start, idx)}
          coordinates
          theme={prefs.boardTheme}
          highlightLastMove={prefs.highlightLastMove}
          ariaLabel={`Exercise board, ${size}×${size}. ${mover} to play.`}
        />
      </div>

      <div className={`box box-pad ${styles.lessonSide}`}>
        <p className={styles.prompt}>
          <span className={`stone-icon ${start.toMove}`} aria-hidden="true" />
          <span>
            <span className="visually-hidden">{mover} to play. </span>
            {exercise.prompt}
          </span>
        </p>

        <div className={styles.feedback} aria-live="polite">
          {state.kind === 'solved' ? (
            <div className="alert alert-success" role="status">
              <strong>Correct!</strong>{' '}
              {state.wonOutright && !exercise.goals.some((g) => g.kind === 'five')
                ? 'Five in a row wins on the spot — even better than the goal.'
                : exercise.success}
            </div>
          ) : state.message ? (
            <div className="alert alert-error">
              {state.tried !== null && <strong>{toCoord(state.tried, size)}: </strong>}
              {state.message}
            </div>
          ) : null}
        </div>

        <div className={styles.actions}>
          {solved ? (
            <>
              {next}
              <button type="button" className="btn btn-ghost" onClick={restart}>
                Try again
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`btn ${mistakes >= 2 && !showHint ? 'btn-accent' : 'btn-ghost'}`}
                onClick={() => setShowHint(true)}
                disabled={showHint}
              >
                Show solution
              </button>
              {showHint && <span className={styles.hintText}>Play {exercise.solutions[0]} (circled on the board).</span>}
            </>
          )}
        </div>

        {!solved && (
          <div className={styles.moveInput}>
            <MoveInput size={size} onMove={(idx) => tryMove(idx)} label="Type your move" />
          </div>
        )}
      </div>
    </div>
  );
}
