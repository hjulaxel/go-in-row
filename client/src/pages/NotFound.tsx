import { Link } from 'react-router-dom';
import { usePageTitle } from '../lib/title';

export default function NotFound() {
  usePageTitle('Page not found');
  return (
    <div className="page-narrow">
      <div className="box box-pad center">
        <h1>Page not found</h1>
        <p className="muted">That page doesn’t exist — or the game has moved on.</p>
        <Link to="/" className="btn btn-primary">
          Back to the lobby
        </Link>
      </div>
    </div>
  );
}
