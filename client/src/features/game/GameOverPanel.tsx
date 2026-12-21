/**
 * Result panel shown once the game has ended: score and result sentence, the
 * viewer's rating change, and what to do next — rematch (offer, or accept the
 * opponent's offer), new opponent, play the computer again, review or analyse
 * the game, download the game record.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { opposite, type Ack, type Color, type GameAction, type GameView } from '@gir/shared';
import { scoreLine } from '../../lib/format';
import { IconArrowRight, IconChart, IconCheck, IconClose, IconCpu, IconDownload, IconEye, IconPlus, IconRepeat, IconSearch } from './icons';
import { displayName, personalOutcome, ratingDiffLabel, resultDetail } from './logic';
import { useMountedRef } from './useMountedRef';
import styles from './GameOverPanel.module.css';

const HEADLINES = { win: 'You won', loss: 'You lost', draw: 'Draw', aborted: 'Game aborted' } as const;

export function GameOverPanel(props: {
  view: GameView;
  me: Color | null;
  act(action: GameAction): Promise<Ack<{ gameId?: string }>>;
  /** Another of the viewer's games waiting for their move (correspondence). */
  nextGameId?: string | null;
  disabled?: boolean;
  className?: string;
}) {
  const { view, me, act, nextGameId, disabled, className } = props;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const mounted = useMountedRef();

  if (view.status === 'active') return null;

  const outcome = personalOutcome(view, me);
  const opp = me ? opposite(me) : null;
  const oppUser = opp ? view[opp].user : null;
  const myDiff = me ? view[me].ratingDiff : null;
  const canRematch = me !== null && view.source !== 'house';

  const run = async (action: GameAction) => {
    if (busy) return;
    setBusy(true);
    const r = await act(action);
    if (!mounted.current) return;
    setBusy(false);
    // Accepting — or offering when the opponent already offered — returns the new game.
    if (r.ok && r.gameId) navigate(`/game/${r.gameId}`);
  };

  let rematch: JSX.Element | null = null;
  if (view.rematchGameId) {
    rematch = (
      <Link to={`/game/${view.rematchGameId}`} className={`btn btn-primary btn-block ${styles.main}`}>
        {me ? (
          <>
            <IconRepeat /> Go to the rematch
          </>
        ) : (
          <>
            <IconEye /> Watch the rematch
          </>
        )}
      </Link>
    );
  } else if (canRematch && opp && oppUser) {
    if (view.rematchOffer === opp) {
      rematch = (
        <div className={styles.offer} role="alert">
          <span>{displayName(oppUser)} wants a rematch</span>
          <div className={styles.offerButtons}>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || disabled} onClick={() => void run('rematchAccept')}>
              <IconCheck /> Accept
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy || disabled} onClick={() => void run('rematchDecline')}>
              <IconClose /> Decline
            </button>
          </div>
        </div>
      );
    } else if (view.rematchOffer === me) {
      rematch = (
        <div className={styles.sent} role="status">
          <span className={`spinner ${styles.spinner}`} aria-hidden="true" />
          <span>Rematch offer sent</span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy || disabled} onClick={() => void run('rematchDecline')}>
            Cancel
          </button>
        </div>
      );
    } else {
      rematch = (
        <button type="button" className={`btn btn-primary btn-block ${styles.main}`} disabled={busy || disabled} onClick={() => void run('rematchOffer')}>
          <IconRepeat /> Rematch
        </button>
      );
    }
  }

  return (
    <section className={`${styles.panel} ${className ?? ''}`} aria-label="Game result">
      <div className={styles.result}>
        <div className={styles.score}>{scoreLine(view)}</div>
        {outcome && <div className={`${styles.headline} ${styles[outcome]}`}>{HEADLINES[outcome]}</div>}
        <p className={styles.sentence}>{resultDetail(view, outcome)}</p>
        {me && view.rated && myDiff !== null && (
          <p className={styles.rating}>
            Your rating: <strong>{view[me].rating + myDiff}</strong>{' '}
            <span className={myDiff > 0 ? styles.up : myDiff < 0 ? styles.down : ''}>({ratingDiffLabel(myDiff)})</span>
          </p>
        )}
      </div>

      {rematch}

      {nextGameId && (
        <Link to={`/game/${nextGameId}`} className="btn btn-accent btn-block">
          Next game <IconArrowRight />
        </Link>
      )}

      <div className={styles.links}>
        {me && (
          <Link to="/?create=1" className="btn btn-ghost btn-sm">
            <IconPlus /> New opponent
          </Link>
        )}
        {oppUser?.isBot && (
          <Link to={`/?computer=${encodeURIComponent(oppUser.username)}`} className="btn btn-ghost btn-sm">
            <IconCpu /> Play the computer
          </Link>
        )}
        {view.moves.length > 1 && (
          <Link to={`/analysis/${view.id}?review=1`} className="btn btn-ghost btn-sm" title="The engine checks every move of the game">
            <IconChart /> Review
          </Link>
        )}
        {view.moves.length > 0 && (
          <Link to={`/analysis/${view.id}`} className="btn btn-ghost btn-sm">
            <IconSearch /> Analyse
          </Link>
        )}
        <a href={`/api/games/${encodeURIComponent(view.id)}/record`} download className="btn btn-ghost btn-sm">
          <IconDownload /> Download record
        </a>
      </div>
    </section>
  );
}
