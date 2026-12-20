import { Link } from 'react-router-dom';

export default function NotFound() {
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
