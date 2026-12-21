/**
 * Game review box on a finished game's analysis board: start/cancel with
 * progress, the evaluation graph, each player's count of marked moves (click
 * a count to step through those moves) and what the engine says about the
 * selected move.
 */
import type { Color, GameView } from '@gir/shared';
import { evalView } from './evaluation';
import { KIND_LABELS, MOVE_KINDS, adviceText, nextOfKind, summarize, type MoveKind, type ReviewedMove } from './review';
import { ReviewGraph, type GraphMark } from './ReviewGraph';
import type { Review } from './useReview';
import styles from './Review.module.css';

const COLORS: readonly Color[] = ['black', 'white'];
/** Glyphs beside the kinds in the summary (missed wins and allowed fives get theirs from what they cost). */
const KIND_GLYPHS: Record<MoveKind, string | null> = { missedWin: null, allowedFive: null, blunder: '??', mistake: '?', inaccuracy: '?!' };

export function ReviewPanel(props: {
  review: Review;
  game: GameView;
  reviewed: readonly ReviewedMove[];
  /** Black's winning chances per position (see blackChances). */
  chances: readonly (number | null)[];
  /** Tooltip text per position for the graph. */
  tips: readonly string[];
  /** The board's position as a ply of the game, or null when it is off the game's line. */
  currentPly: number | null;
  onGoto: (ply: number) => void;
}) {
  const { review, game, reviewed, chances, tips, currentPly, onGoto } = props;
  const total = review.positions.length;
  const moveCount = review.moves.length;
  const started = review.evaluated > 0;
  const running = review.status === 'running';
  const size = review.positions[0].size;

  const summary = summarize(reviewed);
  const marks: GraphMark[] = reviewed.flatMap((m) => (m.judgement ? [{ ply: m.ply, kind: m.judgement.kind }] : []));
  const selected = currentPly !== null && currentPly > 0 ? reviewed[currentPly - 1] : null;
  const name = (c: Color) => {
    const u = game[c].user;
    return u.isGuest ? 'Anonymous' : u.username;
  };

  let head: JSX.Element | null = null;
  if (running) {
    const pct = Math.round((review.evaluated / total) * 100);
    head = (
      <div className={styles.progressRow}>
        <div className={styles.progressText}>
          <span>
            Reviewing move {Math.min(moveCount, Math.max(1, review.evaluated))} of {moveCount}…
          </span>
          <div className={styles.progress} role="progressbar" aria-label="Review progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className={styles.progressFill} style={{ width: `${pct}%` }} />
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={review.cancel}>
          Cancel
        </button>
      </div>
    );
  } else if (review.status === 'error') {
    head = (
      <div className={styles.introRow}>
        <span className={styles.error}>{review.error}</span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={review.start}>
          Try again
        </button>
      </div>
    );
  } else if (review.status === 'idle') {
    head = (
      <div className={styles.introRow}>
        <span className="muted">
          {started
            ? `Stopped after move ${Math.min(moveCount, review.evaluated)} of ${moveCount}.`
            : 'The engine checks every move and shows where the game was decided.'}
        </span>
        <button type="button" className="btn btn-sm btn-primary" onClick={review.start}>
          {started ? 'Continue' : 'Review game'}
        </button>
      </div>
    );
  }

  return (
    <section className={`box ${styles.panel}`} aria-label="Game review">
      <h2 className={styles.title}>Game review</h2>
      {head}

      {started && (
        <>
          <ReviewGraph chances={chances} marks={marks} current={currentPly} tips={tips} onSelect={onGoto} />

          <table className={styles.summary}>
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">Kind of move</span>
                </th>
                {COLORS.map((c) => (
                  <th key={c} scope="col">
                    <span className={styles.player}>
                      <span className={`stone-icon ${c}`} aria-hidden="true" />
                      <span className={styles.playerName}>{name(c)}</span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MOVE_KINDS.map((kind) => (
                <tr key={kind}>
                  <th scope="row" className={styles.kindCell}>
                    <span className={`${styles.kindName} ${styles[kind]}`}>{KIND_LABELS[kind].many}</span>
                    {KIND_GLYPHS[kind] && (
                      <span className={`${styles.glyph} ${styles[kind]}`} aria-hidden="true">
                        {KIND_GLYPHS[kind]}
                      </span>
                    )}
                  </th>
                  {COLORS.map((c) => (
                    <td key={c}>
                      <CountButton
                        count={summary[c][kind]}
                        label={`${KIND_LABELS[kind].many} by ${c === 'black' ? 'Black' : 'White'}`}
                        onClick={() => {
                          const ply = nextOfKind(reviewed, c, kind, currentPly ?? 0);
                          if (ply !== null) onGoto(ply);
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          <MoveAdvice move={selected} size={size} hasMarks={marks.length > 0} done={review.status === 'done'} />
        </>
      )}
    </section>
  );
}

function CountButton({ count, label, onClick }: { count: number; label: string; onClick: () => void }) {
  if (!count) return <span className={styles.zero}>0</span>;
  return (
    <button type="button" className={styles.count} onClick={onClick} aria-label={`${label}: ${count}. Go to the next one.`} title="Go to the next one">
      {count}
    </button>
  );
}

function MoveAdvice({ move, size, hasMarks, done }: { move: ReviewedMove | null; size: number; hasMarks: boolean; done: boolean }) {
  const j = move?.judgement ?? null;
  if (!move || !j) {
    if (!done) return null;
    return <p className={styles.hint}>{hasMarks ? 'Select a marked move to see what was better.' : 'No marked moves: a clean game.'}</p>;
  }
  const before = evalView(j.before, move.color).text;
  const after = evalView(j.after, move.color).text;
  return (
    <div className={`${styles.advice} ${styles[j.kind]}`} aria-live="polite">
      <div className={styles.adviceHead}>
        <span className={styles.adviceGlyph}>{j.glyph}</span>
        <span className={styles.adviceKind}>{KIND_LABELS[j.kind].one}</span>
        <span className={styles.adviceEval} title="Evaluation before and after the move (+ is good for Black)">
          {before} → {after}
        </span>
      </div>
      <p className={styles.adviceText}>{adviceText(j, move.color, size)}</p>
    </div>
  );
}
