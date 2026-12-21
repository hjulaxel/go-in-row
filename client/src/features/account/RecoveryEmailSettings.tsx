/**
 * Settings → Account → "Recovery e-mail": an optional address that can reset
 * a forgotten password. Adding or changing it sends a link there, and it
 * counts once that is clicked (the old one counts until then). Adding,
 * changing and removing it need "Confirm it's you", like the sign-in methods.
 * One added here can reset the password only after a day (one given at
 * sign-up at once). Hidden when the server can't send e-mail, unless the
 * account has one (it can still be removed).
 */
import { useState, type FormEvent } from 'react';
import { EMAIL_MAX_LENGTH, NEW_PROVIDER_HOURS, type SetEmailRequest, type SignInMethods } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { api, ApiError, errorMessage } from '../../lib/api';
import { ConfirmIdentityModal } from './ConfirmIdentityModal';
import { ConfirmModal } from './ConfirmModal';
import { useAuthOptions, useRecentlyVerified } from './oauth';
import { emailError } from './validation';
import oauthStyles from './OAuth.module.css';
import styles from './Settings.module.css';

type Action = { kind: 'set'; email: string } | { kind: 'remove' };

const resetFrom = (confirmedAt: string) =>
  new Date(new Date(confirmedAt).getTime() + NEW_PROVIDER_HOURS * 3600_000).toLocaleString(undefined, {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });

export function RecoveryEmailSettings(props: { username: string; methods: SignInMethods; onChange(methods: SignInMethods): void }) {
  const { username, methods, onChange } = props;
  const toast = useToast();
  const options = useAuthOptions();
  const verified = useRecentlyVerified(methods);
  const { address, pending, canReset, confirmedAt } = methods.email;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action['kind'] | 'resend' | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  /** Waiting for "Confirm it's you". */
  const [needsConfirm, setNeedsConfirm] = useState<Action | null>(null);

  const emailOn = !!options?.email;
  if (!options || (!emailOn && !address && !pending)) return null;

  const run = async (action: Action, resend = false) => {
    setBusy(resend ? 'resend' : action.kind);
    try {
      if (action.kind === 'set') {
        const body: SetEmailRequest = { email: action.email };
        const next = await api.put<SignInMethods>('/api/auth/email', body);
        onChange(next);
        setEditing(false);
        setValue('');
        if (!next.email.pending) toast({ title: 'That’s already your recovery e-mail', kind: 'info' });
        else toast({ title: 'Check your inbox', body: `Click the link we sent to ${next.email.pending} to confirm it.`, kind: 'success' });
      } else {
        onChange(await api.del<SignInMethods>('/api/auth/email'));
        setRemoveOpen(false);
        toast({ title: 'Recovery e-mail removed', kind: 'success' });
      }
    } catch (err) {
      // The server's clock decides: its confirmation ran out first.
      if (err instanceof ApiError && err.status === 403) {
        setRemoveOpen(false);
        setNeedsConfirm(action);
      } else if (action.kind === 'set' && !resend && err instanceof ApiError && err.status === 400) {
        setFieldError(errorMessage(err));
      } else {
        toast({ title: action.kind === 'set' ? 'Couldn’t send the link' : 'Couldn’t remove it', body: errorMessage(err), kind: 'error' });
      }
    } finally {
      setBusy(null);
    }
  };
  /** Run `action`, after "Confirm it's you" when this browser hasn't recently (a 403 leads there too). */
  const guarded = (action: Action, resend = false) => (verified ? void run(action, resend) : setNeedsConfirm(action));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = emailError(value);
    setFieldError(problem);
    if (!problem) guarded({ kind: 'set', email: value.trim() });
  };

  const state = address
    ? canReset
      ? 'Can reset your password'
      : `Can reset your password from ${confirmedAt ? resetFrom(confirmedAt) : 'tomorrow'}`
    : 'None';

  return (
    <div className={styles.subsection} id="recovery-email">
      <h3 className={styles.subTitle}>Recovery e-mail</h3>
      <ul className={oauthStyles.methods}>
        <li className={oauthStyles.method}>
          <span className={oauthStyles.methodIcon} aria-hidden="true">
            <MailIcon />
          </span>
          <span className={oauthStyles.methodText}>
            <span className={oauthStyles.methodName}>{address ?? 'E-mail'}</span>
            <span className={`${oauthStyles.methodState} ${address && canReset ? oauthStyles.methodOn : ''}`}>{state}</span>
          </span>
          {!editing && (
            <span className={oauthStyles.inlineButtons} style={{ marginTop: 0 }}>
              {emailOn && (
                <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
                  {address ? 'Change' : 'Add'}
                </button>
              )}
              {address && (
                <button type="button" className="btn btn-sm btn-danger" aria-label="Remove recovery e-mail" onClick={() => (verified ? setRemoveOpen(true) : setNeedsConfirm({ kind: 'remove' }))}>
                  Remove
                </button>
              )}
            </span>
          )}
        </li>
      </ul>
      {pending && emailOn && (
        <p className={oauthStyles.passwordNote}>
          Waiting for you to click the link we sent to <strong>{pending}</strong>
          {address ? `. Until then ${address} stays your recovery e-mail.` : '.'}{' '}
          <button
            type="button"
            className={oauthStyles.linkButton}
            disabled={busy !== null}
            onClick={() => guarded({ kind: 'set', email: pending }, true)}
          >
            {busy === 'resend' ? 'Sending…' : 'Send it again'}
          </button>
        </p>
      )}
      {editing && (
        <form className={styles.passwordForm} onSubmit={submit} noValidate>
          <div className="form-group">
            <label htmlFor="recovery-email-input" className="form-label">
              {address ? 'New recovery e-mail' : 'Recovery e-mail'}
            </label>
            <input
              id="recovery-email-input"
              type="email"
              inputMode="email"
              className="form-control"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              maxLength={EMAIL_MAX_LENGTH + 10}
              value={value}
              aria-invalid={!!fieldError || undefined}
              aria-describedby={fieldError ? 'recovery-email-error' : undefined}
              onChange={(e) => {
                setValue(e.target.value);
                setFieldError(null);
              }}
            />
            {fieldError && (
              <div id="recovery-email-error" className="form-error" role="alert">
                {fieldError}
              </div>
            )}
          </div>
          <div className="row">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy !== null}>
              {busy === 'set' ? 'Sending…' : 'Send link'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={busy !== null}
              onClick={() => {
                setEditing(false);
                setValue('');
                setFieldError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <p className={`${oauthStyles.passwordNote} ${oauthStyles.forgotNote}`}>
        Only used to send you a link if you forget your password, and never shown to anyone. One added here can reset the password after{' '}
        {NEW_PROVIDER_HOURS} hours.
      </p>
      <ConfirmIdentityModal
        open={needsConfirm !== null}
        methods={methods}
        username={username}
        onConfirmed={(confirmed) => {
          onChange(confirmed);
          const action = needsConfirm;
          setNeedsConfirm(null);
          if (action?.kind === 'remove') setRemoveOpen(true);
          else if (action) void run(action);
        }}
        onClose={() => setNeedsConfirm(null)}
      />
      <ConfirmModal
        open={removeOpen}
        title="Remove recovery e-mail?"
        confirmLabel="Remove"
        danger
        busy={busy === 'remove'}
        onConfirm={() => void run({ kind: 'remove' })}
        onClose={() => setRemoveOpen(false)}
      >
        <p>A forgotten password can’t be reset by e-mail any more. We’ll tell {address} that it was removed.</p>
      </ConfirmModal>
    </div>
  );
}

function MailIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}
