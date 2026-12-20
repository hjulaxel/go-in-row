/**
 * Prominent Accept/Decline banners for the opponent's pending draw offer and
 * takeback request. Rendered for players only, while the game is active.
 */
import { useState } from 'react';
import { opposite, type Ack, type Color, type GameAction, type GameView } from '@gir/shared';
import { IconCheck, IconClose } from './icons';
import { displayName } from './logic';
import { useMountedRef } from './useMountedRef';
import styles from './Notices.module.css';

export function OfferBanner(props: { view: GameView; me: Color; act(action: GameAction): Promise<Ack<{ gameId?: string }>>; disabled?: boolean }) {
  const { view, me, act, disabled } = props;
  const [busy, setBusy] = useState(false);
  const mounted = useMountedRef();

  if (view.status !== 'active') return null;
  const opp = opposite(me);
  const name = displayName(view[opp].user);

  const answer = async (action: GameAction) => {
    if (busy) return;
    setBusy(true);
    await act(action);
    if (mounted.current) setBusy(false);
  };

  const banner = (text: string, accept: GameAction, decline: GameAction, acceptLabel: string) => (
    <div className={`${styles.notice} ${styles.offer}`} role="alert">
      <span className={styles.text}>{text}</span>
      <div className={styles.buttons}>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void answer(accept)} disabled={busy || disabled}>
          <IconCheck /> {acceptLabel}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void answer(decline)} disabled={busy || disabled}>
          <IconClose /> Decline
        </button>
      </div>
    </div>
  );

  return (
    <>
      {view.takebackOffer === opp && banner(`${name} asks to take back their last move.`, 'takebackAccept', 'takebackDecline', 'Allow')}
      {view.drawOffer === opp && banner(`${name} offers a draw.`, 'drawAccept', 'drawDecline', 'Accept draw')}
    </>
  );
}
