/**
 * Two small home-page boxes: a way into the tutorial for newcomers (hidden
 * once it is finished) and the top of the leaderboard.
 */
import { Link } from 'react-router-dom';
import type { LeaderboardEntry } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { ratingLabel } from '../../lib/format';
import { useApiResource } from '../account/hooks';
import { MiniDiagram } from '../learn/MiniDiagram';
import { overallProgress, useTutorialProgress } from '../learn/progress';
import type { SetupSpec } from '../learn/setup';
import styles from './HomeExtras.module.css';

/** Black has four in a row with both ends open: one move from five. */
const ART: SetupSpec = { size: 7, black: 'B4 C4 D4 E4', white: 'C5 D5 D3 E2' };

const TOP_SHOWN = 5;
const MEDAL = ['first', 'second', 'third'] as const;

export function LearnCard() {
  const { solved } = useTutorialProgress();
  const overall = overallProgress(solved);
  if (overall.completed === overall.total) return null;
  const pct = Math.round((overall.completed / overall.total) * 100);
  return (
    <section className={styles.box} aria-labelledby="home-learn-title">
      <MiniDiagram setup={ART} className={styles.art} />
      <h2 id="home-learn-title" className={styles.title}>
        {overall.started ? 'Keep learning' : 'New to Go in Row?'}
      </h2>
      <p className={styles.text}>
        {overall.started
          ? `${overall.completed} of ${overall.total} lessons done.`
          : 'Five in a row wins, but stones can be captured. Learn it all in ten minutes.'}
      </p>
      {overall.started && (
        <div className={styles.progress} aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      <Link
        to={overall.next ? `/learn/tutorial/${overall.next.id}` : '/learn/tutorial'}
        className={`btn btn-ghost btn-block ${styles.cta}`}
      >
        {overall.started ? 'Continue the tutorial' : 'Start the tutorial'}
      </Link>
    </section>
  );
}

export function TopPlayers() {
  const { data } = useApiResource<LeaderboardEntry[]>('/api/leaderboard');
  const top = (data ?? []).flatMap((e) => (e.rank === null ? [] : [{ ...e, rank: e.rank }])).slice(0, TOP_SHOWN);
  if (top.length === 0) return null;
  return (
    <section className={styles.box} aria-labelledby="home-top-title">
      <div className={styles.header}>
        <h2 id="home-top-title" className={styles.title}>
          Top players
        </h2>
        <Link to="/leaderboard" className={styles.more}>
          Leaderboard
        </Link>
      </div>
      <ol className={styles.list}>
        {top.map((e) => (
          <li key={e.user.id} className={styles.row}>
            <span className={`${styles.rank} ${e.rank <= 3 ? `${styles.medal} ${styles[MEDAL[e.rank - 1]]}` : ''}`}>{e.rank}</span>
            <span className={styles.player}>
              <UserLink user={e.user} online={e.online} avatar={20} />
            </span>
            <span className={styles.rating}>{ratingLabel(e.user)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
