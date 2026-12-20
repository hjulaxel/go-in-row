/**
 * "Confirm it's you" before changing how the account signs in (connecting or
 * disconnecting Google/Apple) or signing out its other devices: the password
 * (POST /api/auth/confirm), or a
 * fresh sign-in with a provider already connected that may confirm (leaves
 * the page and comes back to /settings?oauth=confirmed).
 */
import { useState, type FormEvent } from 'react';
import type { ConfirmPasswordRequest, OAuthProvider, SignInMethods } from '@gir/shared';
import { Modal } from '../../components/ui/Modal';
import { api, errorMessage } from '../../lib/api';
import { ProviderButton } from './OAuthButtons';
import { notYetConfirmingNote } from './newProvider';
import { PROVIDER_LABEL, startOAuth } from './oauth';
import { PasswordInput } from './PasswordInput';
import styles from './OAuth.module.css';

export function ConfirmIdentityModal(props: {
  open: boolean;
  methods: SignInMethods;
  username: string;
  onConfirmed(methods: SignInMethods): void;
  onClose(): void;
}) {
  const { open, methods, username, onConfirmed, onClose } = props;
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'password' | OAuthProvider | null>(null);
  const confirming = methods.identities.filter((i) => i.canConfirm);
  const waitNote = notYetConfirmingNote(methods);

  const close = () => {
    if (busy) return;
    setPassword('');
    setError(null);
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setBusy('password');
    setError(null);
    try {
      const body: ConfirmPasswordRequest = { password };
      const confirmed = await api.post<SignInMethods>('/api/auth/confirm', body);
      setPassword('');
      onConfirmed(confirmed);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const withProvider = async (provider: OAuthProvider) => {
    setBusy(provider);
    setError(null);
    try {
      await startOAuth(provider, 'confirm', '/settings');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <Modal open={open} onClose={close} title="Confirm it’s you" width={420}>
      <p className={styles.confirmIntro}>For your security, confirm it’s really you first.</p>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {methods.hasPassword && (
        <form onSubmit={submit} noValidate>
          {/* Lets password managers fill in the right account. */}
          <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
          <label htmlFor="confirm-password" className="form-label">
            Password
          </label>
          <PasswordInput
            id="confirm-password"
            autoComplete="current-password"
            autoFocus
            maxLength={300}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="submit" className={`btn btn-primary btn-block ${styles.confirmSubmit}`} disabled={busy !== null}>
            {busy === 'password' ? 'Checking…' : 'Confirm'}
          </button>
        </form>
      )}
      {confirming.length > 0 && (
        <div className={styles.buttons}>
          {methods.hasPassword && (
            <div className={styles.divider} role="separator">
              <span>or</span>
            </div>
          )}
          {confirming.map(({ provider }) => (
            <ProviderButton key={provider} provider={provider} busy={busy === provider} disabled={busy !== null} onClick={() => void withProvider(provider)}>
              {busy === provider ? `Opening ${PROVIDER_LABEL[provider]}…` : `Continue with ${PROVIDER_LABEL[provider]}`}
            </ProviderButton>
          ))}
        </div>
      )}
      {waitNote && <p className={`${styles.passwordNote} ${styles.forgotNote}`}>{waitNote}</p>}
    </Modal>
  );
}
