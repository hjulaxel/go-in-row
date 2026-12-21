import { Suspense, useEffect } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { GlobalListeners } from '../../features/notifications/GlobalListeners';
import { useConnectionProblem } from '../../lib/socket';
import { usePreferences } from '../../state/session';
import { TopBar } from './TopBar';
import styles from './Layout.module.css';

export function Layout() {
  // Lets page-wide styles follow the board theme (the Paper theme's colour icons are ✕ and ○).
  const { boardTheme } = usePreferences();
  useEffect(() => {
    document.documentElement.dataset.boardTheme = boardTheme;
  }, [boardTheme]);

  return (
    <div className={styles.shell}>
      <TopBar />
      <ConnectionBanner />
      <GlobalListeners />
      <main className={styles.main}>
        <Suspense
          fallback={
            <div className="loading-block">
              <div className="spinner" />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>
      <footer className={styles.footer}>
        <span>Go in Row</span>
        <Link to="/learn/rules">Rules</Link>
        <Link to="/learn/faq">FAQ</Link>
        <Link to="/about">About</Link>
        <Link to="/privacy">Privacy</Link>
        <a href="https://github.com/hjulaxel/go-in-row" target="_blank" rel="noreferrer">
          Source
        </a>
      </footer>
    </div>
  );
}

const PROBLEM_TEXT = {
  connecting: 'Connecting to the server…',
  reconnecting: 'Reconnecting…',
  offline: 'Disconnected from the server.',
} as const;

/** Shown only once the connection has been down for a few seconds; brief drops pass silently. */
function ConnectionBanner() {
  const problem = useConnectionProblem();
  if (!problem) return null;
  return (
    <div className={styles.banner} role="status">
      <span className={styles.bannerDot} />
      {PROBLEM_TEXT[problem]}
      {problem === 'offline' && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => window.location.reload()}>
          Reload
        </button>
      )}
    </div>
  );
}
