import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

/**
 * Slim site-wide header: wordmark on the left, signed-in user and
 * sign-out on the right.
 */
function TopBar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = () => {
    logout();
    navigate('/');
  };

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link to={user ? '/lobby' : '/'} className="wordmark">
          <span className="stone" aria-hidden="true">●</span>
          goinrow
        </Link>
        {user && (
          <nav className="topbar-nav">
            <span className="username">{user.username}</span>
            <button type="button" className="linklike" onClick={handleSignOut}>
              Sign out
            </button>
          </nav>
        )}
      </div>
    </header>
  );
}

export default TopBar;
