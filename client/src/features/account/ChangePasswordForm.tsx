/**
 * Change password (POST /api/me/password): current / new / confirm, checked
 * on the client first, server errors shown on the right field. With
 * `withoutCurrent` (just signed in with Google or Apple: a forgotten
 * password, or a first one) only new / confirm.
 */
import { useRef, useState, type FormEvent } from 'react';
import type { ChangePasswordRequest } from '@gir/shared';
import { api, ApiError, errorMessage } from '../../lib/api';
import { PasswordInput } from './PasswordInput';
import { confirmPasswordError, newPasswordError } from './validation';
import styles from './Settings.module.css';

type Field = 'current' | 'next' | 'confirm';

export function ChangePasswordForm({ username, withoutCurrent, onDone }: { username: string; withoutCurrent?: boolean; onDone?: () => void }) {
  const [values, setValues] = useState<Record<Field, string>>({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);
  const refs = { current: useRef<HTMLInputElement>(null), next: useRef<HTMLInputElement>(null), confirm: useRef<HTMLInputElement>(null) };

  const set = (f: Field, v: string) => {
    setValues((s) => ({ ...s, [f]: v }));
    setDone(false);
    if (errors[f]) setErrors((e) => ({ ...e, [f]: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const found: Partial<Record<Field, string>> = {};
    if (!withoutCurrent && !values.current) found.current = 'Enter your current password.';
    const nextError = newPasswordError(values.next, username);
    if (nextError) found.next = nextError;
    else if (!withoutCurrent && values.next === values.current) found.next = 'Choose a password different from the current one.';
    const confirmError = confirmPasswordError(values.next, values.confirm);
    if (confirmError) found.confirm = confirmError;
    setErrors(found);
    setFormError(null);
    const firstBad = (['current', 'next', 'confirm'] as const).find((f) => found[f]);
    if (firstBad) {
      refs[firstBad].current?.focus();
      return;
    }
    setSaving(true);
    try {
      const body: ChangePasswordRequest = withoutCurrent ? { newPassword: values.next } : { currentPassword: values.current, newPassword: values.next };
      await api.post('/api/me/password', body);
      setValues({ current: '', next: '', confirm: '' });
      setDone(true);
      onDone?.();
    } catch (err) {
      const message = errorMessage(err);
      if (!withoutCurrent && err instanceof ApiError && (err.status === 401 || err.status === 403 || /current/i.test(message))) {
        setErrors({ current: message });
        refs.current.current?.focus();
      } else if (err instanceof ApiError && err.status === 400 && /password/i.test(message)) {
        setErrors({ next: message });
        refs.next.current?.focus();
      } else {
        setFormError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const field = (f: Field, label: string, autoComplete: string) => (
    <div className="form-group">
      <label htmlFor={`password-${f}`} className="form-label">
        {label}
      </label>
      <PasswordInput
        ref={refs[f]}
        id={`password-${f}`}
        autoComplete={autoComplete}
        value={values[f]}
        maxLength={300}
        aria-invalid={!!errors[f] || undefined}
        aria-describedby={errors[f] ? `password-${f}-error` : undefined}
        onChange={(e) => set(f, e.target.value)}
      />
      {errors[f] && (
        <div id={`password-${f}-error`} className="form-error" role="alert">
          {errors[f]}
        </div>
      )}
    </div>
  );

  return (
    <form className={styles.passwordForm} onSubmit={submit} noValidate>
      {/* Lets password managers file the new password under the right account. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      {formError && (
        <div className="alert alert-error" role="alert">
          {formError}
        </div>
      )}
      {done && (
        <div className="alert alert-success" role="status">
          Password saved. Use it next time you sign in; your other devices were signed out.
        </div>
      )}
      {!withoutCurrent && field('current', 'Current password', 'current-password')}
      {field('next', 'New password', 'new-password')}
      {field('confirm', 'Confirm new password', 'new-password')}
      <button type="submit" className="btn btn-primary" disabled={saving}>
        {saving ? 'Saving…' : withoutCurrent ? 'Save password' : 'Change password'}
      </button>
    </form>
  );
}
