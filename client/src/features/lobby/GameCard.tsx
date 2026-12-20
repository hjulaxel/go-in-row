/**
 * A game in progress as a miniature board with both players, linking to the
 * game page. 'tile' (board between white above and black below) is used by
 * /watch; 'row' (small board beside the players) by the home page.
 */
import { Link } from 'react-router-dom';
import type { Color, GamePlayer, GameSummary } from '@gir/shared';
import { MiniBoard } from '../../components/board/MiniBoard';
import { UserLink } from '../../components/ui/UserLink';
import { formatTimeControl, timeControlLabel } from '../../lib/format';
import { usePreferences } from '../../state/session';
import styles from './GameCard.module.css';

export function GameCard(props: { game: GameSummary; variant?: 'tile' | 'row' }) {
  const { game, variant = 'tile' } = props;
  const prefs = usePreferences();
  const label = `Watch ${playerName(game.white)} vs ${playerName(game.black)}, ${timeControlLabel(game.timeControl)}`;
  const white = <PlayerLine player={game.white} color="white" toMove={game.status === 'active' && game.toMove === 'white'} />;
  const black = <PlayerLine player={game.black} color="black" toMove={game.status === 'active' && game.toMove === 'black'} />;
  const board = (
    <div className={styles.board}>
      <MiniBoard moves={game.moves} theme={prefs.boardTheme} />
    </div>
  );

  if (variant === 'row') {
    return (
      <Link to={`/game/${game.id}`} className={`${styles.card} ${styles.row}`} aria-label={label}>
        {board}
        <div className={styles.rowInfo}>
          {white}
          {black}
          <div className={styles.meta}>
            <span>
              {formatTimeControl(game.timeControl)} · {game.rated ? 'Rated' : 'Casual'}
            </span>
            <span>{moveCount(game.moves.length)}</span>
          </div>
        </div>
      </Link>
    );
  }

  return (
    <Link to={`/game/${game.id}`} className={styles.card} aria-label={label}>
      {white}
      {board}
      {black}
      <div className={styles.meta}>
        <span>{timeControlLabel(game.timeControl)}</span>
        <span>
          {game.rated ? 'Rated' : 'Casual'} · {moveCount(game.moves.length)}
        </span>
      </div>
    </Link>
  );
}

function playerName(p: GamePlayer): string {
  return p.user.isGuest ? 'Anonymous' : p.user.username;
}

function moveCount(n: number): string {
  return n === 1 ? '1 move' : `${n} moves`;
}

function PlayerLine(props: { player: GamePlayer; color: Color; toMove: boolean }) {
  const { player, color, toMove } = props;
  return (
    <div className={`${styles.player} ${toMove ? styles.toMove : ''}`}>
      <span className={`stone-icon ${color}`} aria-hidden="true" />
      <UserLink user={player.user} rating={player.user.isGuest ? false : player.rating} plain className={styles.name} />
      {toMove && <span className={styles.turnDot} title="To move" aria-hidden="true" />}
    </div>
  );
}
