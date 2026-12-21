/**
 * Play (home page): actions, the newcomers' box and friends on the left; the
 * lobby with the games in progress under it in the middle; your games, the
 * puzzle of the day and the top players on the right. Stacks on phones
 * (actions, your games, lobby, games in progress, puzzle, newcomers, friends,
 * top players).
 *
 * URL entry points (used by other pages): ?create=1, ?computer=1|<bot>,
 * ?challenge=<username>, ?friend=1 open the matching dialog; the parameter
 * is removed when the dialog closes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { GameSummary, LobbyCounts, Seek } from '@gir/shared';
import { useSession } from '../state/session';
import { ComputerDialog } from '../features/lobby/ComputerDialog';
import { CreateGameDialog } from '../features/lobby/CreateGameDialog';
import { FriendGameDialog } from '../features/lobby/FriendGameDialog';
import { FriendsOnline } from '../features/lobby/FriendsOnline';
import { GameCard } from '../features/lobby/GameCard';
import { LearnCard, TopPlayers } from '../features/lobby/HomeExtras';
import { LobbyBox, type LobbyTab } from '../features/lobby/LobbyBox';
import { useLobby } from '../features/lobby/lobbyStore';
import { DailyPuzzleBox } from '../features/puzzles/DailyPuzzleBox';
import { MyGames } from '../features/lobby/MyGames';
import { SeekWaiting } from '../features/lobby/SeekWaiting';
import { loadStored, saveStored } from '../features/lobby/settings';
import styles from '../features/lobby/Home.module.css';

type Dialog = { kind: 'create' } | { kind: 'friend'; username?: string } | { kind: 'computer'; bot?: string };

const DIALOG_PARAMS = ['create', 'computer', 'challenge', 'friend'] as const;
const TAB_KEY = 'gir:lobbyTab';
const LIVE_GAMES_SHOWN = 4;

function dialogFromParams(params: URLSearchParams): Dialog | null {
  if (params.has('create')) return { kind: 'create' };
  if (params.has('computer')) {
    const bot = params.get('computer')?.trim();
    return { kind: 'computer', bot: bot && bot !== '1' ? bot : undefined };
  }
  const challenge = params.get('challenge')?.trim();
  if (challenge) return { kind: 'friend', username: challenge };
  if (params.has('friend') || params.has('challenge')) return { kind: 'friend' };
  return null;
}

export default function Home() {
  const { me } = useSession();
  const lobby = useLobby();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<Dialog | null>(() => dialogFromParams(params));
  const [tab, setTabState] = useState<LobbyTab>(() =>
    loadStored<LobbyTab>(TAB_KEY, (raw) => (raw === 'correspondence' ? 'correspondence' : 'realtime')),
  );

  const setTab = useCallback((t: LobbyTab) => {
    setTabState(t);
    saveStored(TAB_KEY, t);
  }, []);

  // Open a dialog when another page links here with an entry-point parameter.
  useEffect(() => {
    const d = dialogFromParams(params);
    if (d) setDialog(d);
  }, [params]);

  // Keep onClose stable: the modal re-focuses whenever it changes.
  const paramsRef = useRef({ params, setParams });
  paramsRef.current = { params, setParams };
  const closeDialog = useCallback(() => {
    setDialog(null);
    const { params: current, setParams: set } = paramsRef.current;
    if (DIALOG_PARAMS.some((p) => current.has(p))) {
      const next = new URLSearchParams(current);
      DIALOG_PARAMS.forEach((p) => next.delete(p));
      set(next, { replace: true });
    }
  }, []);

  const onSeekCreated = useCallback(
    (seek: Seek) => setTab(seek.timeControl.kind === 'correspondence' ? 'correspondence' : 'realtime'),
    [setTab],
  );
  const playBot = useCallback((username: string) => setDialog({ kind: 'computer', bot: username }), []);

  const mySeeks = me ? [...lobby.seeks, ...lobby.correspondence].filter((s) => s.user.id === me.id) : [];

  return (
    <div className={`page ${styles.home}`}>
      <h1 className="visually-hidden">Play Go in Row</h1>

      <div className={styles.side}>
        <div className={styles.actions}>
          <PlayActions
            counts={lobby.counts}
            onCreate={() => setDialog({ kind: 'create' })}
            onFriend={() => setDialog({ kind: 'friend' })}
            onComputer={() => setDialog({ kind: 'computer' })}
          />
        </div>
        <div className={styles.learn}>
          <LearnCard />
        </div>
        <div className={styles.friends}>
          <FriendsOnline />
        </div>
      </div>

      <div className={styles.center}>
        <SeekWaiting seeks={mySeeks} />
        <LobbyBox lobby={lobby} tab={tab} onTab={setTab} onCreate={() => setDialog({ kind: 'create' })} />
        <div className={styles.live}>
          <LiveGames games={lobby.liveGames} ready={lobby.ready} />
        </div>
      </div>

      <div className={styles.aside}>
        <div className={styles.mine}>
          <MyGames />
        </div>
        <div className={styles.puzzle}>
          <DailyPuzzleBox />
        </div>
        <div className={styles.top}>
          <TopPlayers />
        </div>
      </div>

      {dialog?.kind === 'create' && <CreateGameDialog open onClose={closeDialog} onCreated={onSeekCreated} />}
      {dialog?.kind === 'friend' && (
        <FriendGameDialog key={dialog.username ?? ''} open onClose={closeDialog} initialUsername={dialog.username} onPlayBot={playBot} />
      )}
      {dialog?.kind === 'computer' && <ComputerDialog key={dialog.bot ?? ''} open onClose={closeDialog} initialBot={dialog.bot} />}
    </div>
  );
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function PlayActions(props: { counts: LobbyCounts | null; onCreate: () => void; onFriend: () => void; onComputer: () => void }) {
  const { counts, onCreate, onFriend, onComputer } = props;
  return (
    <>
      <div className={styles.buttons}>
        <button type="button" className={`btn btn-primary btn-lg btn-block ${styles.actionBtn}`} onClick={onCreate}>
          Create a game
        </button>
        <button type="button" className={`btn btn-lg btn-block ${styles.actionBtn} ${styles.secondary}`} onClick={onFriend}>
          Play with a friend
        </button>
        <button type="button" className={`btn btn-lg btn-block ${styles.actionBtn} ${styles.secondary}`} onClick={onComputer}>
          Play with the computer
        </button>
      </div>
      <p className={styles.counts} aria-live="off">
        {counts ? (
          <>
            <span>{plural(counts.online, 'player', 'players')} online</span>
            <span aria-hidden="true"> · </span>
            <Link to="/watch">{plural(counts.games, 'game', 'games')} in play</Link>
          </>
        ) : (
          <span className={styles.countsPlaceholder}>&nbsp;</span>
        )}
      </p>
    </>
  );
}

function LiveGames(props: { games: GameSummary[]; ready: boolean }) {
  const { games, ready } = props;
  if (!ready) return null;
  return (
    <section className={styles.liveBox} aria-labelledby="live-games-title">
      <div className={styles.liveHeader}>
        <h2 id="live-games-title">Games in progress</h2>
        {games.length > 0 && <Link to="/watch">Watch all</Link>}
      </div>
      {games.length === 0 ? (
        <p className={styles.liveEmpty}>No games are being played right now.</p>
      ) : (
        <div className={styles.liveGrid}>
          {games.slice(0, LIVE_GAMES_SHOWN).map((g) => (
            <GameCard key={g.id} game={g} variant="row" />
          ))}
        </div>
      )}
    </section>
  );
}
