/**
 * Top of a profile: name, BOT tag, presence ("Playing now" links to the
 * game), rating, member since / last seen, bio and the actions that fit the
 * viewer — edit your own profile; challenge / befriend someone else; play a
 * bot; or a nudge to sign up for guests.
 */
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { FriendshipState, Me, UserProfile } from '@gir/shared';
import { Avatar } from '../../components/ui/Avatar';
import { FounderBadge } from '../../components/ui/FounderBadge';
import { ratingLabel, timeAgo } from '../../lib/format';
import { BioEditor } from './BioEditor';
import { ConfirmModal } from './ConfirmModal';
import { challengeHref } from './gameResult';
import { useFriendActions, type FriendAction } from './useFriendActions';
import { authHref } from './validation';
import styles from './Profile.module.css';

const memberSince = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export function ProfileHeader(props: {
  profile: UserProfile;
  viewer: Me | null;
  onProfileChange: (update: (p: UserProfile) => UserProfile) => void;
  /** Re-fetch after a friendship change (the server may auto-accept, etc.). */
  onFriendshipChanged: () => void;
}) {
  const { profile, viewer, onProfileChange, onFriendshipChanged } = props;
  const { user } = profile;
  const isSelf = profile.friendship === 'self' || viewer?.id === user.id;
  const [editing, setEditing] = useState(false);
  const name = user.isGuest ? 'Anonymous' : user.username;
  const created = Date.parse(profile.createdAt);

  return (
    <section className={`box ${styles.header}`} aria-labelledby="profile-name">
      <div className={styles.headTop}>
        {isSelf ? (
          <Link to="/settings#profile-picture" className={styles.avatarLink} title="Change your picture" aria-label="Change your picture">
            <Avatar user={user} size={84} className={styles.avatar} />
          </Link>
        ) : (
          <Avatar user={user} size={84} className={styles.avatar} />
        )}
        <div className={styles.identity}>
          {/* The heading is the name alone; presence and the BOT and OG tags sit beside it. */}
          <div className={styles.name}>
            <span
              className={`dot ${profile.online ? 'dot-online' : ''} ${styles.presenceDot}`}
              role="img"
              aria-label={profile.online ? 'Online' : 'Offline'}
              title={profile.online ? 'Online' : 'Offline'}
            />
            {user.isBot && <span className="badge badge-bot">Bot</span>}
            <h1 id="profile-name" className={styles.nameText}>
              {name}
            </h1>
            {user.isFounder && <FounderBadge />}
          </div>
          <div className={styles.metaLine}>
            {profile.playingGameId ? (
              <Link to={`/game/${encodeURIComponent(profile.playingGameId)}`} className={styles.playing}>
                <span className={styles.liveDot} aria-hidden="true" />
                Playing now — watch
              </Link>
            ) : (
              <span>{profile.online ? 'Online now' : `Last seen ${timeAgo(profile.lastSeenAt)}`}</span>
            )}
            {Number.isFinite(created) && <span>Member since {memberSince.format(created)}</span>}
          </div>
        </div>
        {!user.isGuest && (
          <div className={styles.rating} title={user.provisional ? 'Provisional: the rating settles after a few more rated games' : undefined}>
            <span className={styles.ratingValue}>{ratingLabel(user)}</span>
            <span className={styles.ratingLabel}>{user.provisional ? 'Provisional rating' : 'Rating'}</span>
          </div>
        )}
      </div>

      <div className={styles.actions}>
        {isSelf ? (
          !editing && (
            <>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
                Edit profile
              </button>
              <Link to="/settings" className="btn btn-ghost btn-sm">
                Settings
              </Link>
            </>
          )
        ) : (
          <VisitorActions profile={profile} viewer={viewer} onProfileChange={onProfileChange} onFriendshipChanged={onFriendshipChanged} />
        )}
      </div>

      {editing ? (
        <div className={styles.bioEdit}>
          <BioEditor
            initial={profile.bio}
            autoFocus
            onCancel={() => setEditing(false)}
            onSaved={(saved) => {
              onProfileChange((p) => ({ ...p, bio: saved.bio }));
              setEditing(false);
            }}
          />
        </div>
      ) : profile.bio ? (
        <p className={styles.bio}>{profile.bio}</p>
      ) : (
        isSelf && <p className={`${styles.bio} muted`}>Tell other players a little about yourself — click “Edit profile”.</p>
      )}
    </section>
  );
}

const FRIEND_LABEL: Partial<Record<FriendAction, string>> = {
  request: 'Sending…',
  cancel: 'Cancelling…',
  accept: 'Accepting…',
  decline: 'Declining…',
  remove: 'Removing…',
};

/** Friendship after a successful action (the follow-up re-fetch has the final word). */
const AFTER: Record<FriendAction, FriendshipState> = {
  request: 'requestSent',
  cancel: 'none',
  accept: 'friends',
  decline: 'none',
  remove: 'none',
};

/** What someone looking at another player's profile can do. */
function VisitorActions(props: {
  profile: UserProfile;
  viewer: Me | null;
  onProfileChange: (update: (p: UserProfile) => UserProfile) => void;
  onFriendshipChanged: () => void;
}) {
  const { profile, viewer, onProfileChange, onFriendshipChanged } = props;
  const { user } = profile;
  const navigate = useNavigate();
  const location = useLocation();
  const { run, busyWith } = useFriendActions();
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (user.isGuest || !viewer) return null;

  const play = (
    <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(challengeHref(user))}>
      {user.isBot ? 'Play this bot' : 'Challenge'}
    </button>
  );
  if (user.isBot) return play;
  if (viewer.isGuest) {
    return (
      <p className={styles.guestHint}>
        <Link to={authHref('signup', location.pathname)}>Sign up</Link> or <Link to={authHref('login', location.pathname)}>sign in</Link> to
        challenge {user.username} or add them as a friend.
      </p>
    );
  }

  const busy = busyWith(user.username);
  const act = async (action: FriendAction) => {
    const r = await run(action, user);
    if (r.ok) {
      if (action === 'remove') setConfirmRemove(false);
      onProfileChange((p) => ({ ...p, friendship: AFTER[action] }));
      onFriendshipChanged();
    }
  };

  return (
    <>
      {play}
      <FriendshipControls state={profile.friendship} name={user.username} busy={busy} onAct={act} onRemove={() => setConfirmRemove(true)} />
      <ConfirmModal
        open={confirmRemove}
        title="Remove friend"
        confirmLabel="Remove"
        danger
        busy={busy === 'remove'}
        onConfirm={() => void act('remove')}
        onClose={() => setConfirmRemove(false)}
      >
        Remove <strong>{user.username}</strong> from your friends? You can send a new request later.
      </ConfirmModal>
    </>
  );
}

function FriendshipControls(props: {
  state: FriendshipState;
  name: string;
  busy: FriendAction | undefined;
  onAct: (a: FriendAction) => void;
  onRemove: () => void;
}) {
  const { state, name, busy, onAct, onRemove } = props;
  const label = (a: FriendAction, idle: string) => (busy === a ? FRIEND_LABEL[a] : idle);
  switch (state) {
    case 'none':
      return (
        <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => onAct('request')}>
          {label('request', '+ Add friend')}
        </button>
      );
    case 'requestSent':
      return (
        <>
          <span className={styles.friendState}>Friend request sent</span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => onAct('cancel')}>
            {label('cancel', 'Cancel request')}
          </button>
        </>
      );
    case 'requestReceived':
      return (
        <>
          <span className={styles.friendState}>{name} wants to be your friend</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => onAct('accept')}>
            {label('accept', 'Accept')}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => onAct('decline')}>
            {label('decline', 'Decline')}
          </button>
        </>
      );
    case 'friends':
      return (
        <>
          <span className={`${styles.friendState} ${styles.isFriend}`}>✓ Friends</span>
          <button type="button" className="btn btn-danger btn-sm" disabled={!!busy} onClick={onRemove}>
            Remove friend
          </button>
        </>
      );
    case 'self':
      return null;
  }
}
