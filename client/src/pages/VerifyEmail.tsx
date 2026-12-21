/**
 * /verify-email#<token>: the link in "Confirm your recovery e-mail". Opening
 * it confirms the address (POST /api/auth/email/verify), signed in or not:
 * it may be opened on another device.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { VerifyEmailRequest, VerifyEmailResponse } from '@gir/shared';
import { api, errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { useDocumentTitle } from '../features/account/hooks';
import { useLinkToken } from '../features/account/linkToken';
import styles from '../features/account/Auth.module.css';

/** One request per token, even when React runs the effect twice (development). */
const requests = new Map<string, Promise<VerifyEmailResponse>>();

export default function VerifyEmail() {
  useDocumentTitle('Confirm e-mail');
  const token = useLinkToken();
  const { me } = useSession();
  const [result, setResult] = useState<VerifyEmailResponse | null>(null);
  const [error, setError] = useState<string | null>(token ? null : 'This page needs the link from the e-mail. Open it from there.');

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    if (!requests.has(token)) {
      const body: VerifyEmailRequest = { token };
      requests.set(token, api.post<VerifyEmailResponse>('/api/auth/email/verify', body));
    }
    requests.get(token)!.then(
      (r) => !cancelled && setResult(r),
      (err) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  const signedInAsIt = !!result && !!me && !me.isGuest && me.username.toLowerCase() === result.username.toLowerCase();

  return (
    <div className={styles.page}>
      <div className={`box ${styles.box}`}>
        <h1 className={styles.title}>Recovery e-mail</h1>
        {result ? (
          <>
            <div className="alert alert-success" role="status">
              <strong>{result.email}</strong> is now the recovery e-mail of <strong>{result.username}</strong>.
            </div>
            <p className={styles.note}>If you forget your password, choose “Forgot password?” when signing in, and we’ll send a link to it.</p>
            <div className={styles.footerPlain}>
              {signedInAsIt ? <Link to="/settings">Back to Settings</Link> : <Link to="/">Go to Go in Row</Link>}
            </div>
          </>
        ) : error ? (
          <>
            <div className="alert alert-error" role="alert">
              {error}
            </div>
            <p className={styles.note}>
              A link works once, for 24 hours, and only the newest one sent. Check your recovery e-mail in Settings → Account, where you can send a new
              link.
            </p>
            <div className={styles.footerPlain}>
              <Link to="/settings">Go to Settings</Link>
            </div>
          </>
        ) : (
          <div className="loading-block">
            <div className="spinner" role="status" aria-label="Confirming your e-mail" />
          </div>
        )}
      </div>
    </div>
  );
}
