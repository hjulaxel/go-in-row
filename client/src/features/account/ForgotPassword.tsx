/**
 * "Forgot password?" on the sign-in page. Two ways back in:
 *  - a recovery e-mail (when the server can send e-mail): a link to choose a
 *    new password goes to every account with that address
 *    (/reset-password#…). The answer is the same whether or not an account
 *    has the address, so nobody can find out which addresses are in use;
 *  - a Google or Apple account connected beforehand: signing in with it
 *    opens Settings → password, where a new password can be set without the
 *    old one (for a few minutes).
 */
import { useState, type KeyboardEvent } from 'react';
import { EMAIL_MAX_LENGTH, type OAuthProvider, type PasswordResetRequest } from '@gir/shared';
import { api, errorMessage } from '../../lib/api';
import { ProviderButton } from './OAuthButtons';
import { PROVIDER_LABEL, startOAuth, useAuthOptions } from './oauth';
import { emailError } from './validation';
import styles from './OAuth.module.css';

export function ForgotPassword({ id, providers }: { id: string; providers: OAuthProvider[] | null }) {
  const emailOn = !!useAuthOptions()?.email;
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

  const providerPart = !!providers?.length && (
    <>
      <p>
        {emailOn ? 'Or, if' : 'If'} you connected {providers.map((p) => PROVIDER_LABEL[p]).join(' or ')} to your account, continue with it: you’ll be
        signed in and can choose a new password in Settings.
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
    </>
  );

  return (
    <div id={id} className={styles.forgot}>
      {emailOn && <ResetByEmail />}
      {providerPart}
      {!emailOn &&
        (providers?.length ? (
          <p className="small muted">We don’t keep e-mail addresses, so without a connected account a password can’t be reset.</p>
        ) : (
          <p>We don’t keep e-mail addresses, so a forgotten password can’t be reset. If you can’t remember it, you can create a new account.</p>
        ))}
    </div>
  );
}

function ResetByEmail() {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (sending) return;
    const problem = emailError(email);
    setFieldError(problem);
    if (problem) return;
    setSending(true);
    try {
      const body: PasswordResetRequest = { email: email.trim() };
      await api.post('/api/auth/password-reset/request', body);
      setSentTo(email.trim());
    } catch (err) {
      setFieldError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  if (sentTo) {
    return (
      <div className="alert alert-success" role="status">
        If an account has <strong>{sentTo}</strong> as its recovery e-mail, a link to choose a new password is on its way. It works for an hour.
        Nothing there after a few minutes? Check your spam folder.
      </div>
    );
  }

  return (
    // Not a <form>: this sits inside the sign-in form, so Enter is handled here instead of signing in.
    <div className={styles.forgotForm} role="group" aria-labelledby="forgot-email-intro">
      <p id="forgot-email-intro">Enter the recovery e-mail of your account and we’ll send you a link to choose a new password.</p>
      <label htmlFor="forgot-email" className="visually-hidden">
        E-mail
      </label>
      <div className={styles.forgotRow}>
        <input
          id="forgot-email"
          type="email"
          inputMode="email"
          className="form-control"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="you@example.com"
          maxLength={EMAIL_MAX_LENGTH + 10}
          value={email}
          aria-invalid={!!fieldError || undefined}
          aria-describedby={fieldError ? 'forgot-email-error' : undefined}
          onChange={(e) => {
            setEmail(e.target.value);
            setFieldError(null);
          }}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            void submit();
          }}
        />
        <button type="button" className="btn btn-sm btn-primary" disabled={sending} onClick={() => void submit()}>
          {sending ? 'Sending…' : 'Send link'}
        </button>
      </div>
      {fieldError && (
        <div id="forgot-email-error" className="form-error" role="alert">
          {fieldError}
        </div>
      )}
    </div>
  );
}
