/** /learn — entry point to the rules, tutorial, FAQ and about pages. */
import { Link } from 'react-router-dom';
import { MiniDiagram } from '../../features/learn/MiniDiagram';
import { overallProgress, useTutorialProgress } from '../../features/learn/progress';
import type { SetupSpec } from '../../features/learn/setup';
import { usePageTitle } from '../../features/learn/usePageTitle';
import styles from '../../features/learn/Learn.module.css';

const HERO: SetupSpec = { size: 7, black: 'B2 C3 D4 C5 E3', white: 'D3 C4 E5 B4', toMove: 'black', moves: 'E4' };
const ART_RULES: SetupSpec = { size: 5, black: 'A1 B2 C3 D4', white: 'B1 C2 D3 A3', moves: 'E5' };
const ART_TUTORIAL: SetupSpec = { size: 5, black: 'C2 B3 D3', white: 'C3 E5' };
const ART_FAQ: SetupSpec = { size: 5, black: 'B2 D4', white: 'D2 B4' };
const ART_ABOUT: SetupSpec = { size: 5, black: 'B3 C2', white: 'C3 D3 C4' };

export default function LearnIndex() {
  const { solved } = useTutorialProgress();
  const overall = overallProgress(solved);
  usePageTitle('Learn');
  const pct = Math.round((overall.completed / overall.total) * 100);
  const tutorialLink = overall.next ? `/learn/tutorial/${overall.next.id}` : '/learn/tutorial';

  return (
    <div className="page">
      <div className={`box box-pad ${styles.hero}`}>
        <div>
          <h1>Learn Go in Row</h1>
          <p>
            Go captures meet five in a row. Line up five stones to win — but watch out: stones that lose all their liberties are captured,
            and a capture can break any line. You can learn the whole game in ten minutes.
          </p>
          <div className={styles.heroActions}>
            <Link to={overall.started ? tutorialLink : '/learn/tutorial'} className="btn btn-primary">
              {overall.next === null ? 'Review the tutorial' : overall.started ? 'Continue the tutorial' : 'Start the tutorial'}
            </Link>
            <Link to="/learn/rules" className="btn btn-ghost">
              Read the rules
            </Link>
          </div>
        </div>
        <MiniDiagram setup={HERO} className={styles.heroArt} />
      </div>

      <div className={styles.cards}>
        <Link to="/learn/rules" className={styles.card}>
          <MiniDiagram setup={ART_RULES} className={styles.cardArt} />
          <div className={styles.cardBody}>
            <h2 className={styles.cardTitle}>Rules</h2>
            <p className={styles.cardText}>Everything in one page, with diagrams: captures, suicide, ko, winning, time controls and ratings.</p>
          </div>
        </Link>

        <Link to="/learn/tutorial" className={styles.card}>
          <MiniDiagram
            setup={ART_TUTORIAL}
            marks={[{ points: 'C4', kind: 'circle', color: 'var(--accent)' }]}
            className={styles.cardArt}
          />
          <div className={styles.cardBody}>
            <h2 className={styles.cardTitle}>Interactive tutorial</h2>
            <p className={styles.cardText}>Ten short lessons. Find the right move on the board and learn by playing.</p>
            <div className={styles.cardMeta}>
              <div
                className={styles.progress}
                role="progressbar"
                aria-label="Tutorial progress"
                aria-valuemin={0}
                aria-valuemax={overall.total}
                aria-valuenow={overall.completed}
              >
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className={styles.progressLabel}>
                {overall.completed} / {overall.total} lessons
              </div>
            </div>
          </div>
        </Link>

        <Link to="/learn/faq" className={styles.card}>
          <MiniDiagram
            setup={ART_FAQ}
            marks={[{ points: 'C3', kind: 'label', label: '?', color: 'var(--accent)' }]}
            className={styles.cardArt}
          />
          <div className={styles.cardBody}>
            <h2 className={styles.cardTitle}>FAQ</h2>
            <p className={styles.cardText}>Ratings, correspondence games, bots, guests, notation — and what happens if you leave a game.</p>
          </div>
        </Link>

        <Link to="/about" className={styles.card}>
          <MiniDiagram setup={ART_ABOUT} className={styles.cardArt} />
          <div className={styles.cardBody}>
            <h2 className={styles.cardTitle}>About</h2>
            <p className={styles.cardText}>Where Go in Row comes from, what inspired it, and the open-source code behind this site.</p>
          </div>
        </Link>
      </div>

      <div className={`box ${styles.playStrip}`}>
        <div>
          <h2>Ready to practise?</h2>
          <p>Play a casual game against the computer, or explore positions on the analysis board.</p>
        </div>
        <div className="row-wrap">
          <Link to="/?computer=1" className="btn btn-primary">
            Play the computer
          </Link>
          <Link to="/analysis" className="btn btn-ghost">
            Analysis board
          </Link>
        </div>
      </div>
    </div>
  );
}
