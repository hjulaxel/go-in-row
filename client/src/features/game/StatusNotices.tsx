/**
 * Live status lines above the game controls:
 *  - first-move countdown before both players have moved (real-time only),
 *  - "<name> left the game" with a countdown and then "Claim victory"
 *    (real-time and unlimited),
 *  - whose turn it is in correspondence/unlimited games, with the deadline
 *    ("Your turn · Move within 2 days 4 hours") and a "Next game" shortcut
 *    once the viewer has moved.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { opposite, type Ack, type Color, type GameAction, type GameView } from '@gir/shared';
import { IconArrowRight } from './icons';
import { colorName, displayName, firstMoveText, formatCountdown } from './logic';
import { useMountedRef } from './useMountedRef';
import { useServerNow } from './useServerNow';
import styles from './Notices.module.css';

export function StatusNotices(props: {
  view: GameView;
  /** Viewer's color, null for spectators. */
  me: Color | null;
  act(action: GameAction): Promise<Ack<{ gameId?: string }>>;
  /** Another of the viewer's games waiting for their move. */
  nextGameId: string | null;
  disabled?: boolean;
}) {
  const { view, me, act, nextGameId, disabled } = props;
  const [claiming, setClaiming] = useState(false);
  const mounted = useMountedRef();

  const active = view.status === 'active';
  const tc = view.timeControl;
  const opp = me ? opposite(me) : null;
  // Real-time only: correspondence games carry their per-move deadline here too, shown in the turn line instead.
  const firstMove = active && tc.kind === 'realtime' && view.firstMoveDeadline !== null && view.moves.length < 2;
  const claim = active && me !== null && opp !== null && tc.kind !== 'correspondence' && view.claimVictory?.color === me && !view.connected[opp] ? view.claimVictory : null;
  const deadline = active && tc.kind === 'correspondence' && view.deadline ? Date.parse(view.deadline) : null;
  const fast = firstMove || claim !== null;
  const now = useServerNow(fast || deadline !== null, fast ? 250 : 1000);

  if (!active) return null;
  const notices: JSX.Element[] = [];

  if (firstMove && view.firstMoveDeadline !== null) {
    const mine = view.toMove === me;
    notices.push(
      <div key="first" className={`${styles.notice} ${mine ? styles.urgent : ''}`}>
        <span className={`${styles.text} ${styles.countdown}`}>{firstMoveText(mine, view.toMove, view.firstMoveDeadline - now)}</span>
      </div>,
    );
  }

  if (claim && opp) {
    const left = claim.at - now;
    const name = displayName(view[opp].user);
    const canClaim = view.moves.length >= 2;
    notices.push(
      <div key="claim" className={`${styles.notice} ${styles.urgent}`}>
        <span className={styles.text}>
          <strong className={styles.strong}>{name} left the game.</strong>{' '}
          {left > 0 ? (
            <span className={styles.countdown}>
              {canClaim ? 'You can claim victory in' : 'The game can be ended in'} {Math.ceil(left / 1000)} s.
            </span>
          ) : canClaim ? (
            'You can wait for them or claim victory now.'
          ) : (
            'You can abort the game.'
          )}
        </span>
        {left <= 0 && canClaim && (
          <div className={styles.buttons}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={claiming || disabled}
              onClick={async () => {
                setClaiming(true);
                await act('claimVictory');
                if (mounted.current) setClaiming(false);
              }}
            >
              Claim victory
            </button>
          </div>
        )}
      </div>,
    );
  }

  if (tc.kind !== 'realtime' && !firstMove) {
    const remaining = deadline !== null ? formatCountdown(deadline - now) : null;
    if (me && view.toMove === me) {
      notices.push(
        <div key="turn" className={`${styles.notice} ${styles.turn}`}>
          <span className={styles.text}>
            <strong className={styles.strong}>Your turn</strong>
            {remaining && <> · Move within {remaining}</>}
          </span>
        </div>,
      );
    } else if (me && opp) {
      notices.push(
        <div key="turn" className={`${styles.notice} ${styles.quiet}`}>
          <span className={styles.text}>
            Waiting for {displayName(view[opp].user)}
            {remaining && <> · {remaining} left</>}
          </span>
          {nextGameId && (
            <Link to={`/game/${nextGameId}`} className="btn btn-accent btn-sm">
              Next game <IconArrowRight />
            </Link>
          )}
        </div>,
      );
    } else if (remaining) {
      notices.push(
        <div key="turn" className={`${styles.notice} ${styles.quiet}`}>
          <span className={styles.text}>
            {colorName(view.toMove)} to move · {remaining} left
          </span>
        </div>,
      );
    }
  }

  return notices.length ? <>{notices}</> : null;
}
