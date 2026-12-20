/**
 * A player's name linking to their profile, with BOT tag, rating and
 * optional online dot: <UserLink user={u} rating online />
 */
import { Link } from 'react-router-dom';
import type { PublicUser } from '@gir/shared';
import { ratingLabel } from '../../lib/format';
import styles from './UserLink.module.css';

export function UserLink(props: {
  user: PublicUser;
  /** Show the rating after the name. Pass a number to show that rating instead (e.g. rating at game start). */
  rating?: boolean | number;
  online?: boolean;
  className?: string;
  /** Don't render a link (e.g. inside another link). */
  plain?: boolean;
}) {
  const { user, rating, online, className, plain } = props;
  const r = typeof rating === 'number' ? `${rating}${user.provisional ? '?' : ''}` : rating ? ratingLabel(user) : '';
  const inner = (
    <>
      {online !== undefined && <span className={`dot ${online ? 'dot-online' : ''}`} aria-label={online ? 'online' : 'offline'} />}
      {user.isBot && <span className="badge badge-bot">Bot</span>}
      <span className={styles.name}>{user.isGuest ? 'Anonymous' : user.username}</span>
      {r && <span className={styles.rating}>{r}</span>}
    </>
  );
  if (plain || user.isGuest) return <span className={`${styles.link} ${className ?? ''}`}>{inner}</span>;
  return (
    <Link to={`/@/${user.username}`} className={`${styles.link} ${className ?? ''}`}>
      {inner}
    </Link>
  );
}
