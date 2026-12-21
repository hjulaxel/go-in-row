/**
 * Puzzle rush (rules in rush.ts): the start screen with the three modes and
 * your best scores, the run itself, and the summary with every puzzle of the
 * run, each linking to its own page to try again.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BOARD_SIZE, formatClock, isLegal, stoneOf, toCoord, type Stone } from '@gir/shared';
import { Board, type BoardMark } from '../../components/board/Board';
import { MiniBoard } from '../../components/board/MiniBoard';
import { playSound } from '../../lib/sound';
import { usePreferences } from '../../state/session';
import { MoveInput } from '../analysis/MoveInput';
import {
  buildRun,
  elapsed,
  formatDuration,
  modeMs,
  RUSH_MODES,
  rushMove,
  rushNext,
  rushReply,
  rushStop,
  rushSummary,
  rushTick,
  startRush,
  STRIKES,
  timeLeft,
  type RushMode,
  type RushState,
} from './rush';
import { modeScores, saveRush, setRushMode, useRushRecords, type ModeScores } from './rushRecords';
import { lineIndices, promptText } from './session';
import type { Puzzle } from './types';
import puzzleStyles from './Puzzles.module.css';
import styles from './Rush.module.css';

/** Quick, but long enough to see what happened. The clock runs throughout. */
const INTRO_MS = 250;
const REPLY_MS = 250;
const SOLVED_PAUSE_MS = 350;
/** After a miss: the cross and the right move stay up a little longer. */
const MISSED_PAUSE_MS = 900;
/** The last position stays up before the summary (not after "End run"). */
const OVER_PAUSE_MS = 1200;
const LOW_TIME_MS = 10_000;

const modeLabel = (mode: RushMode) => RUSH_MODES.find((m) => m.id === mode)?.label ?? mode;

type Screen =
  | { kind: 'start' }
  | { kind: 'run'; mode: RushMode; run: Puzzle[]; key: number }
  | { kind: 'over'; state: RushState; improved: 'best' | 'today' | null; previous: ModeScores };

export function PuzzleRush({ list }: { list: readonly Puzzle[] }) {
  const records = useRushRecords();
  const [screen, setScreen] = useState<Screen>({ kind: 'start' });
  const runs = useRef(0);

  const start = useCallback(
    (mode: RushMode) => {
      setRushMode(mode);
      runs.current += 1;
      setScreen({ kind: 'run', mode, run: buildRun(list), key: runs.current });
    },
    [list],
  );
  const finish = useCallback((state: RushState) => {
    const { improved, previous } = saveRush(state.mode, rushSummary(state).score);
    if (improved === 'best') playSound('win');
    setScreen({ kind: 'over', state, improved, previous });
  }, []);

  // A block body: newer browsers return a promise from scrollTo, which React would take for a cleanup function.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [screen.kind]);

  if (screen.kind === 'run') return <RushPlay key={screen.key} mode={screen.mode} run={screen.run} onOver={finish} />;
  if (screen.kind === 'over') {
    return (
      <RushOver
        state={screen.state}
        improved={screen.improved}
        previous={screen.previous}
        onAgain={() => start(screen.state.mode)}
        onModes={() => setScreen({ kind: 'start' })}
      />
    );
  }
  return <RushStart initialMode={records.mode} onStart={start} />;
}

/* ---------------- the start screen ---------------- */

const MODE_HELP: Record<RushMode, string> = {
  '3min': 'Three minutes on the clock, from the moment you start.',
  '5min': 'Five minutes on the clock, from the moment you start.',
  survival: 'No clock. Keep going until your third mistake.',
};

function RushStart({ initialMode, onStart }: { initialMode: RushMode; onStart: (mode: RushMode) => void }) {
  const prefs = usePreferences();
  const records = useRushRecords();
  const [mode, setMode] = useState<RushMode>(initialMode);
  const [today] = useState(() => new Date());
  const empty = useMemo(() => new Array<Stone>(BOARD_SIZE * BOARD_SIZE).fill(0), []);
  const scores = modeScores(records, mode, today);

  return (
    <div className={puzzleStyles.layout}>
      <div className={`box box-pad ${puzzleStyles.head}`}>
        <div className={puzzleStyles.kicker}>
          <span>Puzzles</span>
          <Link to="/puzzles">Back to puzzles</Link>
        </div>
        <h1 className={styles.title}>Puzzle rush</h1>
        <p className={styles.lede}>
          Solve as many puzzles as you can. They start easy and get harder. A wrong move moves on to the next puzzle, and your third mistake
          ends the run.
        </p>
      </div>

      <div className={`${puzzleStyles.board} ${styles.idle}`} aria-hidden="true">
        <Board board={empty} size={BOARD_SIZE} coordinates={prefs.coordinates} theme={prefs.boardTheme} ariaLabel="Empty board" />
      </div>

      <div className={`box box-pad ${puzzleStyles.side}`}>
        <div className={styles.modes} role="group" aria-label="Mode">
          {RUSH_MODES.map((m) => {
            const s = modeScores(records, m.id, today);
            return (
              <button key={m.id} type="button" className={styles.mode} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
                <span className={styles.modeName}>{m.label}</span>
                <span className={styles.modeBest}>{s.runs ? `Best ${s.best}` : 'New'}</span>
              </button>
            );
          })}
        </div>
        <p className={styles.modeHelp}>{MODE_HELP[mode]}</p>
        <button type="button" className="btn btn-primary btn-lg btn-block" onClick={() => onStart(mode)} autoFocus>
          Start
        </button>
        <div className={puzzleStyles.stats}>
          <div className={puzzleStyles.stat}>
            <span className={puzzleStyles.statValue}>{scores.today}</span>
            <span className={puzzleStyles.statLabel}>Today</span>
          </div>
          <div className={puzzleStyles.stat}>
            <span className={puzzleStyles.statValue}>{scores.best}</span>
            <span className={puzzleStyles.statLabel}>Best</span>
          </div>
          <div className={puzzleStyles.stat}>
            <span className={puzzleStyles.statValue}>{scores.runs}</span>
            <span className={puzzleStyles.statLabel}>Runs</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- the run ---------------- */

function RushPlay({ mode, run, onOver }: { mode: RushMode; run: Puzzle[]; onOver: (s: RushState) => void }) {
  const prefs = usePreferences();
  const [state, setState] = useState(() => startRush(mode, run, performance.now()));
  // Timers and handlers read and write through the ref, so a time-out can't be overwritten by a stale update.
  const stateRef = useRef(state);
  const update = useCallback((next: RushState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  /** The index of the last puzzle whose opening move has been played in. */
  const [introDone, setIntroDone] = useState(-1);
  /** A point waiting for a second click (the "confirm moves: always" setting). */
  const [pending, setPending] = useState<number | null>(null);
  /** Why the last click wasn't a move. */
  const [notice, setNotice] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ good: boolean; n: number } | null>(null);

  const cur = state.current;
  const size = cur.start.size;
  const over = state.phase === 'over';
  const intro = !over && introDone !== state.index && cur.before !== cur.start;
  const confirmFirst = prefs.confirmMoves === 'always';
  const last = state.results[state.results.length - 1];
  const missed = (state.phase === 'between' || over) && last?.puzzle.id === cur.puzzle.id && !last.solved;

  // Each puzzle opens with the opponent's last move.
  useEffect(() => {
    const { current, index } = stateRef.current;
    if (current.before === current.start) return;
    const t = window.setTimeout(() => {
      setIntroDone(index);
      playSound(current.start.lastCaptured.length ? 'capture' : 'move');
    }, INTRO_MS);
    return () => window.clearTimeout(t);
  }, [state.index]);

  // The clock: end the run when the time is up.
  useEffect(() => {
    if (over || modeMs(mode) === null) return;
    const id = window.setInterval(() => {
      const next = rushTick(stateRef.current, performance.now());
      if (next !== stateRef.current) update(next);
    }, 100);
    return () => window.clearInterval(id);
  }, [over, mode, update]);

  // The opponent answers a right move.
  useEffect(() => {
    if (state.phase !== 'reply') return;
    const t = window.setTimeout(() => {
      const next = rushReply(stateRef.current);
      update(next);
      playSound(next.current.fading.length ? 'capture' : 'move');
    }, REPLY_MS);
    return () => window.clearTimeout(t);
  }, [state.phase, cur.step, update]);

  // A finished puzzle stays up for a moment, then the next one comes.
  useEffect(() => {
    if (state.phase !== 'between') return;
    const t = window.setTimeout(() => update(rushNext(stateRef.current, performance.now())), missed ? MISSED_PAUSE_MS : SOLVED_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [state.phase, state.index, missed, update]);

  // The end: a last look at the board, then the summary.
  useEffect(() => {
    if (!over) return;
    const stopped = stateRef.current.endReason === 'stopped';
    if (!stopped) playSound('end');
    const t = window.setTimeout(() => onOver(stateRef.current), stopped ? 0 : OVER_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [over, onOver]);

  const onMove = (idx: number): string | void => {
    const s = stateRef.current;
    if (intro || s.phase !== 'playing') return 'Wait for your turn.';
    setPending(null);
    const r = rushMove(s, idx, performance.now());
    if (r.verdict === 'illegal') {
      setNotice(r.message ?? 'That move is not allowed.');
      return r.message;
    }
    setNotice(null);
    update(r.state);
    if (r.verdict === 'wrong') {
      playSound('error');
      setFlash((f) => ({ good: false, n: (f?.n ?? 0) + 1 }));
    } else if (r.verdict === 'solved' || r.verdict === 'correct') {
      playSound(r.state.current.fading.length ? 'capture' : 'move');
      if (r.verdict === 'solved') setFlash((f) => ({ good: true, n: (f?.n ?? 0) + 1 }));
    }
  };

  const onBoard = (idx: number) => {
    if (intro || state.phase !== 'playing') return;
    if (confirmFirst && pending !== idx && isLegal(cur.position, idx)) {
      setPending(idx);
      setNotice(null);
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

  const pos = intro ? cur.before : cur.position;
  const fading = intro
    ? undefined
    : cur.step === 0
      ? cur.start.lastCaptured.map((idx) => ({ idx, stone: cur.before.board[idx] as 1 | 2 }))
      : cur.fading;
  // A miss shows the cross and, in green, the move that was right.
  const answer = missed ? lineIndices(cur.puzzle, size)[cur.step] : null;
  const marks = useMemo<BoardMark[]>(() => {
    if (!missed || !cur.wrong) return [];
    const out: BoardMark[] = [{ idx: cur.wrong.idx, kind: 'cross', color: 'var(--bad)' }];
    if (answer !== null && answer !== cur.wrong.idx) out.push({ idx: answer, kind: 'circle', color: 'var(--good)' });
    return out;
  }, [missed, cur.wrong, answer]);
  const playing = !intro && state.phase === 'playing';
  const score = state.results.filter((r) => r.solved).length;
  const mover = cur.solver === 'black' ? 'Black' : 'White';

  return (
    <div className={puzzleStyles.layout}>
      <div className={`box box-pad ${puzzleStyles.head}`}>
        <div className={puzzleStyles.kicker}>
          <span>Puzzle rush · {modeLabel(mode)}</span>
          <span>Puzzle {state.index + 1}</span>
        </div>
        <div className={styles.scoreboard}>
          <div className={styles.tally}>
            <RushClock state={state} />
            <span className={styles.label}>{modeMs(mode) === null ? 'Time' : 'Time left'}</span>
          </div>
          <div className={styles.tally}>
            <span className={styles.score}>{score}</span>
            <span className={styles.label}>Solved</span>
          </div>
        </div>
        <p className={puzzleStyles.prompt}>
          <span className={`stone-icon ${cur.solver}`} aria-hidden="true" />
          <span>{promptText(cur.puzzle, cur.solver)}</span>
        </p>
      </div>

      <div className={puzzleStyles.board}>
        <div className={styles.boardWrap} data-puzzle={cur.puzzle.id}>
          <Board
            board={pos.board}
            size={size}
            lastMove={pos.lastMove}
            ko={playing ? pos.ko : null}
            winLine={pos.outcome?.line ?? null}
            fading={fading}
            fadeKey={intro ? `intro${state.index}` : `${state.index}-${cur.step}`}
            marks={marks}
            turn={playing ? stoneOf(cur.solver) : null}
            onPlay={onBoard}
            pending={playing ? pending : null}
            canPlay={(idx) => isLegal(cur.position, idx)}
            coordinates={prefs.coordinates}
            theme={prefs.boardTheme}
            highlightLastMove={prefs.highlightLastMove}
            ariaLabel={`Puzzle rush board. ${mover} to play.`}
          />
          {flash && <span key={flash.n} className={`${styles.flash} ${flash.good ? styles.flashGood : styles.flashBad}`} aria-hidden="true" />}
        </div>
      </div>

      <div className={`box box-pad ${puzzleStyles.side}`}>
        <div className={styles.strikes} role="img" aria-label={`Mistakes: ${state.strikes} of ${STRIKES}`}>
          <span className={styles.label}>Mistakes</span>
          {Array.from({ length: STRIKES }, (_, i) => (
            <span key={i} className={`${styles.strike} ${i < state.strikes ? styles.struck : ''}`} />
          ))}
        </div>

        <div className={styles.feedback} aria-live="polite">
          {over ? (
            <p className={styles.end}>
              {state.endReason === 'time'
                ? 'Time’s up!'
                : state.endReason === 'strikes'
                  ? 'Three mistakes: the run is over.'
                  : state.endReason === 'allDone'
                    ? 'That was every puzzle there is!'
                    : 'Run ended.'}
            </p>
          ) : state.phase === 'between' && missed && cur.wrong ? (
            <p className={styles.bad}>
              {toCoord(cur.wrong.idx, size)} misses it.{answer !== null && answer !== cur.wrong.idx ? ` The answer was ${toCoord(answer, size)}.` : ''}
            </p>
          ) : state.phase === 'between' ? (
            <p className={styles.good}>Solved!</p>
          ) : notice ? (
            <p className={styles.bad}>{notice}</p>
          ) : pending !== null && playing ? (
            <p className={styles.hint}>
              Click <strong>{toCoord(pending, size)}</strong> again to play it (or press Enter).
            </p>
          ) : (
            <p className={styles.hint}>{intro ? `${mover === 'Black' ? 'White' : 'Black'} plays…` : 'Your move.'}</p>
          )}
        </div>

        {state.results.length > 0 && (
          <ol className={styles.tiles} aria-label="Puzzles so far">
            {state.results.map((r, i) => (
              <li
                key={r.puzzle.id}
                className={`${styles.tile} ${r.solved ? styles.tileGood : styles.tileBad}`}
                title={`Puzzle ${i + 1}: ${r.solved ? 'solved' : 'missed'}`}
              >
                <span className="visually-hidden">{r.solved ? 'Solved' : 'Missed'}</span>
                <span aria-hidden="true">{r.solved ? '✓' : '✕'}</span>
              </li>
            ))}
          </ol>
        )}

        <div className={styles.actions}>
          <button type="button" className="btn btn-ghost" onClick={() => update(rushStop(stateRef.current, performance.now()))} disabled={over}>
            End run
          </button>
        </div>

        <div className={puzzleStyles.moveInput}>
          <MoveInput size={size} onMove={onMove} disabled={over} label="Type your move" />
        </div>
      </div>
    </div>
  );
}

/** Time left (timed modes) or time so far (Survival). Re-renders itself; low time turns red with a beep. */
function RushClock({ state }: { state: RushState }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const over = state.phase === 'over';
  useEffect(() => {
    if (over) return;
    const id = window.setInterval(rerender, 100);
    return () => window.clearInterval(id);
  }, [over]);
  const now = performance.now();
  const left = timeLeft(state, now);
  const low = left !== null && left < LOW_TIME_MS;
  const wasLow = useRef(low);
  useEffect(() => {
    if (low && !wasLow.current && !over) playSound('lowTime');
    wasLow.current = low;
  }, [low, over]);
  const text = left !== null ? formatClock(left) : formatElapsed(elapsed(state, now));
  return (
    <span className={`${styles.clock} ${low && !over ? styles.low : ''}`} role="timer" aria-live="off">
      {text}
    </span>
  );
}

function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/* ---------------- the summary ---------------- */

function RushOver(props: {
  state: RushState;
  improved: 'best' | 'today' | null;
  previous: ModeScores;
  onAgain: () => void;
  onModes: () => void;
}) {
  const { state, improved, previous, onAgain, onModes } = props;
  const prefs = usePreferences();
  const sum = rushSummary(state);
  const reason =
    state.endReason === 'time'
      ? 'Time’s up!'
      : state.endReason === 'strikes'
        ? 'Three mistakes.'
        : state.endReason === 'allDone'
          ? 'You played every puzzle there is!'
          : 'You ended the run.';

  return (
    <div className={styles.over}>
      <div className={`box box-pad ${styles.summary}`}>
        <div className={puzzleStyles.kicker}>
          <span>Puzzle rush · {modeLabel(state.mode)}</span>
          <Link to="/puzzles">Puzzles</Link>
        </div>
        <p className={styles.reason}>{reason}</p>
        <p className={styles.bigScore}>
          <strong>{sum.score}</strong>
          <span>{sum.score === 1 ? 'puzzle solved' : 'puzzles solved'}</span>
        </p>
        {improved === 'best' ? (
          <p className={styles.record}>{previous.best ? `New best! Your previous best was ${previous.best}.` : 'New best!'}</p>
        ) : improved === 'today' ? (
          <p className={styles.record}>Your best today. Best ever: {previous.best}.</p>
        ) : previous.best > 0 ? (
          <p className={styles.previous}>
            Best today: {previous.today} · Best ever: {previous.best}
          </p>
        ) : null}

        <dl className={styles.facts}>
          <div>
            <dt>Hardest solved</dt>
            <dd>{sum.highest ?? '–'}</dd>
          </div>
          <div>
            <dt>Longest streak</dt>
            <dd>{sum.bestStreak}</dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{formatDuration(sum.timeMs)}</dd>
          </div>
          <div>
            <dt>Per puzzle</dt>
            <dd>{sum.perPuzzleMs === null ? '–' : formatDuration(sum.perPuzzleMs)}</dd>
          </div>
        </dl>

        <div className={styles.overActions}>
          <button type="button" className="btn btn-primary btn-lg" onClick={onAgain} autoFocus>
            Play again
          </button>
          <button type="button" className="btn btn-ghost btn-lg" onClick={onModes}>
            Change mode
          </button>
        </div>
      </div>

      {state.results.length > 0 && (
        <section className={`box box-pad ${styles.review}`} aria-labelledby="rush-review">
          <h2 id="rush-review" className={styles.reviewTitle}>
            Puzzles in this run
          </h2>
          <p className={styles.reviewHelp}>Open one to try it again or see its solution.</p>
          <ol className={styles.cards}>
            {state.results.map((r, i) => (
              <li key={r.puzzle.id}>
                <Link
                  to={`/puzzles/${r.puzzle.id}`}
                  className={`${styles.card} ${r.solved ? styles.cardGood : styles.cardBad}`}
                  aria-label={`Puzzle ${i + 1}: ${r.solved ? 'solved' : 'missed'}, difficulty ${r.puzzle.rating}`}
                >
                  <MiniBoard moves={r.puzzle.moves} theme={prefs.boardTheme} />
                  <span className={styles.cardFoot}>
                    <span className={r.solved ? styles.cardMarkGood : styles.cardMarkBad} aria-hidden="true">
                      {r.solved ? '✓' : '✕'}
                    </span>
                    <span>{r.puzzle.rating}</span>
                    <span className={styles.cardTime}>{formatDuration(r.ms)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
