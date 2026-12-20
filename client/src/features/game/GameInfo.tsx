/**
 * Game meta box (top-left on desktop): time control, rated/casual, how the
 * game came about, when it started, both players, the result once over, and
 * a "Watching" label for spectators.
 */
import type { GameSource, GameView } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { resultSentence, timeAgo, timeControlLabel } from '../../lib/format';
import { IconCalendar, IconClock, IconEye, IconInfinity } from './icons';
import styles from './GameInfo.module.css';

const SOURCE_LABELS: Record<GameSource, string> = {
  lobby: 'Lobby game',
  challenge: 'Challenge',
  computer: 'Against the computer',
  rematch: 'Rematch',
  house: 'Bot exhibition',
};

export function GameInfo(props: { view: GameView; spectator: boolean; className?: string }) {
  const { view, spectator, className } = props;
  const tc = view.timeControl;
  const Icon = tc.kind === 'realtime' ? IconClock : tc.kind === 'correspondence' ? IconCalendar : IconInfinity;
  const started = new Date(view.createdAt);

  return (
    <section className={`${styles.info} ${className ?? ''}`} aria-label="Game information">
      <div className={styles.head}>
        <Icon size={30} className={styles.icon} />
        <div className={styles.headText}>
          <div className={styles.tc}>
            {timeControlLabel(tc)} · {view.rated ? 'Rated' : 'Casual'}
          </div>
          <div className={styles.sub}>
            {SOURCE_LABELS[view.source]} ·{' '}
            <time dateTime={view.createdAt} title={started.toLocaleString()}>
              {timeAgo(view.createdAt)}
            </time>
          </div>
          {spectator && (
            <div className={styles.watching}>
              <IconEye /> Watching
            </div>
          )}
        </div>
      </div>
      <ul className={styles.players}>
        {(['black', 'white'] as const).map((c) => (
          <li key={c}>
            <span className={`stone-icon ${c}`} title={c === 'black' ? 'Black' : 'White'} />
            <UserLink user={view[c].user} rating={view[c].user.isGuest ? false : view[c].rating} avatar={20} />
          </li>
        ))}
      </ul>
      {view.status !== 'active' && (
        <p className={styles.status}>
          {resultSentence(view)}
          {view.endedAt && (
            <>
              {' · '}
              <time dateTime={view.endedAt} title={new Date(view.endedAt).toLocaleString()}>
                {timeAgo(view.endedAt)}
              </time>
            </>
          )}
        </p>
      )}
    </section>
  );
}
