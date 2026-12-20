/**
 * "Your games": the user's ongoing games (GET /api/me/games), games where it
 * is their turn first. Refreshes when a game starts, on turn/game-over
 * notifications, on reconnect, when the tab becomes visible and every 30 s.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, type Color, type GameSummary, type MyGamesResponse } from '@gir/shared';
import { MiniBoard } from '../../components/board/MiniBoard';
import { UserLink } from '../../components/ui/UserLink';
import { api } from '../../lib/api';
import { formatTimeControl, timeControlLabel } from '../../lib/format';
import { serverNow, useOnConnect, useSocketEvent } from '../../lib/socket';
import { usePreferences, useSession } from '../../state/session';
import styles from './MyGames.module.css';

const REFRESH_MS = 30_000;
/** Non-urgent refreshes (timer, reconnect, tab shown) are skipped if the list is this fresh. */
const MIN_GAP_MS = 2_000;

export function MyGames() {
  const { me } = useSession();
  const prefs = usePreferences();
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const seq = useRef(0);
  const lastLoad = useRef(0);
  const meId = me?.id;

  const load = useCallback(async (force = false) => {
    if (!meId) return;
    if (!force && Date.now() - lastLoad.current < MIN_GAP_MS) return;
    lastLoad.current = Date.now();
    const mine = ++seq.current;
    try {
      const r = await api.get<MyGamesResponse>('/api/me/games');
      if (mine === seq.current) setGames(r.games);
    } catch {
      // Keep showing the last list; the next refresh will try again.
    }
  }, [meId]);

  useEffect(() => {
    setGames(null);
    void load(true);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  useOnConnect(() => void load(), [load]);
  useSocketEvent('user:gameStart', () => void load(true));
  useSocketEvent('user:notification', (n) => {
    if (n.kind === 'yourTurn' || n.kind === 'gameOver' || n.kind === 'gameStarted') void load(true);
  });

  if (!me || !games || games.length === 0) return null;

  const colorOf = (g: GameSummary): Color => (g.black.user.id === me.id ? 'black' : 'white');
  const sorted = [...games].sort((a, b) => Number(b.toMove === colorOf(b)) - Number(a.toMove === colorOf(a)));
  const myTurnCount = sorted.filter((g) => g.toMove === colorOf(g)).length;

  return (
    <section className={`box ${styles.box}`} aria-labelledby="my-games-title">
      <div className={styles.header}>
        <h2 id="my-games-title">Your games</h2>
        {myTurnCount > 0 && <span className={styles.turnCount}>{myTurnCount === 1 ? '1 waiting for you' : `${myTurnCount} waiting for you`}</span>}
      </div>
      <ul className={styles.list}>
        {sorted.map((g) => {
          const color = colorOf(g);
          const opponent = color === 'black' ? g.white : g.black;
          const myTurn = g.toMove === color;
          return (
            <li key={g.id}>
              <Link to={`/game/${g.id}`} className={`${styles.item} ${myTurn ? styles.myTurn : ''}`}>
                <div className={styles.board}>
                  <MiniBoard moves={g.moves} theme={prefs.boardTheme} />
                </div>
                <div className={styles.info}>
                  <div className={styles.opponent}>
                    <span className={`stone-icon ${color === 'black' ? 'white' : 'black'}`} aria-hidden="true" />
                    <UserLink user={opponent.user} rating={opponent.user.isGuest ? false : opponent.rating} plain />
                  </div>
                  <div className={styles.tc} title={timeControlLabel(g.timeControl)}>
                    {formatTimeControl(g.timeControl)} · {g.rated ? 'Rated' : 'Casual'}
                  </div>
                  <div className={styles.status}>
                    {myTurn ? <span className={styles.badgeTurn}>Your turn</span> : <span className={styles.waiting}>Their turn</span>}
                    <TimeLeft game={g} />
                  </div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Correspondence: time left for the side to move; live games: a "Live" marker. */
function TimeLeft({ game }: { game: GameSummary }) {
  if (game.timeControl.kind === 'realtime') return <span className={styles.live}>Live</span>;
  if (!game.deadline) return null;
  const left = Date.parse(game.deadline) - serverNow();
  const urgent = left < 6 * 3600_000;
  return (
    <span className={urgent ? styles.urgent : styles.left} title={`Deadline: ${new Date(game.deadline).toLocaleString()}`}>
      {left > 0 ? `${formatDuration(left)} left` : 'Time is up'}
    </span>
  );
}
