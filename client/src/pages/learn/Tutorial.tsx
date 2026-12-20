/**
 * /learn/tutorial            — lesson list with progress
 * /learn/tutorial/:lesson    — one interactive lesson
 */
import { Link, useParams } from 'react-router-dom';
import { LessonView } from '../../features/learn/LessonView';
import { findLesson } from '../../features/learn/lessons';
import { TutorialIndex } from '../../features/learn/TutorialIndex';

export default function Tutorial() {
  const { lesson: lessonId } = useParams();
  if (!lessonId) return <TutorialIndex />;
  const lesson = findLesson(lessonId);
  if (!lesson) {
    return (
      <div className="page-narrow">
        <div className="box box-pad center">
          <h1>Lesson not found</h1>
          <p className="muted">There is no lesson called “{lessonId}”.</p>
          <Link to="/learn/tutorial" className="btn btn-primary">
            See all lessons
          </Link>
        </div>
      </div>
    );
  }
  return <LessonView key={lesson.id} lesson={lesson} />;
}
