/**
 * The lobby: open seeks in two tabs (Real time / Correspondence), Lichess
 * style. Click a row (or focus it and press Enter) to accept; your own seeks
 * are highlighted with a cancel button. Guests cannot take rated or
 * correspondence seeks: those rows are dimmed and explain why.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Seek } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { useToast } from '../../components/ui/Toast';
import { formatTimeControl, timeControlLabel } from '../../lib/format';
import { emitAck } from '../../lib/socket';
import { playSound } from '../../lib/sound';
import { useSession } from '../../state/session';
import { expectOwnGameStart, openGame } from '../notifications/ownGameStart';
import { cancelSeek, offlineError, reloadLobby, type LobbyView } from './lobbyStore';
import { sortSeeks, speedShort, type SortKey } from './seekInfo';
import styles from './LobbyBox.module.css';

export type LobbyTab = 'realtime' | 'correspondence';

const TABS: { id: LobbyTab; label: string }[] = [
  { id: 'realtime', label: 'Real time' },
  { id: 'correspondence', label: 'Correspondence' },
];

export function LobbyBox(props: { lobby: LobbyView; tab: LobbyTab; onTab: (t: LobbyTab) => void; onCreate: () => void }) {
  const { lobby, tab, onTab, onCreate } = props;
  const { me, isGuest } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [accepting, setAccepting] = useState<string | null>(null);
  /** Synchronous guard against double clicks/Enter before the re-render. */
  const acceptingRef = useRef(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'default', desc: false });
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const list = tab === 'realtime' ? lobby.seeks : lobby.correspondence;
  const rows = useMemo(() => sortSeeks(list, sort.key, sort.desc, me?.id), [list, sort, me?.id]);
  const isFresh = useFreshIds(lobby, me?.id);

  const blockedReason = (s: Seek): string | null => {
    if (!isGuest) return null;
    if (s.timeControl.kind === 'correspondence') return 'Sign up to play correspondence games';
    if (s.rated) return 'Sign up to play rated games';
    return null;
  };

  const accept = async (s: Seek) => {
    if (acceptingRef.current || !me || s.user.id === me.id) return;
    const blocked = blockedReason(s);
    if (blocked) {
      toast({ title: blocked, body: 'It is free and keeps your games and rating.', actions: [{ label: 'Sign up', primary: true, onClick: () => navigate('/signup') }] });
      return;
    }
    const offline = offlineError();
    if (offline) {
      toast({ title: 'Could not join that game', body: offline, kind: 'error' });
      return;
    }
    acceptingRef.current = true;
    setAccepting(s.id);
    expectOwnGameStart();
    const r = await emitAck('seek:accept', { seekId: s.id });
    acceptingRef.current = false;
    setAccepting(null);
    if (r.ok) {
      openGame(navigate, r.gameId);
    } else {
      playSound('error');
      toast({ title: 'Could not join that game', body: r.error, kind: 'error' });
    }
  };

  const cancel = async (s: Seek) => {
    const error = await cancelSeek(s.id);
    if (error) toast({ title: 'Could not cancel your game', body: error, kind: 'error' });
  };

  const onRowClick = (e: MouseEvent, s: Seek) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    void accept(s);
  };
  const onRowKey = (e: KeyboardEvent, s: Seek) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      void accept(s);
    }
  };

  const onTabKey = (e: KeyboardEvent, index: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = (index + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    onTab(TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  const toggleSort = (key: SortKey) =>
    setSort((cur) => (cur.key === key ? (cur.desc ? { key: 'default', desc: false } : { key, desc: true }) : { key, desc: false }));
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined);

  return (
    <section className={`box ${styles.lobby}`} aria-label="Lobby">
      <div className={`tabs ${styles.tabs}`} role="tablist" aria-label="Lobby">
        {TABS.map((t, i) => {
          const count = t.id === 'realtime' ? lobby.seeks.length : lobby.correspondence.length;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`lobby-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls="lobby-panel"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => onTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {t.label}
              {lobby.ready && <span className="tab-count">{count}</span>}
            </button>
          );
        })}
      </div>

      <div id="lobby-panel" role="tabpanel" aria-labelledby={`lobby-tab-${tab}`} className={styles.panel}>
        {!lobby.ready && !lobby.error && (
          <div className="loading-block">
            <div className="spinner" />
          </div>
        )}
        {!lobby.ready && lobby.error && (
          <div className="empty-state">
            <p>Could not load the lobby: {lobby.error}</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={reloadLobby}>
              Try again
            </button>
          </div>
        )}

        {lobby.ready && tab === 'correspondence' && isGuest && (
          <p className={styles.notice}>
            Correspondence games run over several days and need an account. <Link to="/signup">Sign up</Link> to play them.
          </p>
        )}

        {lobby.ready && rows.length === 0 && (
          <div className={`empty-state ${styles.empty}`}>
            {tab === 'realtime' ? (
              <>
                <p className={styles.emptyTitle}>No one is waiting right now</p>
                <p>Create a game and the next player to arrive can join you.</p>
              </>
            ) : (
              <>
                <p className={styles.emptyTitle}>No open correspondence games</p>
                <p>Post one — your opponent gets days for every move, so it fits around your life.</p>
              </>
            )}
            <button type="button" className="btn btn-primary" onClick={onCreate}>
              Create a game
            </button>
          </div>
        )}

        {lobby.ready && rows.length > 0 && (
          <table className={`table ${styles.table}`}>
            <caption className="visually-hidden">Open games — select one to play</caption>
            <thead>
              <tr>
                <th className={styles.colorCol}>
                  <span className="visually-hidden">Color</span>
                </th>
                <th>Player</th>
                <th aria-sort={ariaSort('rating')}>
                  <button type="button" className={styles.sortBtn} onClick={() => toggleSort('rating')}>
                    Rating
                    <SortArrow active={sort.key === 'rating'} desc={sort.desc} />
                  </button>
                </th>
                <th aria-sort={ariaSort('time')}>
                  <button type="button" className={styles.sortBtn} onClick={() => toggleSort('time')}>
                    Time
                    <SortArrow active={sort.key === 'time'} desc={sort.desc} />
                  </button>
                </th>
                <th className={styles.modeCol}>Mode</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const mine = s.user.id === me?.id;
                const blocked = !mine ? blockedReason(s) : null;
                const busy = accepting === s.id;
                const name = s.user.isGuest ? 'Anonymous' : s.user.username;
                const colorText = s.color === 'random' ? 'Random colors' : `${name} plays ${s.color}`;
                const rowClass = [
                  mine ? styles.mine : 'clickable',
                  blocked ? styles.blocked : '',
                  busy ? styles.busy : '',
                  accepting && !busy ? styles.dimmed : '',
                  isFresh(s.id) ? styles.fresh : '',
                ].join(' ');
                return (
                  <tr
                    key={s.id}
                    className={rowClass}
                    tabIndex={mine ? undefined : 0}
                    title={mine ? 'Your game — waiting for an opponent' : (blocked ?? `Play ${name} · ${timeControlLabel(s.timeControl)}`)}
                    aria-disabled={blocked || (accepting && !busy) ? true : undefined}
                    onClick={mine ? undefined : (e) => onRowClick(e, s)}
                    onKeyDown={mine ? undefined : (e) => onRowKey(e, s)}
                  >
                    <td className={styles.colorCol}>
                      {busy ? (
                        <span className={`spinner ${styles.rowSpinner}`} aria-label="Joining…" />
                      ) : (
                        <span className={`stone-icon ${s.color}`} title={colorText} aria-label={colorText} role="img" />
                      )}
                    </td>
                    <td className={styles.player}>
                      <UserLink user={s.user} plain />
                      {mine && <span className={styles.youTag}>you</span>}
                    </td>
                    <td className={styles.rating}>{s.user.isGuest ? '' : `${s.user.rating}${s.user.provisional ? '?' : ''}`}</td>
                    <td className={styles.time}>
                      <span className={styles.tc}>{formatTimeControl(s.timeControl)}</span>
                      <span className={styles.speed}>{speedShort(s.timeControl)}</span>
                    </td>
                    <td className={styles.modeCol}>
                      {mine ? (
                        <button
                          type="button"
                          className={styles.cancel}
                          aria-label="Cancel your game"
                          title="Cancel"
                          onClick={() => void cancel(s)}
                        >
                          ×
                        </button>
                      ) : (
                        <span className={s.rated ? styles.rated : styles.casual}>{s.rated ? 'Rated' : 'Casual'}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

/**
 * Seeks that appeared after the first paint get a short highlight, so new
 * arrivals catch the eye; the initial list and your own seeks do not flash.
 */
function useFreshIds(lobby: LobbyView, meId: string | undefined): (id: string) => boolean {
  const firstSeen = useRef(new Map<string, number>());
  const primed = useRef(false);
  if (lobby.ready) {
    const now = Date.now();
    for (const s of [...lobby.seeks, ...lobby.correspondence]) {
      if (!firstSeen.current.has(s.id)) firstSeen.current.set(s.id, primed.current && s.user.id !== meId ? now : 0);
    }
    primed.current = true;
  }
  return (id) => Date.now() - (firstSeen.current.get(id) ?? 0) < 1500;
}

function SortArrow(props: { active: boolean; desc: boolean }) {
  return (
    <span className={`${styles.arrow} ${props.active ? styles.arrowOn : ''}`} aria-hidden="true">
      {props.active && props.desc ? '▼' : '▲'}
    </span>
  );
}
