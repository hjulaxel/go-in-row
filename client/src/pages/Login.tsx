/**
 * Sign in (/login). Returns to `?next=` (a safe in-app path) or the lobby.
 * Also where a failed or cancelled Google/Apple sign-in lands (`?oauth=`).
 */
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { ForgotPassword } from '../features/account/ForgotPassword';
import { useDocumentTitle } from '../features/account/hooks';
import { OAuthButtons } from '../features/account/OAuthButtons';
import { oauthResultMessage, useAuthProviders, useOAuthResult } from '../features/account/oauth';
import { PasswordInput } from '../features/account/PasswordInput';
import { SignedInNotice } from '../features/account/SignedInNotice';
import { safeNextPath } from '../features/account/validation';
import styles from '../features/account/Auth.module.css';
import oauthStyles from '../features/account/OAuth.module.css';

export default function Login() {
  useDocumentTitle('Sign in');
  const { me, login } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  /** Set while our own sign-in completes, so we navigate on instead of flashing "already signed in". */
  const signingIn = useRef(false);
  const oauthResult = useOAuthResult();
  const providers = useAuthProviders();

  if (me && !me.isGuest && !signingIn.current) {
    return <SignedInNotice me={me} next={next} switchLabel="Sign in as someone else" />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const name = username.trim();
    const errors: typeof fieldErrors = {};
    if (!name) errors.username = 'Enter your username.';
    if (!password) errors.password = 'Enter your password.';
    setFieldErrors(errors);
    if (errors.username || errors.password) {
      (errors.username ? usernameRef : passwordRef).current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    signingIn.current = true;
    try {
      await login(name, password);
      navigate(next, { replace: true });
    } catch (err) {
      signingIn.current = false;
      const wrong = err instanceof ApiError && err.status === 401;
      // Accounts made with Google or Apple have no password.
      setError(wrong && providers?.length ? `${errorMessage(err)} If you signed up with Google or Apple, use that button instead.` : errorMessage(err));
      if (wrong) {
        setPassword('');
        passwordRef.current?.focus();
      }
      setSubmitting(false);
    }
  };

  const signupHref = next !== '/' ? `/signup?next=${encodeURIComponent(next)}` : '/signup';

  return (
    <div className={styles.page}>
      <div className={`box ${styles.box}`}>
        <h1 className={styles.title}>Sign in</h1>
        {oauthResult && !error && <OAuthResultAlert message={oauthResultMessage(oauthResult)} />}
        <OAuthButtons next={next} dividerLabel="or use your username" />
        <form onSubmit={onSubmit} noValidate>
          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}
          <div className={styles.field}>
            <label htmlFor="login-username" className="form-label">
              Username
            </label>
            <input
              ref={usernameRef}
              id="login-username"
              name="username"
              className="form-control"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              maxLength={40}
              value={username}
              aria-invalid={!!fieldErrors.username || undefined}
              aria-describedby={fieldErrors.username ? 'login-username-error' : undefined}
              onChange={(e) => {
                setUsername(e.target.value);
                if (fieldErrors.username) setFieldErrors((f) => ({ ...f, username: undefined }));
              }}
            />
            {fieldErrors.username && (
              <div id="login-username-error" className="form-error">
                {fieldErrors.username}
              </div>
            )}
          </div>
          <div className={styles.field}>
            <div className={styles.labelRow}>
              <label htmlFor="login-password" className="form-label">
                Password
              </label>
              <button
                type="button"
                className={oauthStyles.linkButton}
                aria-expanded={forgotOpen}
                aria-controls={forgotOpen ? 'login-forgot' : undefined}
                onClick={() => setForgotOpen((o) => !o)}
              >
                Forgot password?
              </button>
            </div>
            <PasswordInput
              ref={passwordRef}
              id="login-password"
              name="password"
              autoComplete="current-password"
              maxLength={300}
              value={password}
              aria-invalid={!!fieldErrors.password || undefined}
              aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined }));
              }}
            />
            {fieldErrors.password && (
              <div id="login-password-error" className="form-error">
                {fieldErrors.password}
              </div>
            )}
          </div>
          {forgotOpen && <ForgotPassword id="login-forgot" providers={providers} />}
          <button type="submit" className={`btn btn-primary btn-lg btn-block ${styles.submit}`} disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <div className={styles.footer}>
          New to Go in Row? <Link to={signupHref}>Create an account</Link>
          <div className="small muted">
            Or <Link to="/">just play</Link> — guests can play casual games without an account.
          </div>
        </div>
      </div>
    </div>
  );
}

function OAuthResultAlert({ message }: { message: ReturnType<typeof oauthResultMessage> }) {
  return (
    <div className={`alert alert-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
      {message.text}
    </div>
  );
}
