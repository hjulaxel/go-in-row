/**
 * Top-bar pill shown while the user has an open real-time seek and is not on
 * the Play page ("Seeking 5+3 ×"). A live seek stays open while the user
 * browses (so an accept can pull them into the game), so it must never be
 * invisible: the pill links back to the lobby and can cancel the seek.
 *
 * It reads the shared lobby store and, while a seek of the user's is known,
 * keeps the lobby subscription alive so the pill disappears as soon as the
 * seek is taken or removed.
 */
import { useState, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { Seek } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { formatTimeControl, timeControlLabel } from '../../lib/format';
import { useSocketEvent } from '../../lib/socket';
import { useSession } from '../../state/session';
import { cancelSeek, getLobbyView, onLobbyChange, useLobby } from './lobbyStore';
import styles from './SeekIndicator.module.css';

export function SeekIndicator() {
  const { me } = useSession();
  const { pathname } = useLocation();
  const lobby = useSyncExternalStore(onLobbyChange, getLobbyView);
  /** Seek that just turned into a game ('user:gameStart' arrives before the next lobby snapshot). */
  const [started, setStarted] = useState<string | null>(null);
  const mine = me ? lobby.seeks.find((s) => s.user.id === me.id) : undefined;
  useSocketEvent('user:gameStart', () => {
    if (mine) setStarted(mine.id);
  });
  // The Play page shows the full waiting card.
  if (!mine || mine.id === started || pathname === '/') return null;
  return <SeekPill seek={mine} />;
}

function SeekPill({ seek }: { seek: Seek }) {
  useLobby(); // stay subscribed while the pill is up
  const toast = useToast();
  const [canceling, setCanceling] = useState(false);
  const tc = formatTimeControl(seek.timeControl);

  const cancel = async () => {
    if (canceling) return;
    setCanceling(true);
    const error = await cancelSeek(seek.id);
    setCanceling(false);
    if (error) toast({ title: 'Could not cancel your game', body: error, kind: 'error' });
  };

  return (
    <div className={styles.pill} role="status" data-seek-pill="">
      <Link to="/" className={styles.link} title={`Waiting for an opponent: ${timeControlLabel(seek.timeControl)}. Back to the lobby`}>
        <span className={styles.pulse} aria-hidden="true" />
        <span className={styles.word}>Seeking</span> {tc}
      </Link>
      <button type="button" className={styles.cancel} onClick={() => void cancel()} disabled={canceling} aria-label={`Cancel your ${tc} game`} title="Cancel">
        ×
      </button>
    </div>
  );
}
