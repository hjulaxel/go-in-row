/**
 * Watch: every game in progress as a live miniature board, updated from the
 * lobby snapshot. Click a game to spectate it.
 */
import { Link } from 'react-router-dom';
import { GameCard } from '../features/lobby/GameCard';
import { reloadLobby, useLobby } from '../features/lobby/lobbyStore';
import { usePageTitle } from '../lib/title';
import styles from '../features/lobby/Watch.module.css';

export default function Watch() {
  usePageTitle('Watch');
  const lobby = useLobby();
  const games = lobby.liveGames;
  const counts = lobby.counts;

  return (
    <div className="page">
      <div className={styles.header}>
        <h1>Games in progress</h1>
        {counts && (
          <p className={styles.counts}>
            {counts.games === 1 ? '1 game' : `${counts.games.toLocaleString()} games`} in play ·{' '}
            {counts.online === 1 ? '1 player' : `${counts.online.toLocaleString()} players`} online
          </p>
        )}
      </div>

      {!lobby.ready && !lobby.error && (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      )}
      {!lobby.ready && lobby.error && (
        <div className="box empty-state">
          <p>Could not load the games: {lobby.error}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={reloadLobby}>
            Try again
          </button>
        </div>
      )}

      {lobby.ready && games.length === 0 && (
        <div className={`box empty-state ${styles.empty}`}>
          <p className={styles.emptyTitle}>No games are being played right now</p>
          <p>Why not start one? The lobby always has someone ready to play.</p>
          <Link to="/" className="btn btn-primary">
            Play now
          </Link>
        </div>
      )}

      {games.length > 0 && (
        <div className={styles.grid}>
          {games.map((g) => (
            <GameCard key={g.id} game={g} />
          ))}
        </div>
      )}
    </div>
  );
}
