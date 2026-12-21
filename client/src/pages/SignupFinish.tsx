/**
 * Choose a username (/signup/finish): the second half of a first sign-in
 * with Google or Apple. The server holds the verified provider account for
 * 30 minutes (GET /api/auth/oauth/pending); POST /api/auth/oauth/complete
 * then creates the account, upgrading the guest in place like /signup does.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { OAuthPendingResponse, OAuthProvider } from '@gir/shared';
import { useToast } from '../components/ui/Toast';
import { UserLink } from '../components/ui/UserLink';
import { api, ApiError, errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { useDocumentTitle } from '../features/account/hooks';
import { OAuthButtons } from '../features/account/OAuthButtons';
import { PROVIDER_LABEL } from '../features/account/oauth';
import { ProviderLogo } from '../features/account/ProviderLogo';
import { SignedInNotice } from '../features/account/SignedInNotice';
import { FieldMessage, useUsernameAvailability } from '../features/account/UsernameField';
import { safeNextPath, USERNAME_MAX_LENGTH, usernameError } from '../features/account/validation';
import styles from '../features/account/Auth.module.css';

type Pending = { state: 'loading' } | { state: 'ready'; provider: OAuthProvider } | { state: 'expired' } | { state: 'error'; message: string };

export default function SignupFinish() {
  useDocumentTitle('Choose your username');
  const { me, completeOAuthSignup } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));

  const [pending, setPending] = useState<Pending>({ state: 'loading' });
  const [username, setUsername] = useState('');
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<{ value: string; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  const load = () => {
    setPending({ state: 'loading' });
    api
      .get<OAuthPendingResponse>('/api/auth/oauth/pending')
      .then((r) => setPending({ state: 'ready', provider: r.provider }))
      .catch((err) =>
        setPending(err instanceof ApiError && err.status === 404 ? { state: 'expired' } : { state: 'error', message: errorMessage(err) }),
      );
  };
  useEffect(load, []);

  const name = username.trim();
  const availability = useUsernameAvailability(usernameError(name) ? '' : name);
  const takenMessage =
    availability === 'taken' ? 'That username is taken.' : serverError?.value === name ? serverError.message : null;
  const fieldError = usernameError(name) ?? takenMessage;
  const shownError = touched ? fieldError : takenMessage;

  if (pending.state === 'loading' || !me) {
    return (
      <div className={styles.page}>
        <div className="loading-block">
          <div className="spinner" role="status" aria-label="Loading" />
        </div>
      </div>
    );
  }

  if (pending.state === 'error') {
    return (
      <div className={styles.page}>
        <div className={`box ${styles.box}`}>
          <h1 className={styles.title}>Choose your username</h1>
          <div className="alert alert-error" role="alert">
            {pending.message}
          </div>
          <button type="button" className="btn btn-primary" onClick={load}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (pending.state === 'expired') {
    // Finished in another tab a moment ago: carry on as that account.
    if (!me.isGuest && !done.current) return <SignedInNotice me={me} next={next} switchLabel="Sign out" />;
    return (
      <div className={styles.page}>
        <div className={`box ${styles.box}`}>
          <h1 className={styles.title}>Sign-in expired</h1>
          <p>That sign-in took too long or was already used. Start again:</p>
          <OAuthButtons next={next} dividerLabel="or" />
          <div className={styles.footerPlain}>
            <Link to={next !== '/' ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}>Sign up with a username and password</Link>
          </div>
        </div>
      </div>
    );
  }

  const provider = PROVIDER_LABEL[pending.provider];

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setTouched(true);
    if (fieldError) {
      inputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setFormError(null);
    done.current = true;
    try {
      await completeOAuthSignup(name);
      toast({
        title: `Welcome to Go in Row, ${name}!`,
        body: `You sign in with ${provider}. Rated games, correspondence, friends and challenges are unlocked.`,
        kind: 'success',
      });
      navigate(next, { replace: true });
    } catch (err) {
      done.current = false;
      const message = errorMessage(err);
      if (err instanceof ApiError && err.status === 410) {
        setPending({ state: 'expired' });
      } else if (err instanceof ApiError && (err.status === 400 || (err.status === 409 && /username/i.test(message)))) {
        setServerError({ value: name, message });
        inputRef.current?.focus();
      } else {
        setFormError(message);
      }
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.page}>
      <div className={`box ${styles.box}`}>
        <div className={styles.providerBadge}>
          <ProviderLogo provider={pending.provider} size={16} />
          Signed in with {provider}
        </div>
        <h1 className={styles.title}>Choose your username</h1>
        <form onSubmit={onSubmit} noValidate>
          {formError && (
            <div className="alert alert-error" role="alert">
              {formError}
            </div>
          )}
          <div className={styles.field}>
            <label htmlFor="finish-username" className="form-label">
              Username
            </label>
            <input
              ref={inputRef}
              id="finish-username"
              name="username"
              className="form-control"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              maxLength={USERNAME_MAX_LENGTH + 10}
              value={username}
              aria-invalid={!!shownError || undefined}
              aria-describedby="finish-username-msg"
              onChange={(e) => setUsername(e.target.value)}
              onBlur={(e) => {
                if ((e.relatedTarget as HTMLElement | null)?.getAttribute('type') === 'submit') return;
                if (e.currentTarget.value) setTouched(true);
              }}
            />
            <FieldMessage id="finish-username-msg" error={shownError} ok={availability === 'available' ? `${name} is available` : null}>
              {availability === 'checking' ? 'Checking availability…' : 'The name other players see. 3–20 letters, digits, “_” or “-”.'}
            </FieldMessage>
          </div>

          <p className={styles.note}>
            {me.isGuest ? (
              <>The games you played as a guest move to your new account. </>
            ) : (
              <>
                This makes a new account, separate from <UserLink user={me} />.{' '}
              </>
            )}
            You’ll sign in with {provider}, so there’s no password to remember. We don’t ask {provider} for your e-mail address.
          </p>

          <button type="submit" className={`btn btn-primary btn-lg btn-block ${styles.submit}`} disabled={submitting}>
            {submitting ? 'Creating account…' : 'Create account'}
          </button>
        </form>
        <div className={styles.footer}>
          Already have an account? <Link to="/login">Sign in</Link> and connect {provider} in Settings.
        </div>
      </div>
    </div>
  );
}
