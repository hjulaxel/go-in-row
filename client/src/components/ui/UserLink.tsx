/**
 * A player's name linking to their profile, with BOT tag, OG tag (founders), rating, and
 * optional online dot and avatar: <UserLink user={u} rating online avatar={20} />
 */
import { Link } from 'react-router-dom';
import type { PublicUser } from '@gir/shared';
import { ratingLabel } from '../../lib/format';
import { Avatar } from './Avatar';
import { FounderBadge } from './FounderBadge';
import styles from './UserLink.module.css';

export function UserLink(props: {
  user: PublicUser;
  /** Show the rating after the name. Pass a number to show that rating instead (e.g. rating at game start). */
  rating?: boolean | number;
  online?: boolean;
  className?: string;
  /** Don't render a link (e.g. inside another link). */
  plain?: boolean;
  /** Show the player's picture before the name, this many pixels square. */
  avatar?: number;
}) {
  const { user, rating, online, className, plain, avatar } = props;
  const r = typeof rating === 'number' ? `${rating}${user.provisional ? '?' : ''}` : rating ? ratingLabel(user) : '';
  const inner = (
    <>
      {avatar !== undefined && <Avatar user={user} size={avatar} />}
      {online !== undefined && <span className={`dot ${online ? 'dot-online' : ''}`} aria-label={online ? 'online' : 'offline'} />}
      {user.isBot && <span className="badge badge-bot">Bot</span>}
      <span className={styles.name}>{user.isGuest ? 'Anonymous' : user.username}</span>
      {user.isFounder && <FounderBadge />}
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
