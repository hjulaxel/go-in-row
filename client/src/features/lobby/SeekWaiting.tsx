/**
 * Panel shown while the user has an open seek: what they asked for, how long
 * they have waited, a cancel button, and a one-click opt-in to desktop
 * notifications (people often wait in another tab). When the game starts the
 * global listener plays a sound, notifies and opens the game.
 */
import { useEffect, useState } from 'react';
import type { Seek } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/api';
import { timeControlLabel } from '../../lib/format';
import { canNotify, requestNotificationPermission } from '../../lib/notify';
import { serverNow } from '../../lib/socket';
import { useSession } from '../../state/session';
import { cancelSeek, seekAllowsBots } from './lobbyStore';
import styles from './SeekWaiting.module.css';

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}:${String(s).padStart(2, '0')}`;
}

export function SeekWaiting(props: { seeks: Seek[] }) {
  const { seeks } = props;
  const [, setTick] = useState(0);
  const live = seeks.some((s) => s.timeControl.kind !== 'correspondence');

  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [live]);

  if (seeks.length === 0) return null;
  return (
    <div className={styles.stack}>
      {seeks.map((s) => (
        <WaitingCard key={s.id} seek={s} />
      ))}
      {live && <NotifyMe />}
    </div>
  );
}

function WaitingCard({ seek }: { seek: Seek }) {
  const toast = useToast();
  const [canceling, setCanceling] = useState(false);
  const corr = seek.timeControl.kind === 'correspondence';
  const allowBots = seekAllowsBots(seek.id);
  const color = seek.color === 'random' ? 'random color' : `you play ${seek.color}`;

  const cancel = async () => {
    if (canceling) return;
    setCanceling(true);
    const error = await cancelSeek(seek.id);
    if (error) {
      setCanceling(false);
      toast({ title: 'Could not cancel your game', body: error, kind: 'error' });
    }
  };

  return (
    <div className={`${styles.card} ${corr ? styles.corr : ''}`}>
      {!corr && (
        <span className={styles.pulse} aria-hidden="true">
          <i />
        </span>
      )}
      <div className={styles.text}>
        <div className={styles.title}>{corr ? 'Your correspondence game is in the lobby' : 'Waiting for an opponent…'}</div>
        <div className={styles.meta}>
          {timeControlLabel(seek.timeControl)} · {seek.rated ? 'Rated' : 'Casual'} · {color}
          {!corr && (
            <span className={styles.elapsed} title="Time waited">
              {formatElapsed(serverNow() - Date.parse(seek.createdAt))}
            </span>
          )}
        </div>
        <div className={styles.note}>
          {corr
            ? 'It may take a while for someone to accept. You will get a notification — no need to keep this page open.'
            : allowBots
              ? 'If no one joins within a minute, a computer opponent will take the game.'
              : 'Keep this tab open — the game opens as soon as someone joins.'}
        </div>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void cancel()} disabled={canceling}>
        Cancel
      </button>
    </div>
  );
}

/** Opt-in to desktop notifications; reflects the current permission and preference. */
function NotifyMe() {
  const { me, updatePreferences } = useSession();
  const toast = useToast();
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    canNotify() ? Notification.permission : 'unsupported',
  );
  const prefOn = me?.preferences.browserNotifications ?? true;

  if (permission === 'unsupported') return null;
  if (permission === 'denied') {
    return <p className={styles.notify}>Desktop notifications are blocked in this browser — the tab title will blink instead.</p>;
  }
  if (permission === 'granted' && prefOn) {
    return (
      <p className={styles.notify}>
        <span className={styles.check} aria-hidden="true">
          ✓
        </span>
        You will get a desktop notification when someone joins.
      </p>
    );
  }

  const enable = async () => {
    try {
      if (!prefOn) await updatePreferences({ browserNotifications: true });
      const p = await requestNotificationPermission();
      setPermission(p);
    } catch (err) {
      toast({ title: 'Could not turn on notifications', body: errorMessage(err), kind: 'error' });
    }
  };

  return (
    <button type="button" className={`btn btn-ghost btn-sm ${styles.notifyBtn}`} onClick={() => void enable()}>
      <BellIcon />
      Notify me when someone joins
    </button>
  );
}

function BellIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"
      />
    </svg>
  );
}
