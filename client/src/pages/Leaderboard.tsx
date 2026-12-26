/**
 * Leaderboard (/leaderboard — the "Community" menu item): top players by
 * rating with presence, plus boxes about friends and how ratings work.
 */
import { Link } from 'react-router-dom';
import type { LeaderboardEntry } from '@gir/shared';
import { UserLink } from '../components/ui/UserLink';
import { errorMessage } from '../lib/api';
import { ratingLabel } from '../lib/format';
import { useSession } from '../state/session';
import { useApiResource, useDocumentTitle } from '../features/account/hooks';
import styles from '../features/account/Leaderboard.module.css';

const PODIUM = [styles.first, styles.second, styles.third];

export default function Leaderboard() {
  useDocumentTitle('Leaderboard');
  const { me } = useSession();
  const { data, error, loading, reload } = useApiResource<LeaderboardEntry[]>('/api/leaderboard');
  const mine = me && !me.isGuest ? data?.find((e) => e.user.id === me.id) : undefined;

  return (
    <div className={`page ${styles.layout}`}>
      <section className={`box ${styles.board}`} aria-labelledby="leaderboard-title">
        <div className="box-header">
          <h1 id="leaderboard-title" className={styles.title}>
            Leaderboard
          </h1>
          {mine && (
            <a href={`#rank-${mine.rank}`} className="small">
              You’re #{mine.rank}
            </a>
          )}
        </div>
        {loading && !data ? (
          <div className="loading-block">
            <div className="spinner" role="status" aria-label="Loading leaderboard" />
          </div>
        ) : !data ? (
          <div className="empty-state">
            <p>Couldn’t load the leaderboard: {errorMessage(error)}</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reload()}>
              Try again
            </button>
          </div>
        ) : data.length === 0 ? (
          <div className="empty-state">
            <p>Nobody has finished a game yet.</p>
            <p className="small">
              Play a game to be the first — <Link to="/">find one in the lobby</Link>.
            </p>
          </div>
        ) : (
          <div className={styles.scroll}>
            <table className={`table ${styles.table}`}>
              <thead>
                <tr>
                  <th scope="col" className={styles.rankCol}>
                    #
                  </th>
                  <th scope="col">Player</th>
                  <th scope="col" className={styles.num}>
                    Rating
                  </th>
                  <th scope="col" className={`${styles.num} ${styles.gamesCol}`} title="Rated games finished">
                    Rated games
                  </th>
                  <th scope="col" className={`${styles.num} ${styles.gamesCol}`} title="All games finished, rated and casual">
                    All games
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.map((e) => (
                  <tr
                    key={e.user.id}
                    id={`rank-${e.rank}`}
                    className={`${e.rated && e.rank <= 3 ? styles.podium : ''} ${e.user.id === me?.id ? styles.me : ''}`}
                    aria-current={e.user.id === me?.id ? 'true' : undefined}
                  >
                    <td className={`${styles.rankCol} ${(e.rated && PODIUM[e.rank - 1]) || ''}`}>{e.rank}</td>
                    <td className={styles.player}>
                      <UserLink user={e.user} online={e.online} avatar={22} />
                    </td>
                    {e.rated ? (
                      <td className={`${styles.num} ${styles.rating}`}>{ratingLabel(e.user)}</td>
                    ) : (
                      <td className={`${styles.num} muted`} title="Casual games only so far">
                        Unrated
                      </td>
                    )}
                    <td className={`${styles.num} ${styles.gamesCol} muted`}>{e.ratedGames.toLocaleString()}</td>
                    <td className={`${styles.num} ${styles.gamesCol} muted`}>{e.games.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <aside className={styles.side}>
        <section className="box box-pad" aria-labelledby="leaderboard-friends">
          <h2 id="leaderboard-friends" className={styles.sideTitle}>
            Friends
          </h2>
          {me && !me.isGuest ? (
            <>
              <p>See which friends are online, watch their games and challenge them.</p>
              <Link to="/friends" className="btn btn-ghost btn-block">
                Your friends
              </Link>
            </>
          ) : (
            <>
              <p>Sign up to add friends, play rated games and get on this list.</p>
              <Link to="/signup?next=%2Fleaderboard" className="btn btn-primary btn-block">
                Sign up
              </Link>
            </>
          )}
        </section>
        <section className="box box-pad" aria-labelledby="leaderboard-ratings">
          <h2 id="leaderboard-ratings" className={styles.sideTitle}>
            About ratings
          </h2>
          <p>
            Ratings use the Glicko-2 system. Everyone starts at 1500; rated wins move you up, losses down — more so against stronger or weaker
            opponents than expected.
          </p>
          <p>
            A <strong className="bright">?</strong> after a rating means it’s still provisional: it usually settles after 10 to 20 rated games.
            Casual games never change your rating and don’t count towards this.
          </p>
          <p>Everyone who has finished a game is listed. Players without a rated game are unrated and come last.</p>
          {me && !me.isGuest && !mine && data && <p className="muted small">Finish a game to appear on the leaderboard.</p>}
          <Link to="/learn/faq">More in the FAQ</Link>
        </section>
      </aside>
    </div>
  );
}
