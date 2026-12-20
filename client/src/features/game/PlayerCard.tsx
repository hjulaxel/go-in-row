/**
 * One player's strip and clock, Lichess-style: on desktop the top card is
 * [clock][name] and the bottom card [name][clock] around the move list; on
 * phones both collapse to a single row [name … clock] above/below the board.
 *
 * Shows: stone color, whether the player has the game open, name (BOT tag via
 * UserLink), rating at game start, rating change after a rated game, and the
 * stones they have captured so far (at the position being viewed).
 */
import type { Color, GamePlayer, GameView, Position } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { Clock, CorrespondenceClock } from './Clock';
import { colorName, ratingDiffLabel } from './logic';
import styles from './PlayerCard.module.css';

export function PlayerCard(props: {
  view: GameView;
  color: Color;
  /** Position being viewed (for the capture count). */
  position: Position;
  /** This card is the viewer's own. */
  mine: boolean;
  placement: 'top' | 'bottom';
  className?: string;
}) {
  const { view, color, position, mine, placement, className } = props;
  const player: GamePlayer = view[color];
  const opponentColor: Color = color === 'black' ? 'white' : 'black';
  const captured = position.captures[color];
  const connected = view.connected[color];
  const active = view.status === 'active';
  const toMove = active && view.toMove === color;

  let clock = null;
  if (view.timeControl.kind === 'realtime' && view.clock) {
    clock = <Clock clock={view.clock} color={color} mine={mine} />;
  } else if (view.timeControl.kind === 'correspondence') {
    clock = <CorrespondenceClock deadline={view.deadline} running={toMove} daysPerMove={view.timeControl.daysPerMove} color={color} />;
  }

  return (
    <section
      className={`${styles.card} ${placement === 'top' ? styles.top : styles.bottom} ${toMove ? styles.toMove : ''} ${className ?? ''}`}
      aria-label={`${colorName(color)}${mine ? ' (you)' : ''}`}
    >
      {clock && <div className={styles.clockSlot}>{clock}</div>}
      <div className={styles.strip}>
        <span className={`stone-icon ${color}`} title={colorName(color)} />
        <span
          className={`dot ${connected ? 'dot-online' : ''}`}
          title={connected ? 'Has the game open' : 'Not connected to this game'}
          aria-label={connected ? 'connected' : 'not connected'}
          role="img"
        />
        <UserLink user={player.user} rating={player.user.isGuest ? false : player.rating} className={styles.name} avatar={24} />
        {player.ratingDiff !== null && (
          <span className={`${styles.diff} ${player.ratingDiff > 0 ? styles.up : player.ratingDiff < 0 ? styles.down : ''}`} title="Rating change">
            {ratingDiffLabel(player.ratingDiff)}
          </span>
        )}
        <span className={styles.spacer} />
        {captured > 0 && (
          <span className={styles.captures} title={`Captured ${captured} ${opponentColor} stone${captured === 1 ? '' : 's'}`}>
            <span className={`stone-icon ${opponentColor} ${styles.capStone}`} aria-hidden="true" />
            <span aria-hidden="true">×{captured}</span>
            <span className="visually-hidden">
              captured {captured} stone{captured === 1 ? '' : 's'}
            </span>
          </span>
        )}
      </div>
    </section>
  );
}
