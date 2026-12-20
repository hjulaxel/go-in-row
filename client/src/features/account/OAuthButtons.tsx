/**
 * "Continue with Google" / "Continue with Apple" on the sign-in and sign-up
 * pages, followed by an "or" divider. Renders nothing when the server has no
 * provider set up.
 */
import { useState } from 'react';
import type { OAuthProvider } from '@gir/shared';
import { errorMessage } from '../../lib/api';
import { PROVIDER_LABEL, startOAuth, useAuthProviders } from './oauth';
import { ProviderLogo } from './ProviderLogo';
import styles from './OAuth.module.css';

export function OAuthButtons({ next, dividerLabel = 'or' }: { next: string; dividerLabel?: string }) {
  const providers = useAuthProviders();
  const [busy, setBusy] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!providers?.length) return null;

  const go = async (provider: OAuthProvider) => {
    setBusy(provider);
    setError(null);
    try {
      await startOAuth(provider, 'login', next);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <div className={styles.wrap}>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <div className={styles.buttons}>
        {providers.map((p) => (
          <ProviderButton key={p} provider={p} busy={busy === p} disabled={busy !== null} onClick={() => void go(p)}>
            {busy === p ? `Opening ${PROVIDER_LABEL[p]}…` : `Continue with ${PROVIDER_LABEL[p]}`}
          </ProviderButton>
        ))}
      </div>
      <div className={styles.divider} role="separator">
        <span>{dividerLabel}</span>
      </div>
    </div>
  );
}

export function ProviderButton(props: {
  provider: OAuthProvider;
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  /** Accessible name when the text alone doesn't say which provider ("Connect"). */
  label?: string;
  onClick: () => void;
  children: string;
}) {
  const { provider, busy, disabled, small, label, onClick, children } = props;
  return (
    <button
      type="button"
      className={`${styles.button} ${provider === 'google' ? styles.google : styles.apple} ${small ? styles.small : ''}`}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-label={label}
      onClick={onClick}
    >
      <ProviderLogo provider={provider} size={small ? 15 : 18} />
      <span>{children}</span>
    </button>
  );
}
