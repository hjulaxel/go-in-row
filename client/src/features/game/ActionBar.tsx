/**
 * The player's controls during an active game. Before both players have
 * moved: Abort. Afterwards: Takeback, Draw, Resign (with a confirm step that
 * times out). Pending own offers are shown as a short note.
 */
import { useEffect, useState } from 'react';
import { opposite, type Ack, type Color, type GameAction, type GameView } from '@gir/shared';
import { IconClose, IconFlag, IconHalf, IconUndo } from './icons';
import { useMountedRef } from './useMountedRef';
import styles from './ActionBar.module.css';

const RESIGN_CONFIRM_MS = 5000;

export function ActionBar(props: {
  view: GameView;
  me: Color;
  act(action: GameAction): Promise<Ack<{ gameId?: string }>>;
  /** Disable everything (e.g. while reconnecting). */
  disabled?: boolean;
  className?: string;
}) {
  const { view, me, act, disabled, className } = props;
  const [busy, setBusy] = useState<GameAction | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const mounted = useMountedRef();

  useEffect(() => {
    if (!confirmResign) return;
    const t = window.setTimeout(() => setConfirmResign(false), RESIGN_CONFIRM_MS);
    return () => window.clearTimeout(t);
  }, [confirmResign]);

  if (view.status !== 'active') return null;

  const run = async (action: GameAction) => {
    if (busy) return;
    setBusy(action);
    await act(action);
    if (mounted.current) setBusy(null);
  };
  const off = disabled || busy !== null;
  const n = view.moves.length;

  if (n < 2) {
    return (
      <div className={`${styles.bar} ${className ?? ''}`}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void run('abort')} disabled={off} title="End the game without a result">
          <IconClose /> Abort game
        </button>
      </div>
    );
  }

  if (confirmResign) {
    return (
      <div className={`${styles.bar} ${styles.confirm} ${className ?? ''}`} role="group" aria-label="Confirm resignation">
        <span className={styles.question}>Resign this game?</span>
        <button
          type="button"
          className="btn btn-danger btn-sm"
          autoFocus
          disabled={off}
          onClick={() => {
            setConfirmResign(false);
            void run('resign');
          }}
        >
          <IconFlag /> Resign
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmResign(false)}>
          Cancel
        </button>
      </div>
    );
  }

  const opp = opposite(me);
  const myMoves = me === 'black' ? Math.ceil(n / 2) : Math.floor(n / 2);
  // Declining your own offer withdraws it.
  const sent: { label: string; cancel: GameAction }[] = [];
  if (view.takebackOffer === me) sent.push({ label: 'Takeback request sent', cancel: 'takebackDecline' });
  if (view.drawOffer === me) sent.push({ label: 'Draw offer sent', cancel: 'drawDecline' });

  return (
    <div className={`${styles.wrap} ${className ?? ''}`}>
      <div className={styles.bar}>
        <button
          type="button"
          className={`btn btn-ghost btn-sm ${styles.action}`}
          onClick={() => void run('takebackOffer')}
          disabled={off || myMoves === 0 || view.takebackOffer !== null}
          title="Ask your opponent to let you undo your last move"
        >
          <IconUndo /> Takeback
        </button>
        <button
          type="button"
          className={`btn btn-ghost btn-sm ${styles.action}`}
          onClick={() => void run('drawOffer')}
          disabled={off || view.drawOffer !== null}
          title={view.drawOffer === opp ? 'Your opponent already offered a draw — answer it above' : 'Offer a draw'}
        >
          <IconHalf /> Draw
        </button>
        <button type="button" className={`btn btn-ghost btn-sm ${styles.action}`} onClick={() => setConfirmResign(true)} disabled={off} title="Resign the game">
          <IconFlag /> Resign
        </button>
      </div>
      {sent.map((o) => (
        <p key={o.cancel} className={styles.note} role="status">
          {o.label}
          <button type="button" className={styles.cancel} onClick={() => void run(o.cancel)} disabled={off}>
            Cancel
          </button>
        </p>
      ))}
    </div>
  );
}
