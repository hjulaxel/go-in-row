/**
 * Sign up (/signup). Registering upgrades the current guest in place, so the
 * games played as a guest stay with the new account. Validates as you type
 * (after a field was first left) and checks whether the username is free.
 */
import { useRef, useState, type FocusEvent, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { EMAIL_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@gir/shared';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { useDocumentTitle } from '../features/account/hooks';
import { OAuthButtons } from '../features/account/OAuthButtons';
import { PROVIDER_LABEL, useAuthOptions } from '../features/account/oauth';
import { PasswordInput } from '../features/account/PasswordInput';
import { SignedInNotice } from '../features/account/SignedInNotice';
import { FieldMessage, useUsernameAvailability } from '../features/account/UsernameField';
import { confirmPasswordError, emailError, newPasswordError, safeNextPath, usernameError, USERNAME_MAX_LENGTH } from '../features/account/validation';
import styles from '../features/account/Auth.module.css';

type Field = 'username' | 'password' | 'confirm' | 'email';

export default function Signup() {
  useDocumentTitle('Sign up');
  const { me, register } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const options = useAuthOptions();
  const providers = options?.providers ?? null;
  /** The server can send e-mail: an optional recovery e-mail. */
  const emailOn = !!options?.email;

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState<Record<Field, boolean>>({ username: false, password: false, confirm: false, email: false });
  const [serverFieldError, setServerFieldError] = useState<{ field: Field; value: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const refs = {
    username: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
  };
  const registering = useRef(false);

  const name = username.trim();
  const availability = useUsernameAvailability(usernameError(name) ? '' : name);

  const takenMessage =
    availability === 'taken'
      ? 'That username is taken.'
      : serverFieldError?.field === 'username' && serverFieldError.value === name
        ? serverFieldError.message
        : null;
  const errors: Record<Field, string | null> = {
    username: usernameError(name) ?? takenMessage,
    password: newPasswordError(password, name),
    confirm: confirmPasswordError(password, confirm),
    // Optional: only checked when something was typed.
    email: emailOn && email.trim() ? emailError(email) : null,
  };
  // Format problems wait until the field was left once; "taken" shows right away.
  const shown = (f: Field) => (touched[f] ? errors[f] : f === 'username' ? takenMessage : null);

  if (me && !me.isGuest && !registering.current) {
    return <SignedInNotice me={me} next={next} switchLabel="Sign out to create another account" />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setTouched({ username: true, password: true, confirm: true, email: true });
    const firstBad = (['username', 'password', 'confirm', 'email'] as const).find((f) => errors[f]);
    if (firstBad) {
      refs[firstBad].current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    registering.current = true;
    try {
      const recovery = emailOn ? email.trim() : '';
      await register(name, password, recovery || undefined);
      toast({
        title: `Welcome to Go in Row, ${name}!`,
        body: recovery
          ? `We sent a link to ${recovery}: click it to make it your recovery e-mail.`
          : 'Rated games, correspondence, friends and challenges are unlocked.',
        kind: 'success',
      });
      navigate(next, { replace: true });
    } catch (err) {
      registering.current = false;
      const message = errorMessage(err);
      if (err instanceof ApiError && (err.status === 409 || /username/i.test(message))) {
        setServerFieldError({ field: 'username', value: name, message });
        refs.username.current?.focus();
      } else if (err instanceof ApiError && err.status === 400 && /password/i.test(message)) {
        setServerFieldError({ field: 'password', value: password, message });
        refs.password.current?.focus();
      } else if (err instanceof ApiError && err.status === 400 && /e-mail/i.test(message)) {
        setServerFieldError({ field: 'email', value: email, message });
        refs.email.current?.focus();
      } else {
        setError(message);
      }
      setSubmitting(false);
    }
  };

  const passwordServerError = serverFieldError?.field === 'password' && serverFieldError.value === password ? serverFieldError.message : null;
  const emailServerError = serverFieldError?.field === 'email' && serverFieldError.value === email ? serverFieldError.message : null;
  const loginHref = next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
  /**
   * Check a field once it is left — but not when focus moves to the submit
   * button: the error appearing would shift the button under the pointer and
   * swallow the click. Submitting checks everything anyway.
   */
  const touchOnBlur = (f: Field) => (e: FocusEvent<HTMLInputElement>) => {
    if ((e.relatedTarget as HTMLElement | null)?.getAttribute('type') === 'submit') return;
    if (e.currentTarget.value) setTouched((t) => ({ ...t, [f]: true }));
  };

  return (
    <div className={styles.pageWide}>
      <div className={`box ${styles.signup}`}>
        <div className={styles.signupForm}>
          <h1 className={styles.title}>Create an account</h1>
          <OAuthButtons next={next} dividerLabel="or choose a username and password" />
          <form onSubmit={onSubmit} noValidate>
            {error && (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            )}
            <div className={styles.field}>
              <label htmlFor="signup-username" className="form-label">
                Username
              </label>
              <input
                ref={refs.username}
                id="signup-username"
                name="username"
                className="form-control"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                maxLength={USERNAME_MAX_LENGTH + 10}
                value={username}
                aria-invalid={!!shown('username') || undefined}
                aria-describedby="signup-username-msg"
                onChange={(e) => setUsername(e.target.value)}
                onBlur={touchOnBlur('username')}
              />
              <FieldMessage id="signup-username-msg" error={shown('username')} ok={availability === 'available' ? `${name} is available` : null}>
                {availability === 'checking' ? 'Checking availability…' : '3–20 letters, digits, “_” or “-”.'}
              </FieldMessage>
            </div>

            <div className={styles.field}>
              <label htmlFor="signup-password" className="form-label">
                Password
              </label>
              <PasswordInput
                ref={refs.password}
                id="signup-password"
                name="new-password"
                autoComplete="new-password"
                value={password}
                aria-invalid={!!(shown('password') || passwordServerError) || undefined}
                aria-describedby="signup-password-msg"
                onChange={(e) => setPassword(e.target.value)}
                onBlur={touchOnBlur('password')}
              />
              <FieldMessage id="signup-password-msg" error={shown('password') ?? passwordServerError}>
                At least {PASSWORD_MIN_LENGTH} characters.
              </FieldMessage>
            </div>

            <div className={styles.field}>
              <label htmlFor="signup-confirm" className="form-label">
                Confirm password
              </label>
              <PasswordInput
                ref={refs.confirm}
                id="signup-confirm"
                name="confirm-password"
                autoComplete="new-password"
                value={confirm}
                aria-invalid={!!shown('confirm') || undefined}
                aria-describedby="signup-confirm-msg"
                onChange={(e) => setConfirm(e.target.value)}
                onBlur={touchOnBlur('confirm')}
              />
              <FieldMessage id="signup-confirm-msg" error={shown('confirm')} ok={confirm && confirm === password ? 'Passwords match' : null} />
            </div>

            {emailOn ? (
              <div className={styles.field}>
                <label htmlFor="signup-email" className="form-label">
                  E-mail <span className="muted">(optional)</span>
                </label>
                <input
                  ref={refs.email}
                  id="signup-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  className="form-control"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={EMAIL_MAX_LENGTH + 10}
                  value={email}
                  aria-invalid={!!(shown('email') || emailServerError) || undefined}
                  aria-describedby="signup-email-msg"
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={touchOnBlur('email')}
                />
                <FieldMessage id="signup-email-msg" error={shown('email') ?? emailServerError}>
                  Only to reset a forgotten password. Never shown to anyone, never used for anything else.
                </FieldMessage>
              </div>
            ) : (
              <p className={styles.note}>
                {providers?.length
                  ? `We don’t ask for an e-mail address. To be able to reset a forgotten password, connect ${providers.map((p) => PROVIDER_LABEL[p]).join(' or ')} in Settings later.`
                  : 'We don’t ask for an e-mail address, so there is no password reset. Pick a password you’ll remember.'}
              </p>
            )}

            <button type="submit" className={`btn btn-primary btn-lg btn-block ${styles.submit}`} disabled={submitting}>
              {submitting ? 'Creating account…' : 'Create account'}
            </button>
          </form>
          <div className={styles.footer}>
            Already have an account? <Link to={loginHref}>Sign in</Link>
          </div>
        </div>

        <aside className={styles.perks} aria-labelledby="signup-perks">
          <h2 id="signup-perks">Why sign up?</h2>
          <ul className={styles.perkList}>
            <Perk stone="black" title="Keep your games">
              The games you played as a guest move to your new account.
            </Perk>
            <Perk stone="white" title="Rated games">
              Get a rating and climb the leaderboard.
            </Perk>
            <Perk stone="black" title="Correspondence">
              Slow games over days — a move whenever it suits you.
            </Perk>
            <Perk stone="white" title="Friends & challenges">
              See when friends are online and challenge anyone directly.
            </Perk>
            <Perk stone="black" title="Notifications">
              Know when it’s your turn or someone wants a game.
            </Perk>
          </ul>
          <p className={styles.perksFoot}>Free, no e-mail needed. Guests can keep playing casual games.</p>
        </aside>
      </div>
    </div>
  );
}

function Perk(props: { stone: 'black' | 'white'; title: string; children: string }) {
  return (
    <li>
      <span className={`stone-icon ${props.stone}`} aria-hidden="true" />
      <div>
        <strong>{props.title}</strong>
        <span>{props.children}</span>
      </div>
    </li>
  );
}
