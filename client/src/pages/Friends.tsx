/**
 * Friends (/friends; accounts only). Add friends by username (with
 * suggestions), answer incoming requests, cancel sent ones, and see friends
 * with live presence — online first, "Playing" links to watch, one-click
 * challenge, remove with confirmation.
 */
import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { FriendEntry, FriendRequestEntry, FriendsResponse, PublicUser } from '@gir/shared';
import { UserLink } from '../components/ui/UserLink';
import { useToast } from '../components/ui/Toast';
import { errorMessage } from '../lib/api';
import { timeAgo } from '../lib/format';
import { useSocketEvent } from '../lib/socket';
import { useSession } from '../state/session';
import { ConfirmModal } from '../features/account/ConfirmModal';
import { challengeHref } from '../features/account/gameResult';
import { GuestPrompt } from '../features/account/GuestPrompt';
import { useApiResource, useDocumentTitle, useResyncOnReconnect } from '../features/account/hooks';
import { useFriendActions, type FriendAction } from '../features/account/useFriendActions';
import { UserSearchInput } from '../features/account/UserSearchInput';
import styles from '../features/account/Friends.module.css';

export default function Friends() {
  useDocumentTitle('Friends');
  const { me } = useSession();
  if (!me) {
    return (
      <div className="page">
        <div className="loading-block">
          <div className="spinner" role="status" aria-label="Loading" />
        </div>
      </div>
    );
  }
  if (me.isGuest) {
    return (
      <div className={`page ${styles.guestPage}`}>
        <GuestPrompt title="Play with friends" page>
          <p>Create a free account to add friends, see when they’re online or playing, and challenge them to live or correspondence games.</p>
          <p className="muted small">Your games as a guest stay with you when you sign up.</p>
        </GuestPrompt>
      </div>
    );
  }
  // Remount per account so nothing from a previous session lingers.
  return <FriendsView key={me.id} meName={me.username} />;
}

/** Online friends first (playing before idle), then by name. */
function sortFriends(list: readonly FriendEntry[]): FriendEntry[] {
  const rank = (f: FriendEntry) => (f.playingGameId ? 0 : f.online ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.user.username.localeCompare(b.user.username, undefined, { sensitivity: 'base' }));
}

function FriendsView({ meName }: { meName: string }) {
  const { data, error, loading, reload, setData } = useApiResource<FriendsResponse>('/api/friends');
  const { run, busyWith } = useFriendActions();
  const toast = useToast();
  const navigate = useNavigate();
  const [removing, setRemoving] = useState<PublicUser | null>(null);

  const refresh = useCallback(() => void reload({ silent: true }), [reload]);
  useResyncOnReconnect(refresh);
  useSocketEvent('friends:presence', (p) => {
    setData((d) =>
      d && d.friends.some((f) => f.user.id === p.userId)
        ? { ...d, friends: d.friends.map((f) => (f.user.id === p.userId ? { ...f, online: p.online, playingGameId: p.playingGameId } : f)) }
        : d,
    );
  });
  useSocketEvent('user:notification', (n) => {
    if (n.kind === 'friendRequest' || n.kind === 'friendAccepted') refresh();
  });

  const friends = useMemo(() => sortFriends(data?.friends ?? []), [data]);
  const onlineCount = friends.filter((f) => f.online).length;

  /** Run an action, update the lists optimistically, then resync from the server. */
  const act = async (action: FriendAction, user: PublicUser) => {
    const r = await run(action, user);
    if (!r.ok) return;
    setData((d) => {
      if (!d) return d;
      const without = (list: FriendRequestEntry[]) => list.filter((x) => x.user.id !== user.id);
      if (action === 'remove') return { ...d, friends: d.friends.filter((f) => f.user.id !== user.id) };
      if (action === 'cancel') return { ...d, outgoing: without(d.outgoing) };
      return { ...d, incoming: without(d.incoming) };
    });
    if (action === 'remove') setRemoving(null);
    refresh();
  };

  if (loading && !data) {
    return (
      <div className="page">
        <div className="loading-block">
          <div className="spinner" role="status" aria-label="Loading friends" />
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page-narrow">
        <div className="box box-pad center">
          <h1>Friends</h1>
          <p className="muted">Couldn’t load your friends: {errorMessage(error)}</p>
          <button type="button" className="btn btn-primary" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`page ${styles.layout}`}>
      <div className={styles.side}>
        <AddFriendBox
          meName={meName}
          data={data}
          onSent={(name, autoAccepted) => {
            toast(
              autoAccepted
                ? { title: `You and ${name} are now friends`, kind: 'success' }
                : { title: `Friend request sent to ${name}`, body: 'You’ll be notified when they accept.', kind: 'success' },
            );
          }}
          reload={() => reload({ silent: true })}
          run={run}
        />
        {data.outgoing.length > 0 && (
          <section className={`box ${styles.section} ${styles.sentBox}`} aria-labelledby="friends-sent">
            <h2 id="friends-sent" className={styles.sectionTitle}>
              Sent requests <span className="tab-count">{data.outgoing.length}</span>
            </h2>
            <ul className={styles.list}>
              {data.outgoing.map((r) => (
                <li key={r.user.id} className={styles.item}>
                  <div className={styles.who}>
                    <UserLink user={r.user} rating avatar={24} />
                    <span className={styles.sub}>sent {timeAgo(r.at)}</span>
                  </div>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busyWith(r.user.username)} onClick={() => void act('cancel', r.user)}>
                    {busyWith(r.user.username) === 'cancel' ? 'Cancelling…' : 'Cancel'}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className={styles.main}>
        {data.incoming.length > 0 && (
          <section className={`box ${styles.section} ${styles.incoming}`} aria-labelledby="friends-incoming">
            <h2 id="friends-incoming" className={styles.sectionTitle}>
              Friend requests <span className="tab-count">{data.incoming.length}</span>
            </h2>
            <ul className={styles.list}>
              {data.incoming.map((r) => {
                const busy = busyWith(r.user.username);
                return (
                  <li key={r.user.id} className={styles.item}>
                    <div className={styles.who}>
                      <UserLink user={r.user} rating avatar={24} />
                      <span className={styles.sub}>{timeAgo(r.at)}</span>
                    </div>
                    <div className={styles.actions}>
                      <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void act('accept', r.user)}>
                        {busy === 'accept' ? 'Accepting…' : 'Accept'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void act('decline', r.user)}>
                        {busy === 'decline' ? 'Declining…' : 'Decline'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className={`box ${styles.friendsBox}`} aria-labelledby="friends-title">
          <div className="box-header">
            <h1 id="friends-title" className={styles.title}>
              Friends
            </h1>
            {friends.length > 0 && (
              <span className="muted small">
                {friends.length} {friends.length === 1 ? 'friend' : 'friends'} · {onlineCount} online
              </span>
            )}
          </div>
          {friends.length === 0 ? (
            <div className="empty-state">
              <p>No friends yet.</p>
              <p className="small">
                Add someone by their username, or find players on the <Link to="/leaderboard">leaderboard</Link> and visit their profile.
              </p>
            </div>
          ) : (
            <ul className={styles.friendList}>
              {friends.map((f) => (
                <li key={f.user.id} className={styles.friend}>
                  <div className={styles.who}>
                    <UserLink user={f.user} rating online={f.online} avatar={24} />
                    <span className={styles.sub}>
                      {f.playingGameId ? (
                        <span className={styles.playingText}>Playing now</span>
                      ) : f.online ? (
                        'Online'
                      ) : (
                        `Friends since ${new Date(f.since).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`
                      )}
                    </span>
                  </div>
                  <div className={styles.actions}>
                    {f.playingGameId && (
                      <Link to={`/game/${encodeURIComponent(f.playingGameId)}`} className="btn btn-ghost btn-sm">
                        Watch
                      </Link>
                    )}
                    <button type="button" className="btn btn-sm" onClick={() => navigate(challengeHref(f.user))}>
                      Challenge
                    </button>
                    <button
                      type="button"
                      className={`btn btn-ghost btn-sm btn-icon ${styles.remove}`}
                      aria-label={`Remove ${f.user.username} from friends`}
                      title="Remove friend"
                      disabled={!!busyWith(f.user.username)}
                      onClick={() => setRemoving(f.user)}
                    >
                      ×
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <ConfirmModal
        open={removing !== null}
        title="Remove friend"
        confirmLabel="Remove"
        danger
        busy={removing ? busyWith(removing.username) === 'remove' : false}
        onConfirm={() => removing && void act('remove', removing)}
        onClose={() => setRemoving(null)}
      >
        Remove <strong>{removing?.username}</strong> from your friends? You can send a new request later.
      </ConfirmModal>
    </div>
  );
}

/** "Add a friend" form: validates against the current lists before asking the server. */
function AddFriendBox(props: {
  meName: string;
  data: FriendsResponse;
  run: ReturnType<typeof useFriendActions>['run'];
  reload: () => Promise<void>;
  onSent: (name: string, autoAccepted: boolean) => void;
}) {
  const { meName, data, run, reload, onSent } = props;
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const known = useMemo(() => {
    const m = new Map<string, 'friend' | 'sent' | 'received'>();
    for (const f of data.friends) m.set(f.user.username.toLowerCase(), 'friend');
    for (const r of data.outgoing) m.set(r.user.username.toLowerCase(), 'sent');
    for (const r of data.incoming) m.set(r.user.username.toLowerCase(), 'received');
    return m;
  }, [data]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const target = name.trim().replace(/^@/, '');
    const lower = target.toLowerCase();
    let problem: string | null = null;
    if (!target) problem = 'Type a username.';
    else if (lower === meName.toLowerCase()) problem = 'That’s you!';
    else if (known.get(lower) === 'friend') problem = `${target} is already your friend.`;
    else if (known.get(lower) === 'sent') problem = `You already sent ${target} a request.`;
    if (problem) {
      setError(problem);
      inputRef.current?.focus();
      return;
    }
    setSending(true);
    setError(null);
    const r = await run('request', { username: target }, { quiet: true });
    setSending(false);
    if (!r.ok) {
      setError(r.error);
      inputRef.current?.focus();
      return;
    }
    setName('');
    // If they had already asked us, the server accepts straight away.
    onSent(target, known.get(lower) === 'received');
    await reload();
  };

  return (
    <section className={`box ${styles.section} ${styles.addBox}`} aria-labelledby="friends-add">
      <h2 id="friends-add" className={styles.sectionTitle}>
        Add a friend
      </h2>
      <form className={styles.addForm} onSubmit={submit} noValidate>
        <label htmlFor="friends-add-input" className="visually-hidden">
          Username
        </label>
        <UserSearchInput
          ref={inputRef}
          id="friends-add-input"
          placeholder="Username"
          maxLength={40}
          value={name}
          onChange={(v) => {
            setName(v);
            if (error) setError(null);
          }}
          exclude={(u) => u.isBot || u.isGuest || u.username.toLowerCase() === meName.toLowerCase() || known.get(u.username.toLowerCase()) === 'friend'}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? 'friends-add-error' : undefined}
        />
        <button type="submit" className="btn btn-primary" disabled={sending}>
          {sending ? 'Sending…' : 'Add'}
        </button>
      </form>
      {error && (
        <div id="friends-add-error" className="form-error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}
