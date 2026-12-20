/** /learn/tutorial — the lesson list with progress and a continue button. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Crumbs } from './Crumbs';
import { exerciseKey, LESSONS } from './lessons';
import { lessonProgress, overallProgress, useTutorialProgress } from './progress';
import { usePageTitle } from './usePageTitle';
import styles from './Learn.module.css';

export function TutorialIndex() {
  const { solved, reset } = useTutorialProgress();
  const overall = overallProgress(solved);
  const [confirmReset, setConfirmReset] = useState(false);
  usePageTitle('Tutorial');

  const pct = Math.round((overall.completed / overall.total) * 100);
  const allDone = overall.next === null;

  return (
    <div className="page-narrow">
      <Crumbs items={[{ label: 'Learn', to: '/learn' }, { label: 'Tutorial' }]} />
      <div className="box">
        <div className={`box-pad ${styles.tutorialHead}`}>
          <div>
            <h1>Interactive tutorial</h1>
            <p className={styles.subtitle}>
              {LESSONS.length} short lessons. Read a few sentences, then find the right move on the board.
            </p>
          </div>
          <div className={styles.overall}>
            <div className="small muted" id="tutorial-progress-label">
              {overall.completed} of {overall.total} lessons complete
            </div>
            <div
              className={styles.progress}
              role="progressbar"
              aria-labelledby="tutorial-progress-label"
              aria-valuemin={0}
              aria-valuemax={overall.total}
              aria-valuenow={overall.completed}
            >
              <span style={{ width: `${pct}%` }} />
            </div>
            <div className={`row-wrap ${styles.overallActions}`}>
              {allDone ? (
                <Link to="/?computer=1" className="btn btn-primary">
                  Play the computer
                </Link>
              ) : (
                <Link to={`/learn/tutorial/${overall.next!.id}`} className="btn btn-primary">
                  {overall.started ? 'Continue' : 'Start the tutorial'}
                </Link>
              )}
              {overall.started &&
                (confirmReset ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => {
                        reset();
                        setConfirmReset(false);
                      }}
                    >
                      Yes, reset
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmReset(false)}>
                      Keep it
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmReset(true)}>
                    Reset progress
                  </button>
                ))}
            </div>
          </div>
        </div>

        {allDone && (
          <div className={styles.allDone}>
            <div className="alert alert-success" role="status">
              You finished every lesson — well played! Try your skills against the computer, or review your games on the analysis board.
            </div>
          </div>
        )}

        <ol className={styles.lessonList}>
          {LESSONS.map((lesson, i) => {
            const p = lessonProgress(lesson, solved);
            const status = p.complete ? 'completed' : p.done > 0 ? `${p.done} of ${p.total} exercises solved` : 'not started';
            return (
              <li key={lesson.id}>
                <Link to={`/learn/tutorial/${lesson.id}`} className={styles.lessonRow} aria-label={`Lesson ${i + 1}: ${lesson.title} (${status})`}>
                  <span className={`${styles.lessonNum} ${p.complete ? styles.lessonNumDone : ''}`} aria-hidden="true">
                    {p.complete ? '✓' : i + 1}
                  </span>
                  <span className={styles.lessonText}>
                    <span className={styles.lessonTitle}>{lesson.title}</span>
                    <span className={styles.lessonSummary}>{lesson.summary}</span>
                  </span>
                  <span className={styles.pips} aria-hidden="true">
                    {lesson.exercises.map((e) => (
                      <span key={e.id} className={`${styles.pip} ${solved.has(exerciseKey(lesson, e)) ? styles.pipDone : ''}`} />
                    ))}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
