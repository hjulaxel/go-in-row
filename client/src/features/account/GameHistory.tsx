/**
 * A player's finished games (GET /api/users/:username/games), newest first,
 * with filter tabs and "Load more" paging. Each row reads the game from the
 * profile owner's side: their color, the opponent, Win/Loss/Draw, rating
 * change, time control, how it ended and when. The whole row links to the
 * game; the opponent's name links to their profile.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { formatTimeControl, SPEED_LABELS, speedOf, type GameSummary, type Paged, type PublicUser } from '@gir/shared';
import { MiniBoard } from '../../components/board/MiniBoard';
import { UserLink } from '../../components/ui/UserLink';
import { api, errorMessage } from '../../lib/api';
import { timeAgo, timeControlLabel } from '../../lib/format';
import { usePreferences } from '../../state/session';
import { formatDiff } from './chartMath';
import { OUTCOME_LABELS, outcomeDetail, perspective } from './gameResult';
import styles from './GameHistory.module.css';

export type GameFilter = 'all' | 'rated' | 'wins' | 'losses' | 'draws';

const FILTERS: { value: GameFilter; label: string; empty: string }[] = [
  { value: 'all', label: 'All', empty: 'No finished games yet.' },
  { value: 'rated', label: 'Rated', empty: 'No rated games yet.' },
  { value: 'wins', label: 'Wins', empty: 'No wins yet.' },
  { value: 'losses', label: 'Losses', empty: 'No losses yet.' },
  { value: 'draws', label: 'Draws', empty: 'No draws yet.' },
];

interface ListState {
  items: GameSummary[];
  /** Last page loaded (-1 = none yet). */
  page: number;
  hasMore: boolean;
  status: 'loading' | 'idle' | 'loadingMore' | 'error';
  error: string | null;
}

const INITIAL: ListState = { items: [], page: -1, hasMore: false, status: 'loading', error: null };

export function GameHistory({ user }: { user: PublicUser }) {
  const [filter, setFilter] = useState<GameFilter>('all');
  const [list, setList] = useState<ListState>(INITIAL);
  const seq = useRef(0);
  const tabsId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const load = useCallback(
    async (f: GameFilter, page: number) => {
      const id = ++seq.current;
      setList((l) => (page === 0 ? { ...INITIAL } : { ...l, status: 'loadingMore', error: null }));
      try {
        const r = await api.get<Paged<GameSummary>>(`/api/users/${encodeURIComponent(user.username)}/games?page=${page}&filter=${f}`);
        if (id !== seq.current) return;
        setList((l) => {
          const items = page === 0 ? r.items : l.items.concat(r.items);
          // A game finishing between page loads shifts the pages: drop repeats.
          const seen = new Set<string>();
          const unique = items.filter((g) => !seen.has(g.id) && (seen.add(g.id), true));
          return { items: unique, page, hasMore: r.hasMore, status: 'idle', error: null };
        });
      } catch (err) {
        if (id !== seq.current) return;
        setList((l) => ({ ...l, status: 'error', error: errorMessage(err) }));
      }
    },
    [user.username],
  );

  useEffect(() => {
    void load(filter, 0);
    return () => {
      seq.current++;
    };
  }, [filter, load]);

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = FILTERS.findIndex((f) => f.value === filter);
    const nextIndex = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? FILTERS.length - 1 : null;
    if (nextIndex === null) return;
    e.preventDefault();
    const j = (nextIndex + FILTERS.length) % FILTERS.length;
    setFilter(FILTERS[j].value);
    tabRefs.current[j]?.focus();
  };

  const current = FILTERS.find((f) => f.value === filter)!;
  const nextPage = list.page + 1;

  return (
    <section className={`box ${styles.box}`} aria-labelledby={`${tabsId}-title`}>
      <div className={styles.head}>
        <h2 id={`${tabsId}-title`} className={styles.title}>
          Games
        </h2>
        <div className={`tabs ${styles.tabs}`} role="tablist" aria-label="Filter games" onKeyDown={onTabKey}>
          {FILTERS.map((f, i) => (
            <button
              key={f.value}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${tabsId}-tab-${f.value}`}
              aria-selected={f.value === filter}
              aria-controls={`${tabsId}-panel`}
              tabIndex={f.value === filter ? 0 : -1}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-tab-${filter}`} aria-busy={list.status === 'loading'}>
        {list.status === 'loading' ? (
          <div className="loading-block">
            <div className="spinner" role="status" aria-label="Loading games" />
          </div>
        ) : list.status === 'error' && list.page < 0 ? (
          <div className="empty-state">
            <p>Couldn’t load the games: {list.error}</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load(filter, 0)}>
              Try again
            </button>
          </div>
        ) : list.items.length === 0 ? (
          <div className="empty-state">{current.empty}</div>
        ) : (
          <>
            <ul className={styles.list}>
              {list.items.map((g) => (
                <GameRow key={g.id} game={g} ownerId={user.id} />
              ))}
            </ul>
            {list.status === 'error' && (
              <div className={styles.moreError} role="alert">
                Couldn’t load more games: {list.error}
              </div>
            )}
            {(list.hasMore || list.status === 'error') && (
              <div className={styles.more}>
                <button type="button" className="btn btn-ghost" disabled={list.status === 'loadingMore'} onClick={() => void load(filter, nextPage)}>
                  {list.status === 'loadingMore' ? 'Loading…' : list.status === 'error' ? 'Try again' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const OUTCOME_CLASS = {
  win: styles.win,
  loss: styles.loss,
  draw: styles.draw,
  aborted: styles.aborted,
  playing: styles.aborted,
};

function GameRow({ game, ownerId }: { game: GameSummary; ownerId: string }) {
  const { boardTheme } = usePreferences();
  const p = perspective(game, ownerId);
  const when = game.endedAt ?? game.lastMoveAt ?? game.createdAt;
  const detail = outcomeDetail(game.endReason, p.outcome);
  const diff = p.me.ratingDiff;
  const opponentName = p.opponent.user.isGuest ? 'Anonymous' : p.opponent.user.username;
  const tc = timeControlLabel(game.timeControl);
  const ago = timeAgo(when);

  return (
    <li className={styles.row}>
      <Link
        to={`/game/${encodeURIComponent(game.id)}`}
        className={styles.overlay}
        aria-label={`${OUTCOME_LABELS[p.outcome]} against ${opponentName} — ${tc}, ${game.rated ? 'rated' : 'casual'}, ${ago}`}
      />
      <div className={styles.thumb} aria-hidden="true">
        <MiniBoard moves={game.moves} theme={boardTheme} />
      </div>
      <div className={styles.main}>
        <div className={styles.meta}>
          <span>
            <span className={styles.speed}>{SPEED_LABELS[speedOf(game.timeControl)]} · </span>
            {formatTimeControl(game.timeControl)}
          </span>
          <span className={game.rated ? 'badge badge-rated' : 'badge badge-casual'}>{game.rated ? 'Rated' : 'Casual'}</span>
          <time className={styles.when} dateTime={when} title={new Date(when).toLocaleString()}>
            {ago}
          </time>
        </div>
        <div className={styles.players}>
          {p.color && <span className={`stone-icon ${p.color}`} title={`Played ${p.color}`} aria-label={`Played ${p.color}`} />}
          <span className="muted">vs</span>
          <span className={styles.opponent}>
            <UserLink user={p.opponent.user} rating={p.opponent.user.isGuest ? false : p.opponent.rating} avatar={20} />
          </span>
        </div>
        <div className={styles.outcome}>
          <span className={`${styles.result} ${OUTCOME_CLASS[p.outcome]}`}>{OUTCOME_LABELS[p.outcome]}</span>
          {detail && <span className="muted">{detail}</span>}
          {game.moves.length > 0 && (
            <span className={`muted ${styles.moveCount}`}>{game.moves.length === 1 ? '1 move' : `${game.moves.length} moves`}</span>
          )}
        </div>
      </div>
      {diff !== null && (
        <div className={`${styles.diff} ${diff > 0 ? styles.win : diff < 0 ? styles.loss : styles.draw}`} title="Rating change">
          {formatDiff(diff)}
        </div>
      )}
    </li>
  );
}
