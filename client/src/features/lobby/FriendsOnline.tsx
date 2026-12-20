/**
 * Compact "Friends online" list for the home page (accounts only), kept live
 * with 'friends:presence'. Each friend links to their game (if playing) or to
 * a challenge dialog.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { FriendEntry, FriendsResponse } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { api } from '../../lib/api';
import { useOnConnect, useSocketEvent } from '../../lib/socket';
import { useSession } from '../../state/session';
import styles from './FriendsOnline.module.css';

const MAX_SHOWN = 10;

export function FriendsOnline() {
  const { me, isGuest } = useSession();
  const [friends, setFriends] = useState<FriendEntry[] | null>(null);
  const friendsRef = useRef(friends);
  friendsRef.current = friends;
  const seq = useRef(0);
  const lastLoad = useRef(0);
  const account = !!me && !isGuest;

  /** `force` bypasses the 2 s de-duplication used for mount/reconnect refreshes. */
  const load = useCallback(async (force = false) => {
    if (!account) return;
    if (!force && Date.now() - lastLoad.current < 2_000) return;
    lastLoad.current = Date.now();
    const mine = ++seq.current;
    try {
      const r = await api.get<FriendsResponse>('/api/friends');
      if (mine === seq.current) setFriends(r.friends);
    } catch {
      // Not critical on the home page: keep the previous list.
    }
  }, [account]);

  useEffect(() => {
    setFriends(null);
    void load(true);
  }, [load, me?.id]);
  useOnConnect(() => void load(), [load]);

  useSocketEvent('friends:presence', (p) => {
    const list = friendsRef.current;
    if (!list) return;
    if (!list.some((f) => f.user.id === p.userId)) {
      // Presence from someone not in the list: a new friend — reload.
      void load(true);
      return;
    }
    setFriends((cur) =>
      cur ? cur.map((f) => (f.user.id === p.userId ? { ...f, online: p.online, playingGameId: p.playingGameId } : f)) : cur,
    );
  });

  if (!account || friends === null) return null;

  const online = friends
    .filter((f) => f.online)
    .sort((a, b) => Number(!!b.playingGameId) - Number(!!a.playingGameId) || a.user.username.localeCompare(b.user.username));

  return (
    <section className={`box ${styles.box}`} aria-labelledby="friends-online-title">
      <div className={styles.header}>
        <h2 id="friends-online-title">
          Friends online{online.length > 0 && <span className={styles.count}>{online.length}</span>}
        </h2>
        <Link to="/friends" className={styles.all}>
          All friends
        </Link>
      </div>
      {friends.length === 0 ? (
        <p className={styles.empty}>
          Add friends to see when they are online. <Link to="/friends">Find players</Link>
        </p>
      ) : online.length === 0 ? (
        <p className={styles.empty}>None of your friends are online right now.</p>
      ) : (
        <ul className={styles.list}>
          {online.slice(0, MAX_SHOWN).map((f) => (
            <li key={f.user.id}>
              <UserLink user={f.user} online={f.online} className={styles.name} avatar={20} />
              {f.playingGameId ? (
                <Link to={`/game/${f.playingGameId}`} className={styles.action} title={`Watch ${f.user.username}'s game`}>
                  Playing
                </Link>
              ) : (
                <Link
                  to={`/?challenge=${encodeURIComponent(f.user.username)}`}
                  className={styles.action}
                  title={`Challenge ${f.user.username}`}
                >
                  Challenge
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {online.length > MAX_SHOWN && (
        <Link to="/friends" className={styles.more}>
          and {online.length - MAX_SHOWN} more
        </Link>
      )}
    </section>
  );
}
