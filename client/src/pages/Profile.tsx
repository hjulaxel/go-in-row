/**
 * Player profile (/@/:username): header with presence, rating and actions;
 * results; rating history chart; game history. Presence and friendship
 * update live (friends:presence, friend notifications, socket reconnects).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { UserProfile } from '@gir/shared';
import { ApiError, errorMessage } from '../lib/api';
import { useSocketEvent } from '../lib/socket';
import { useSession } from '../state/session';
import { GameHistory } from '../features/account/GameHistory';
import { useApiResource, useDocumentTitle, useResyncOnReconnect } from '../features/account/hooks';
import { ProfileHeader } from '../features/account/ProfileHeader';
import { ProfileStats } from '../features/account/ProfileStats';
import { RatingChart } from '../features/account/RatingChart';
import { ratingSummary, toChartData } from '../features/account/chartMath';
import styles from '../features/account/Profile.module.css';

export default function Profile() {
  const { username = '' } = useParams();
  // Keyed case-insensitively: fixing the URL's casing must not reload the page.
  return <ProfileView key={username.toLowerCase()} username={username} />;
}

function ProfileView({ username }: { username: string }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const [path] = useState(() => `/api/users/${encodeURIComponent(username)}`);
  const { data: profile, error, loading, reload, setData } = useApiResource<UserProfile>(username ? path : null);
  useDocumentTitle(profile ? (profile.user.isGuest ? 'Anonymous' : profile.user.username) : username);

  // Canonical casing in the address bar (/@/ALICE → /@/alice).
  const canonical = profile?.user.username;
  useEffect(() => {
    if (canonical && canonical !== username && canonical.toLowerCase() === username.toLowerCase()) {
      navigate(`/@/${encodeURIComponent(canonical)}`, { replace: true });
    }
  }, [canonical, username, navigate]);

  const refresh = useCallback(() => void reload({ silent: true }), [reload]);
  useResyncOnReconnect(refresh);

  useSocketEvent('friends:presence', (p) => {
    setData((cur) => (cur && cur.user.id === p.userId ? { ...cur, online: p.online, playingGameId: p.playingGameId } : cur));
  });
  useSocketEvent('user:notification', (n) => {
    if ((n.kind === 'friendRequest' || n.kind === 'friendAccepted') && n.actor && n.actor.id === profile?.user.id) refresh();
  });

  // Signing in or out (e.g. from the top bar) changes how the profile relates to the viewer.
  const viewerId = me?.id;
  const lastViewer = useRef(viewerId);
  useEffect(() => {
    if (lastViewer.current !== undefined && lastViewer.current !== viewerId) refresh();
    lastViewer.current = viewerId;
  }, [viewerId, refresh]);

  const updateProfile = useCallback((update: (p: UserProfile) => UserProfile) => setData((cur) => (cur ? update(cur) : cur)), [setData]);

  if (loading && !profile) {
    return (
      <div className="page">
        <div className="loading-block">
          <div className="spinner" role="status" aria-label="Loading profile" />
        </div>
      </div>
    );
  }

  if (!profile) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="page-narrow">
        <div className="box box-pad center">
          {notFound ? (
            <>
              <h1>No such player</h1>
              <p className="muted">
                Nobody is called <strong className="bright">{username}</strong> here. Check the spelling, or find players on the leaderboard.
              </p>
              <div className={`row-wrap ${styles.centerRow}`}>
                <Link to="/leaderboard" className="btn btn-ghost">
                  Leaderboard
                </Link>
                <Link to="/" className="btn btn-primary">
                  Back to the lobby
                </Link>
              </div>
            </>
          ) : (
            <>
              <h1>Couldn’t load this profile</h1>
              <p className="muted">{errorMessage(error)}</p>
              <button type="button" className="btn btn-primary" onClick={() => void reload()}>
                Try again
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`page ${styles.page}`}>
      <ProfileHeader profile={profile} viewer={me} onProfileChange={updateProfile} onFriendshipChanged={refresh} />
      <div className={styles.columns}>
        <ProfileStats stats={profile.stats} />
        <RatingBox profile={profile} />
      </div>
      <GameHistory user={profile.user} />
    </div>
  );
}

function RatingBox({ profile }: { profile: UserProfile }) {
  const summary = ratingSummary(toChartData(profile.ratingHistory));
  return (
    <section className={`box ${styles.chartBox}`} aria-labelledby="profile-rating-history">
      <div className={styles.chartHead}>
        <h2 id="profile-rating-history" className={styles.boxTitle}>
          Rating history
        </h2>
        {summary && profile.ratingHistory.length > 1 && (
          <dl className={styles.chartSummary}>
            <div>
              <dt>Peak</dt>
              <dd>{summary.peak}</dd>
            </div>
            <div>
              <dt>Lowest</dt>
              <dd>{summary.lowest}</dd>
            </div>
          </dl>
        )}
      </div>
      {profile.user.isGuest ? <p className="muted">Guests play casual games only, so they have no rating.</p> : <RatingChart points={profile.ratingHistory} provisional={profile.user.provisional} />}
    </section>
  );
}
