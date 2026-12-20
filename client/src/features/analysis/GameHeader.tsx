/**
 * Header above the analysis board: the players of a loaded game (with
 * ratings and result, linking back to the game), or the names from an
 * imported record.
 */
import { Link } from 'react-router-dom';
import type { Color, GamePlayer, GameView } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { resultSentence, timeControlLabel } from '../../lib/format';
import styles from './Analysis.module.css';

function PlayerLine({ color, player }: { color: Color; player: GamePlayer }) {
  const diff = player.ratingDiff;
  return (
    <div className={styles.player}>
      <span className={`stone-icon ${color}`} aria-label={color === 'black' ? 'Black' : 'White'} role="img" />
      <UserLink user={player.user} rating={player.user.isGuest ? false : player.rating} avatar={20} />
      {diff !== null && diff !== 0 && (
        <span className={diff > 0 ? styles.diffUp : styles.diffDown}>
          {diff > 0 ? '+' : '−'}
          {Math.abs(diff)}
        </span>
      )}
    </div>
  );
}

export function GameHeader({ game }: { game: GameView }) {
  return (
    <div className={`box ${styles.header}`}>
      <div className={styles.players}>
        <PlayerLine color="black" player={game.black} />
        <PlayerLine color="white" player={game.white} />
      </div>
      <div className={styles.headerMeta}>
        <div className={styles.headerResult}>{resultSentence(game)}</div>
        <div className="small muted">
          {timeControlLabel(game.timeControl)} · <span className={`badge ${game.rated ? 'badge-rated' : 'badge-casual'}`}>{game.rated ? 'Rated' : 'Casual'}</span>
        </div>
        <Link to={`/game/${game.id}`} className={styles.backLink}>
          Back to the game
        </Link>
      </div>
    </div>
  );
}

export function ImportedHeader({ tags }: { tags: Record<string, string> }) {
  const black = tags.Black;
  const white = tags.White;
  if (!black && !white) return null;
  const result = tags.Result && tags.Result !== '*' ? tags.Result : null;
  return (
    <div className={`box ${styles.header}`}>
      <div className={styles.players}>
        <div className={styles.player}>
          <span className="stone-icon black" role="img" aria-label="Black" />
          <span className="bright">{black || 'Black'}</span>
        </div>
        <div className={styles.player}>
          <span className="stone-icon white" role="img" aria-label="White" />
          <span className="bright">{white || 'White'}</span>
        </div>
      </div>
      <div className={styles.headerMeta}>
        {result && <div className={styles.headerResult}>Result: {result}</div>}
        <div className="small muted">Imported game{tags.Date ? ` · ${tags.Date}` : ''}</div>
      </div>
    </div>
  );
}
