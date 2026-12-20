/**
 * Edit-position panel: choose a tool (black / white / erase), the side to
 * move, clear the board, and start analysing the position. The board
 * itself is edited by clicking (handled by AnalysisBoard).
 */
import { toCoord, type Color, type Stone } from '@gir/shared';
import { describeSetupProblem, type SetupProblem } from '../learn/setup';
import { MoveInput } from './MoveInput';
import styles from './Analysis.module.css';

export type SetupTool = 'black' | 'white' | 'erase';

export interface SetupDraft {
  board: Stone[];
  toMove: Color;
  tool: SetupTool;
}

const TOOLS: { id: SetupTool; label: string }[] = [
  { id: 'black', label: 'Black' },
  { id: 'white', label: 'White' },
  { id: 'erase', label: 'Erase' },
];

/** Apply the current tool at `idx`: placing the same color again removes the stone. */
export function applyTool(draft: SetupDraft, idx: number, erase = false): SetupDraft {
  const board = draft.board.slice();
  const want: Stone = erase || draft.tool === 'erase' ? 0 : draft.tool === 'black' ? 1 : 2;
  board[idx] = board[idx] === want ? 0 : want;
  return { ...draft, board };
}

export function SetupPanel(props: {
  draft: SetupDraft;
  size: number;
  problems: SetupProblem[];
  onChange: (d: SetupDraft) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { draft, size, problems, onChange, onDone, onCancel } = props;
  const stones = draft.board.filter((s) => s !== 0).length;

  return (
    <section className={`box box-pad ${styles.setup}`} aria-label="Edit position">
      <h2 className={styles.panelTitle}>Edit position</h2>
      <p className={styles.panelHelp}>Click the board to place or remove stones. Right-click erases.</p>

      <div className={styles.setupRow}>
        <span className={styles.setupLabel} id="setup-tool">
          Place
        </span>
        <div className="segmented" role="group" aria-labelledby="setup-tool">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" aria-pressed={draft.tool === t.id} onClick={() => onChange({ ...draft, tool: t.id })}>
              {t.id !== 'erase' && <span className={`stone-icon ${t.id}`} aria-hidden="true" />} {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.setupRow}>
        <span className={styles.setupLabel} id="setup-turn">
          To play
        </span>
        <div className="segmented" role="group" aria-labelledby="setup-turn">
          {(['black', 'white'] as const).map((c) => (
            <button key={c} type="button" aria-pressed={draft.toMove === c} onClick={() => onChange({ ...draft, toMove: c })}>
              {c === 'black' ? 'Black' : 'White'}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.setupRow}>
        <MoveInput
          size={size}
          label={draft.tool === 'erase' ? 'Erase at' : `Place ${draft.tool} at`}
          onMove={(idx) => {
            if (draft.tool === 'erase' && draft.board[idx] === 0) return `${toCoord(idx, size)} is already empty.`;
            onChange(applyTool(draft, idx));
          }}
        />
      </div>

      {problems.length > 0 && (
        <div className="alert alert-error" role="alert">
          {problems.slice(0, 3).map((p, i) => (
            <div key={i}>{describeSetupProblem(p, draft.board, size)}</div>
          ))}
        </div>
      )}

      <div className={styles.setupActions}>
        <button type="button" className="btn btn-primary" onClick={onDone} disabled={problems.length > 0}>
          Analyse this position
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => onChange({ ...draft, board: draft.board.map(() => 0) })} disabled={stones === 0}>
          Clear board
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
