/**
 * A tutorial lesson: explanation, exercise stepper and the current
 * exercise. Progress is saved as soon as an exercise is solved.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Crumbs } from './Crumbs';
import { ExerciseView } from './ExerciseView';
import { exerciseKey, LESSONS, type Lesson } from './lessons';
import { lessonProgress, useTutorialProgress } from './progress';
import { usePageTitle } from './usePageTitle';
import styles from './Learn.module.css';

export function LessonView({ lesson }: { lesson: Lesson }) {
  const { solved, markSolved } = useTutorialProgress();
  const index = LESSONS.indexOf(lesson);
  const prev = LESSONS[index - 1];
  const next = LESSONS[index + 1];
  usePageTitle(`${lesson.title} · Tutorial`);

  // Start at the first unsolved exercise (or the first one when the lesson is done).
  const [current, setCurrent] = useState(() => {
    const open = lesson.exercises.findIndex((e) => !solved.has(exerciseKey(lesson, e)));
    return open === -1 ? 0 : open;
  });
  const exercise = lesson.exercises[current];
  const isLast = current === lesson.exercises.length - 1;
  const progress = lessonProgress(lesson, solved);

  const continueButton = !isLast ? (
    <button type="button" className="btn btn-primary" onClick={() => setCurrent(current + 1)} autoFocus>
      Next exercise
    </button>
  ) : next ? (
    <Link to={`/learn/tutorial/${next.id}`} className="btn btn-primary" autoFocus>
      Next lesson: {next.title}
    </Link>
  ) : (
    <Link to="/learn/tutorial" className="btn btn-primary" autoFocus>
      Finish the tutorial
    </Link>
  );

  const head = (
    <>
      <p className={styles.kicker}>
        Lesson {index + 1} of {LESSONS.length}
        {progress.complete && ' · completed'}
      </p>
      <h1>{lesson.title}</h1>
      {lesson.intro.map((p) => (
        <p key={p}>{p}</p>
      ))}
      {lesson.exercises.length > 1 && (
        <div className={styles.steps} role="group" aria-label="Exercises">
          {lesson.exercises.map((e, i) => {
            const done = solved.has(exerciseKey(lesson, e));
            return (
              <button
                key={e.id}
                type="button"
                className={`${styles.step} ${done ? styles.stepDone : ''}`}
                aria-current={i === current ? 'step' : undefined}
                aria-label={`Exercise ${i + 1} of ${lesson.exercises.length}${done ? ', solved' : ''}`}
                onClick={() => setCurrent(i)}
              >
                {i + 1}
                {done && <span aria-hidden="true">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );

  return (
    <div className="page">
      <Crumbs
        items={[
          { label: 'Learn', to: '/learn' },
          { label: 'Tutorial', to: '/learn/tutorial' },
          { label: `Lesson ${index + 1}` },
        ]}
      />
      <ExerciseView
        key={`${lesson.id}/${exercise.id}`}
        exercise={exercise}
        onSolved={() => markSolved(exerciseKey(lesson, exercise))}
        next={continueButton}
        head={head}
      />
      <nav className={styles.lessonNav} aria-label="Lessons">
        {prev ? <Link to={`/learn/tutorial/${prev.id}`}>← {prev.title}</Link> : <Link to="/learn/tutorial">← All lessons</Link>}
        {next ? <Link to={`/learn/tutorial/${next.id}`}>{next.title} →</Link> : <Link to="/learn/tutorial">All lessons →</Link>}
      </nav>
    </div>
  );
}
