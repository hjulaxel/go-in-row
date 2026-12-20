/**
 * Top-bar notification bell (registered users only): unread badge and a
 * dropdown with the latest notifications (GET /api/notifications), kept live
 * with 'user:notification'. Opening an item marks it read; so does visiting
 * the game or page it points to.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { AppNotification, NotificationKind, NotificationsResponse } from '@gir/shared';
import { api } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useOnConnect, useSocketEvent } from '../../lib/socket';
import { useSession } from '../../state/session';
import { notificationTarget } from './describe';
import styles from './NotificationBell.module.css';

const MAX_ITEMS = 30;

export function NotificationBell() {
  const { me, isGuest } = useSession();
  if (!me || isGuest) return null;
  // Remount per account so nothing leaks between sign-ins.
  return <Bell key={me.id} />;
}

function Bell() {
  const location = useLocation();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const r = await api.get<NotificationsResponse>('/api/notifications');
      if (mine !== seq.current) return;
      setItems(r.items.slice(0, MAX_ITEMS));
      setUnread(r.unread);
      setFailed(false);
    } catch {
      if (mine === seq.current) setFailed(true);
    } finally {
      if (mine === seq.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useOnConnect(() => void load(), [load]);

  /** Mark some (or, with no ids, all) notifications read: optimistic, re-synced on failure. */
  const markRead = useCallback(
    (ids?: string[]) => {
      const list = itemsRef.current;
      const targets = ids ? list.filter((n) => ids.includes(n.id) && !n.read) : list.filter((n) => !n.read);
      if (ids && targets.length === 0) return;
      seq.current++; // ignore any list request in flight: it predates this change
      setItems((xs) => xs.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)));
      setUnread((u) => (ids ? Math.max(0, u - targets.length) : 0));
      api.post('/api/notifications/read', ids ? { ids } : {}).catch(() => void load());
    },
    [load],
  );

  useSocketEvent('user:notification', (n) => {
    const known = itemsRef.current.some((x) => x.id === n.id);
    seq.current++;
    setItems((xs) => [n, ...xs.filter((x) => x.id !== n.id)].slice(0, MAX_ITEMS));
    if (known || n.read) return;
    // Already looking at it (e.g. "your turn" in the game on screen): read at once.
    if (notificationTarget(n) === location.pathname) {
      api.post('/api/notifications/read', { ids: [n.id] }).catch(() => undefined);
      setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      return;
    }
    setUnread((u) => u + 1);
  });

  // Visiting the page a notification points to counts as reading it; close the dropdown.
  useEffect(() => {
    setOpen(false);
    const ids = itemsRef.current.filter((n) => !n.read && notificationTarget(n) === location.pathname).map((n) => n.id);
    if (ids.length > 0) markRead(ids);
  }, [location.pathname, markRead]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void load(); // fresh list: another tab may have read some
  };

  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <div className={styles.wrap} ref={wrap}>
      <button
        ref={button}
        type="button"
        className={`${styles.bell} ${open ? styles.bellOpen : ''}`}
        aria-label={label}
        title="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <BellIcon />
        {unread > 0 && (
          <span className={styles.badge} aria-hidden="true">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className={styles.panel} role="dialog" aria-label="Notifications">
          <div className={styles.head}>
            <span className={styles.headTitle}>Notifications</span>
            <button type="button" className={styles.markAll} onClick={() => markRead()} disabled={unread === 0}>
              Mark all as read
            </button>
          </div>
          {!loaded ? (
            <div className={styles.loading}>
              <div className="spinner" />
            </div>
          ) : items.length === 0 ? (
            <p className={styles.empty}>{failed ? 'Could not load your notifications.' : 'No notifications yet.'}</p>
          ) : (
            <ul className={styles.list}>
              {items.map((n) => (
                <NotificationItem key={n.id} n={n} onOpen={() => markRead([n.id])} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function NotificationItem(props: { n: AppNotification; onOpen: () => void }) {
  const { n, onOpen } = props;
  const target = notificationTarget(n);
  const content = (
    <>
      <span className={`${styles.icon} ${styles[`icon_${n.kind}`] ?? ''}`} aria-hidden="true">
        <KindIcon kind={n.kind} />
      </span>
      <span className={styles.itemText}>
        <span className={styles.itemBody}>{n.text}</span>
        <time className={styles.itemTime} dateTime={n.createdAt}>
          {timeAgo(n.createdAt)}
        </time>
      </span>
      {!n.read && <span className={styles.unreadDot} aria-label="unread" />}
    </>
  );
  return (
    <li className={n.read ? undefined : styles.unread}>
      {target ? (
        <Link to={target} className={styles.item} onClick={onOpen}>
          {content}
        </Link>
      ) : (
        <button type="button" className={styles.item} onClick={onOpen}>
          {content}
        </button>
      )}
    </li>
  );
}

function BellIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"
      />
    </svg>
  );
}

const ICON_PATHS: Record<'friend' | 'challenge' | 'turn' | 'game', string> = {
  friend: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z',
  challenge: 'M5 2h2v1h11l-2.5 4.5L18 12H7v10H5V2Z',
  turn: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 5v5.4l4.2 2.5-1 1.7L11 13.5V7h2Z',
  game: 'M8.5 6a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Zm7 1a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Z',
};

function KindIcon({ kind }: { kind: NotificationKind }) {
  const shape =
    kind === 'friendRequest' || kind === 'friendAccepted'
      ? 'friend'
      : kind === 'challenge' || kind === 'challengeDeclined'
        ? 'challenge'
        : kind === 'yourTurn'
          ? 'turn'
          : 'game';
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" focusable="false">
      <path fill="currentColor" fillRule="evenodd" d={ICON_PATHS[shape]} />
    </svg>
  );
}
