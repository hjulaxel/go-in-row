/**
 * Results box on a profile: games / wins / losses / draws and a
 * win–draw–loss bar.
 */
import type { UserStats } from '@gir/shared';
import styles from './Profile.module.css';

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

export function ProfileStats({ stats }: { stats: UserStats }) {
  const { games, wins, losses, draws } = stats;
  const decided = wins + losses + draws;
  // Widths use the exact share; labels use rounded percentages.
  const share = (n: number) => (decided ? `${(n / decided) * 100}%` : '0');

  return (
    <section className={`box ${styles.statsBox}`} aria-labelledby="profile-results">
      <h2 id="profile-results" className={styles.boxTitle}>
        Results
      </h2>
      <dl className={styles.statGrid}>
        <div>
          <dt>Games</dt>
          <dd>{games.toLocaleString()}</dd>
        </div>
        <div className={styles.statWin}>
          <dt>Wins</dt>
          <dd>{wins.toLocaleString()}</dd>
        </div>
        <div className={styles.statDraw}>
          <dt>Draws</dt>
          <dd>{draws.toLocaleString()}</dd>
        </div>
        <div className={styles.statLoss}>
          <dt>Losses</dt>
          <dd>{losses.toLocaleString()}</dd>
        </div>
      </dl>
      {decided > 0 ? (
        <>
          <div className={styles.wdlBar} aria-hidden="true">
            {wins > 0 && <span className={styles.barWin} style={{ width: share(wins) }} />}
            {draws > 0 && <span className={styles.barDraw} style={{ width: share(draws) }} />}
            {losses > 0 && <span className={styles.barLoss} style={{ width: share(losses) }} />}
          </div>
          <p className={styles.wdlText}>
            <span className={styles.statWin}>{pct(wins, decided)}% won</span>
            <span className={styles.statDraw}>{pct(draws, decided)}% drawn</span>
            <span className={styles.statLoss}>{pct(losses, decided)}% lost</span>
          </p>
        </>
      ) : (
        <p className={`${styles.wdlText} faint`}>No finished games yet.</p>
      )}
    </section>
  );
}
