/**
 * /reset-password#<token>: the link in "Reset your Go in Row password".
 * Shows which account it resets (POST /api/auth/password-reset/check), then
 * takes the new password (POST /api/auth/password-reset), which signs out
 * every device of the account and signs this browser in.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PASSWORD_MIN_LENGTH, type PasswordResetCheckResponse } from '@gir/shared';
import { useToast } from '../components/ui/Toast';
import { api, ApiError, errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { useDocumentTitle } from '../features/account/hooks';
import { useLinkToken } from '../features/account/linkToken';
import { PasswordInput } from '../features/account/PasswordInput';
import { FieldMessage } from '../features/account/UsernameField';
import { confirmPasswordError, newPasswordError } from '../features/account/validation';
import styles from '../features/account/Auth.module.css';

const NO_LINK = 'This page needs the link from the e-mail. Open it from there.';

export default function ResetPassword() {
  useDocumentTitle('New password');
  const token = useLinkToken();
  const { resetPassword } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [username, setUsername] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(token ? null : NO_LINK);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string | null; confirm?: string | null }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const refs = { password: useRef<HTMLInputElement>(null), confirm: useRef<HTMLInputElement>(null) };

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    api.post<PasswordResetCheckResponse>('/api/auth/password-reset/check', { token }).then(
      (r) => !cancelled && setUsername(r.username),
      (err) => !cancelled && setLinkError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !token || !username) return;
    const found = { password: newPasswordError(password, username), confirm: confirmPasswordError(password, confirm) };
    setErrors(found);
    setFormError(null);
    if (found.password) return refs.password.current?.focus();
    if (found.confirm) return refs.confirm.current?.focus();
    setSaving(true);
    try {
      await resetPassword(token, password);
      toast({ title: 'Password changed', body: `You’re signed in as ${username}. Your other devices were signed out.`, kind: 'success' });
      navigate('/', { replace: true });
    } catch (err) {
      const message = errorMessage(err);
      if (err instanceof ApiError && err.status === 410) setLinkError(message);
      else if (err instanceof ApiError && err.status === 400 && /password/i.test(message)) setErrors({ password: message });
      else setFormError(message);
      setSaving(false);
    }
  };

  return (
    <div className={styles.page}>
      <div className={`box ${styles.box}`}>
        <h1 className={styles.title}>Choose a new password</h1>
        {linkError ? (
          <>
            <div className="alert alert-error" role="alert">
              {linkError}
            </div>
            <p className={styles.note}>A reset link works once, for an hour. You can ask for a new one under “Forgot password?” when signing in.</p>
            <div className={styles.footerPlain}>
              <Link to="/login">Sign in</Link>
            </div>
          </>
        ) : !username ? (
          <div className="loading-block">
            <div className="spinner" role="status" aria-label="Checking the link" />
          </div>
        ) : (
          <form onSubmit={submit} noValidate>
            {formError && (
              <div className="alert alert-error" role="alert">
                {formError}
              </div>
            )}
            <p>
              For the account <strong>{username}</strong>. Saving signs out all its devices and signs you in here.
            </p>
            {/* Lets password managers file the new password under the right account. */}
            <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
            <div className={styles.field}>
              <label htmlFor="reset-password" className="form-label">
                New password
              </label>
              <PasswordInput
                ref={refs.password}
                id="reset-password"
                autoComplete="new-password"
                autoFocus
                maxLength={300}
                value={password}
                aria-invalid={!!errors.password || undefined}
                aria-describedby="reset-password-msg"
                onChange={(e) => {
                  setPassword(e.target.value);
                  setErrors((x) => ({ ...x, password: null }));
                }}
              />
              <FieldMessage id="reset-password-msg" error={errors.password}>
                At least {PASSWORD_MIN_LENGTH} characters.
              </FieldMessage>
            </div>
            <div className={styles.field}>
              <label htmlFor="reset-confirm" className="form-label">
                Confirm new password
              </label>
              <PasswordInput
                ref={refs.confirm}
                id="reset-confirm"
                autoComplete="new-password"
                maxLength={300}
                value={confirm}
                aria-invalid={!!errors.confirm || undefined}
                aria-describedby="reset-confirm-msg"
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setErrors((x) => ({ ...x, confirm: null }));
                }}
              />
              <FieldMessage id="reset-confirm-msg" error={errors.confirm} ok={confirm && confirm === password ? 'Passwords match' : null} />
            </div>
            <button type="submit" className={`btn btn-primary btn-lg btn-block ${styles.submit}`} disabled={saving}>
              {saving ? 'Saving…' : 'Save and sign in'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
