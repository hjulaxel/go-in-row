/**
 * Shown on /login and /signup to someone who is already signed in, with a
 * way onwards and a way to switch accounts.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Me } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { errorMessage } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { useSession } from '../../state/session';
import styles from './Auth.module.css';

export function SignedInNotice({ me, next, switchLabel }: { me: Me; next: string; switchLabel: string }) {
  const { logout } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <div className={styles.page}>
      <div className={`box ${styles.box} ${styles.signedIn}`}>
        <h1 className={styles.title}>You’re signed in</h1>
        <p>
          You’re signed in as <UserLink user={me} rating />.
        </p>
        <div className="row-wrap">
          <Link to={next} className="btn btn-primary">
            Continue
          </Link>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await logout();
              } catch (err) {
                toast({ title: 'Couldn’t sign out', body: errorMessage(err), kind: 'error' });
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Signing out…' : switchLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
