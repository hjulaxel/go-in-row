import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { SeekIndicator } from '../../features/lobby/SeekIndicator';
import { NotificationBell } from '../../features/notifications/NotificationBell';
import { useSession } from '../../state/session';
import { Avatar } from '../ui/Avatar';
import { ThemeToggle } from './ThemeToggle';
import styles from './TopBar.module.css';

const NAV = [
  { to: '/', label: 'Play', end: true },
  { to: '/watch', label: 'Watch' },
  { to: '/analysis', label: 'Analysis' },
  { to: '/learn', label: 'Learn' },
  { to: '/puzzles', label: 'Puzzles' },
  { to: '/leaderboard', label: 'Community' },
];

export function TopBar() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);

  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <button type="button" className={styles.burger} aria-label="Menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
          <span />
          <span />
          <span />
        </button>
        <Link to="/" className={styles.wordmark} aria-label="Go in Row">
          <span className={styles.logoStones} aria-hidden="true">
            <i className={styles.b} />
            <i className={styles.w} />
          </span>
          <span className={styles.wordmarkText}>Go in Row</span>
        </Link>
        <nav className={`${styles.nav} ${menuOpen ? styles.navOpen : ''}`}>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? styles.active : undefined)}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className={styles.right}>
          <SeekIndicator />
          <ThemeToggle />
          <NotificationBell />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}

function UserMenu() {
  const { me, logout } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  if (!me) return null;
  if (me.isGuest) {
    return (
      <div className={styles.auth}>
        <Link to="/login" className={styles.signIn}>
          Sign in
        </Link>
        <Link to="/signup" className="btn btn-sm btn-primary">
          Sign up
        </Link>
      </div>
    );
  }
  return (
    <div className={styles.user} ref={ref}>
      <button type="button" className={styles.userBtn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={me.username}>
        <Avatar user={me} size={24} />
        <span className={styles.userName}>{me.username}</span>
        <span className={styles.caret} />
      </button>
      {open && (
        <div className={styles.dropdown} role="menu">
          <Link role="menuitem" to={`/@/${me.username}`} onClick={() => setOpen(false)}>
            Profile
          </Link>
          <Link role="menuitem" to="/friends" onClick={() => setOpen(false)}>
            Friends
          </Link>
          <Link role="menuitem" to="/settings" onClick={() => setOpen(false)}>
            Settings
          </Link>
          <button
            role="menuitem"
            type="button"
            onClick={async () => {
              setOpen(false);
              await logout();
              navigate('/');
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
