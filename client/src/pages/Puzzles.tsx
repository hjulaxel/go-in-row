/**
 * Puzzles.
 *   /puzzles          a stream of puzzles around your puzzle rating
 *   /puzzles/daily    the puzzle of the day: the same for everyone (by UTC date)
 *   /puzzles/rush     puzzle rush: as many as you can, three mistakes and out
 *   /puzzles/:id      one puzzle, for sharing
 *
 * Progress (rating, streak, history) lives in localStorage: see
 * features/puzzles/progress.ts (rush scores: rushRecords.ts).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useToast } from '../components/ui/Toast';
import { usePageTitle } from '../lib/title';
import { availableFilters, dailyPuzzle, loadPuzzles, pickNext } from '../features/puzzles/data';
import { PuzzleView } from '../features/puzzles/PuzzleView';
import { historyEntry, setPuzzleFilter, usePuzzleProgress, type PuzzleProgress } from '../features/puzzles/progress';
import { PuzzleRush } from '../features/puzzles/Rush';
import { filterLabel, matchesFilter, type Puzzle, type PuzzleFilter } from '../features/puzzles/types';
import styles from '../features/puzzles/Puzzles.module.css';

const FILTERS: PuzzleFilter[] = ['all', 'win1', 'win2', 'win3', 'win4', 'defend', 'capture', 'doubleThreat', 'quietMove', 'blockIsSuicide', 'fiveBeatsSuicide'];

type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; puzzles: Puzzle[] };

function usePuzzleList(): { load: Load; retry: () => void } {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoad({ kind: 'loading' });
    loadPuzzles().then(
      (puzzles) => !cancelled && setLoad({ kind: 'ready', puzzles }),
      () => !cancelled && setLoad({ kind: 'error' }),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  return { load, retry: useCallback(() => setAttempt((a) => a + 1), []) };
}

export default function Puzzles() {
  const { id } = useParams();
  const { load, retry } = usePuzzleList();
  usePageTitle(id === 'daily' ? 'Puzzle of the day' : id === 'rush' ? 'Puzzle rush' : 'Puzzles');

  if (load.kind === 'loading') {
    return (
      <div className="loading-block" aria-busy="true">
        <div className="spinner" aria-label="Loading puzzles" />
      </div>
    );
  }
  if (load.kind === 'error') {
    return (
      <Message title="Puzzles didn’t load">
        <p className="muted">Check your connection and try again.</p>
        <button type="button" className="btn btn-primary" onClick={retry}>
          Try again
        </button>
      </Message>
    );
  }
  const list = load.puzzles;
  if (!id) return <PuzzleStream list={list} />;
  if (id === 'daily') return <DailyPuzzle list={list} />;
  if (id === 'rush') {
    return (
      <div className="page">
        <PuzzleRush list={list} />
      </div>
    );
  }
  const puzzle = list.find((p) => p.id === id);
  if (!puzzle) {
    return (
      <Message title="Puzzle not found">
        <p className="muted">There is no puzzle called “{id}”.</p>
        <Link to="/puzzles" className="btn btn-primary">
          Solve puzzles
        </Link>
      </Message>
    );
  }
  return (
    <div className="page">
      <PuzzleView
        key={puzzle.id}
        puzzle={puzzle}
        kicker={
          <>
            <span>Puzzle {puzzle.id}</span>
            <Link to="/puzzles">All puzzles</Link>
          </>
        }
        next={<MorePuzzles />}
        footer={<Stats progress={null} />}
      />
    </div>
  );
}

function Message(props: { title: string; children: ReactNode }) {
  return (
    <div className="page-narrow">
      <div className={`box box-pad ${styles.message}`}>
        <h1>{props.title}</h1>
        {props.children}
      </div>
    </div>
  );
}

function MorePuzzles() {
  return (
    <Link to="/puzzles" className="btn btn-primary" autoFocus>
      More puzzles
    </Link>
  );
}

function DailyPuzzle({ list }: { list: Puzzle[] }) {
  // Fixed for the visit: a page left open over midnight keeps its puzzle.
  const [today] = useState(() => new Date());
  const puzzle = useMemo(() => dailyPuzzle(list, today), [list, today]);
  if (!puzzle) return <Message title="No puzzle today">{null}</Message>;
  const date = today.toLocaleDateString(undefined, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return (
    <div className="page">
      <PuzzleView
        key={puzzle.id}
        puzzle={puzzle}
        kicker={
          <>
            <span>Puzzle of the day · {date}</span>
            <Link to="/puzzles">All puzzles</Link>
          </>
        }
        next={<MorePuzzles />}
        footer={<Stats progress={null} />}
      />
    </div>
  );
}

function PuzzleStream({ list }: { list: Puzzle[] }) {
  const progress = usePuzzleProgress();
  const filters = useMemo(() => availableFilters(list, FILTERS), [list]);
  const filter = filters.includes(progress.filter) ? progress.filter : 'all';
  const choose = useCallback(
    (f: PuzzleFilter, exclude: string | null) =>
      pickNext(list, { rating: progress.rating, filter: f, played: progress.history.map((h) => h.id), exclude }),
    [list, progress],
  );
  const [current, setCurrent] = useState<Puzzle | null>(() => choose(filter, null));

  const next = () => setCurrent(choose(filter, current?.id ?? null));
  const changeFilter = (f: PuzzleFilter) => {
    setPuzzleFilter(f);
    if (!current || !matchesFilter(current, f) || historyEntry(progress, current.id)?.outcome) setCurrent(choose(f, current?.id ?? null));
  };

  if (!current) return <Message title="No puzzles here">{null}</Message>;
  return (
    <div className="page">
      <PuzzleView
        key={current.id}
        puzzle={current}
        kicker={
          <>
            <span>Puzzles</span>
            <span className={styles.kickerLinks}>
              <Link to="/puzzles/daily">Puzzle of the day</Link>
              <Link to="/puzzles/rush">Puzzle rush</Link>
            </span>
          </>
        }
        next={
          <button type="button" className="btn btn-primary" onClick={next} autoFocus>
            Next puzzle
          </button>
        }
        footer={
          <>
            <Stats progress={progress} />
            <div className={styles.filter}>
              <label htmlFor="puzzle-filter">Practise</label>
              <select id="puzzle-filter" className="form-control" value={filter} onChange={(e) => changeFilter(e.target.value as PuzzleFilter)}>
                {filters.map((f) => (
                  <option key={f} value={f}>
                    {filterLabel(f)} ({f === 'all' ? list.length : list.filter((p) => matchesFilter(p, f)).length})
                  </option>
                ))}
              </select>
            </div>
            <ShareLinks puzzle={current} onSkip={next} />
            <Link to="/puzzles/rush" className={styles.rushLink}>
              <strong>Puzzle rush</strong>
              <span>How many can you solve before your third mistake?</span>
            </Link>
          </>
        }
      />
    </div>
  );
}

/** Rating, streak and solved count; `null` reads the store itself. */
function Stats({ progress }: { progress: PuzzleProgress | null }) {
  const own = usePuzzleProgress();
  const p = progress ?? own;
  return (
    <div className={styles.stats}>
      <div className={styles.stat}>
        <span className={styles.statValue}>{p.rating}</span>
        <span className={styles.statLabel}>Rating</span>
      </div>
      <div className={styles.stat} title={p.bestStreak ? `Best: ${p.bestStreak}` : undefined}>
        <span className={styles.statValue}>{p.streak}</span>
        <span className={styles.statLabel}>Streak</span>
      </div>
      <div className={styles.stat}>
        <span className={styles.statValue}>{p.solved}</span>
        <span className={styles.statLabel}>Solved</span>
      </div>
    </div>
  );
}

function ShareLinks({ puzzle, onSkip }: { puzzle: Puzzle; onSkip: () => void }) {
  const toast = useToast();
  const copy = async () => {
    const url = `${window.location.origin}/puzzles/${puzzle.id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: 'Link copied', body: url });
    } catch {
      toast({ title: 'Puzzle link', body: url });
    }
  };
  return (
    <div className={styles.links}>
      <button type="button" className={styles.linkButton} onClick={() => void copy()}>
        Copy link
      </button>
      <button type="button" className={styles.linkButton} onClick={onSkip}>
        Skip this one
      </button>
    </div>
  );
}
