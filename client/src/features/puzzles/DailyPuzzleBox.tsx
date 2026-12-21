/**
 * "Puzzle of the day" for the home page: the position as a small board,
 * linking to /puzzles/daily. The puzzle set loads after the page, in its
 * own chunk; until then (or if it fails) the box shows nothing.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MiniBoard } from '../../components/board/MiniBoard';
import { usePreferences } from '../../state/session';
import { dailyPuzzle, loadPuzzles } from './data';
import { historyEntry, usePuzzleProgress } from './progress';
import type { Puzzle } from './types';
import styles from './Puzzles.module.css';

export function DailyPuzzleBox() {
  const prefs = usePreferences();
  const progress = usePuzzleProgress();
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPuzzles().then(
      (list) => !cancelled && setPuzzle(dailyPuzzle(list, new Date())),
      () => undefined, // the home page works without it
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (!puzzle) return null;
  const toMove = puzzle.moves.length % 2 === 0 ? 'black' : 'white';
  const name = toMove === 'black' ? 'Black' : 'White';
  const task = puzzle.kind === 'defend' ? `${name} to play and defend` : `${name} to play and win in ${puzzle.winIn}`;
  const done = historyEntry(progress, puzzle.id)?.outcome;

  return (
    <Link to="/puzzles/daily" className={`box ${styles.daily}`} aria-label={`Puzzle of the day: ${task}`}>
      <div className={styles.dailyHead}>
        <h2 className={styles.dailyTitle}>Puzzle of the day</h2>
        {done && done !== 'revealed' && <span className={styles.dailyDone}>Solved</span>}
      </div>
      <div className={styles.dailyBoard}>
        <MiniBoard moves={puzzle.moves} theme={prefs.boardTheme} />
      </div>
      <p className={styles.dailyPrompt}>
        <span className={`stone-icon ${toMove}`} aria-hidden="true" />
        {task}
      </p>
    </Link>
  );
}
