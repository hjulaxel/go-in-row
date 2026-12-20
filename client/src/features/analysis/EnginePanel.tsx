/**
 * Local engine box: on/off switch, score, search depth, principal
 * variation (click a move to play the line up to it) and alternatives.
 */
import { useId } from 'react';
import { toCoord, type Color, type Position } from '@gir/shared';
import { evalView, formatNodes, outcomeView } from './evaluation';
import { moveNumbering } from './tree';
import type { useEngine } from './useEngine';
import styles from './Analysis.module.css';

type Engine = ReturnType<typeof useEngine>;

export function EnginePanel(props: {
  enabled: boolean;
  onToggle: (on: boolean) => void;
  engine: Engine;
  position: Position;
  rootToMove: Color;
  /** Play these moves from the current position. */
  onPlayLine: (moves: number[]) => void;
}) {
  const { enabled, onToggle, engine, position, rootToMove, onPlayLine } = props;
  const switchId = useId();
  const fresh = engine.position === position ? engine.result : null;
  const view = position.outcome ? outcomeView(position.outcome.winner) : fresh ? evalView(fresh.score, position.toMove) : null;
  const size = position.size;

  let status: string;
  if (!enabled) status = 'Off — runs in your browser';
  else if (engine.status === 'error') status = 'Stopped';
  else if (position.outcome) status = position.outcome.winner ? 'Game over' : 'Draw — no legal moves';
  else if (fresh && fresh.best === null) status = 'No legal moves';
  else if (fresh) status = `Depth ${fresh.depth} · ${formatNodes(fresh.nodes)} nodes${engine.status === 'searching' ? ' · thinking' : ''}`;
  else status = 'Thinking…';

  const pv = fresh?.pv ?? [];
  const alternatives = (fresh?.candidates ?? []).filter((c) => c.move !== fresh?.best).slice(0, 3);
  const scoreText = !enabled ? null : view?.text ?? '…';

  return (
    <section className={`box ${styles.engine}`} aria-label="Engine">
      <div className={styles.engineHead}>
        <label className="switch" title="Toggle the local engine (L)">
          <input id={switchId} type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} aria-label="Local engine" />
          <span />
        </label>
        {scoreText !== null && (
          <span className={styles.score} aria-live="polite" aria-label={view ? view.sentence : undefined}>
            {scoreText}
          </span>
        )}
        {/* Clicking the name toggles the engine too, like the other switch labels. */}
        <label htmlFor={switchId} className={styles.engineInfo}>
          <span className={styles.engineName}>Local engine</span>
          <span className={styles.engineStatus}>
            {enabled && engine.status === 'searching' && !position.outcome && <span className={styles.pulse} aria-hidden="true" />}
            {status}
          </span>
        </label>
      </div>

      {enabled && engine.status === 'error' && (
        <div className={styles.engineError}>
          <span>{engine.error}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={engine.restart}>
            Restart
          </button>
        </div>
      )}

      {enabled && !position.outcome && pv.length > 0 && (
        <div className={styles.pv} aria-label="Best line">
          {pv.map((m, i) => {
            const { number, color } = moveNumbering(position.ply + i + 1, rootToMove);
            const showNumber = color === 'black' || i === 0;
            return (
              <button
                key={`${i}-${m}`}
                type="button"
                className={styles.pvMove}
                onClick={() => onPlayLine(pv.slice(0, i + 1))}
                title="Play the line up to this move"
              >
                {showNumber && <span className={styles.pvNum}>{color === 'black' ? `${number}.` : `${number}…`}</span>}
                {toCoord(m, size)}
              </button>
            );
          })}
        </div>
      )}

      {enabled && !position.outcome && alternatives.length > 0 && (
        <div className={styles.alts}>
          <span className={styles.altsLabel}>Also</span>
          {alternatives.map((c) => (
            <button key={c.move} type="button" className={styles.alt} onClick={() => onPlayLine([c.move])} title="Play this move">
              {toCoord(c.move, size)} <span className={styles.altScore}>{evalView(c.score, position.toMove).text}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
