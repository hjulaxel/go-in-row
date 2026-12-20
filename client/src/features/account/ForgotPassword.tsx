/**
 * "Forgot password?" on the sign-in page. There's no e-mail address to send
 * a reset link to, so the way back in is a Google or Apple account connected
 * beforehand: signing in with it opens Settings → password, where a new
 * password can be set without the old one (for a few minutes).
 */
import { useState } from 'react';
import type { OAuthProvider } from '@gir/shared';
import { errorMessage } from '../../lib/api';
import { ProviderButton } from './OAuthButtons';
import { PROVIDER_LABEL, startOAuth } from './oauth';
import styles from './OAuth.module.css';

export function ForgotPassword({ id, providers }: { id: string; providers: OAuthProvider[] | null }) {
  const [busy, setBusy] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  const go = async (provider: OAuthProvider) => {
    setBusy(provider);
    setError(null);
    try {
      await startOAuth(provider, 'recover', '/settings#password');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <div id={id} className={styles.forgot}>
      {providers?.length ? (
        <>
          <p>
            If you connected {providers.map((p) => PROVIDER_LABEL[p]).join(' or ')} to your account, continue with it: you’ll be signed in and can
            choose a new password in Settings.
          </p>
          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}
          <div className={styles.inlineButtons}>
            {providers.map((p) => (
              <ProviderButton key={p} provider={p} small busy={busy === p} disabled={busy !== null} onClick={() => void go(p)}>
                {busy === p ? `Opening ${PROVIDER_LABEL[p]}…` : `Continue with ${PROVIDER_LABEL[p]}`}
              </ProviderButton>
            ))}
          </div>
          <p className="small muted">We don’t keep e-mail addresses, so without a connected account a password can’t be reset.</p>
        </>
      ) : (
        <p>We don’t keep e-mail addresses, so a forgotten password can’t be reset. If you can’t remember it, you can create a new account.</p>
      )}
    </div>
  );
}
